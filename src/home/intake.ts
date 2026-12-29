import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { config } from '../config.ts';
import { FAMILY, inOneGo, logLine, type Db } from './db.ts';
import { latestTry, tell } from './events.ts';
import { inWords, writtenOn } from './facts.ts';
import { readerSaid, type AgainDid } from './atwork.ts';
import { ReaderAway, type Read, type Reader } from './reader_client.ts';
import type { PaperRow } from './search.ts';
import { TRICK_FOLDER } from './tricks.ts';
import { papersFolder } from './visits.ts';

// Keeps the bytes of every paper under the hash of what is in it. Nothing here looks inside a file.

export const shaOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const fileOf = (dataDir: string, p: { visit_id: string; sha256: string }) => join(papersFolder(dataDir, p.visit_id), p.sha256);
export const pictureOf = (dataDir: string, p: { visit_id: string; sha256: string }, page: number) => `${fileOf(dataDir, p)}.${page}.png`;

// A page with lines blacked out is a new picture, kept with the visit it belongs to and named by what is in it.
const coveredFile = (dataDir: string, visit_id: string, covered: string) => join(papersFolder(dataDir, visit_id), `${covered}.covered.png`);
export function keepCovered(dataDir: string, visit_id: string, png: Buffer): string {
  const covered = shaOf(png);
  putDown(coveredFile(dataDir, visit_id, covered), png);
  return covered;
}

// The reader turns a voice note into one plain kind of sound. That copy is what we listen to and play.
export const soundOf = (dataDir: string, p: { visit_id: string; sha256: string }) => `${fileOf(dataDir, p)}.wav`;

// The picture that goes with a reply, exactly as she sees it.
export function attachedPicture(db: Db, dataDir: string, visit_id: string, page: { paper_id: number; page: number; covered?: string }): string | null {
  if (page.covered) return coveredFile(dataDir, visit_id, page.covered);
  const paper = db.prepare('SELECT * FROM papers WHERE id = ? AND visit_id IN (?, ?)').get(page.paper_id, visit_id, FAMILY) as PaperRow | undefined;
  return paper ? pictureOf(dataDir, paper, page.page) : null;
}

export const bytesOf = (dataDir: string, paper: PaperRow) => readFileSync(fileOf(dataDir, paper));

// Proof must still be the same bytes that were put in.
export function unchanged(dataDir: string, paper: PaperRow): boolean {
  try {
    return shaOf(bytesOf(dataDir, paper)) === paper.sha256;
  } catch {
    return false;
  }
}

// Written beside its place and then moved in, so a file is either whole or not there.
export function putDown(path: string, bytes: Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
}

export type NewFile = { archive_id: string; visit_id: string; folder: string; name: string; bytes: Buffer; role: 'paper' | 'demand' };

export function keepFile(db: Db, dataDir: string, f: NewFile): { id: number; fresh: boolean } {
  const sha256 = shaOf(f.bytes);
  const had = db.prepare('SELECT id, role, state FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(f.archive_id, f.visit_id, sha256) as Pick<PaperRow, 'id' | 'role' | 'state'> | undefined;
  if (had) {
    // The letter she asks about may have come in with his papers. A letter that wants money is never one of them.
    if (f.role === 'demand' && had.role === 'paper') db.prepare("UPDATE papers SET role = 'demand' WHERE id = ?").run(had.id);
    if (f.role === 'demand' && had.state === 'unopened') db.prepare("UPDATE papers SET state = 'waiting' WHERE id = ?").run(had.id);
    return { id: had.id, fresh: false };
  }
  putDown(fileOf(dataDir, { visit_id: f.visit_id, sha256 }), f.bytes);
  const done = db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, folder, name, bytes, state, role, added) VALUES (?,?,?,?,?,?,'waiting',?,?)")
    .run(f.archive_id, f.visit_id, sha256, f.folder, f.name, f.bytes.length, f.role, Date.now());
  return { id: Number(done.lastInsertRowid), fresh: true };
}

// A company's mail is kept as one of the papers, with who sent it and when on top. It is plain text, so nothing has to open it.
export function keepMessage(db: Db, dataDir: string, m: { message_id: number; archive_id: string; visit_id: string; company: string | null; sender: string; received: number; body: string }): number {
  const day = new Date(m.received).toISOString().slice(0, 10);
  const text = `From: ${m.sender}\nReceived: ${inWords(day)}\n\n${m.body}`;
  const bytes = Buffer.from(text);
  const sha256 = shaOf(bytes);
  putDown(fileOf(dataDir, { visit_id: m.visit_id, sha256 }), bytes);
  return inOneGo(db, () => {
    const had = db.prepare('SELECT id FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ?').get(m.archive_id, m.visit_id, sha256) as { id: number } | undefined;
    const id = had?.id ?? Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, folder, name, bytes, state, how, doc_date, role, pages, added) VALUES (?,?,?,'messages',?,?,'done','text',?,'company_message',1,?)")
      .run(m.archive_id, m.visit_id, sha256, `mail from ${m.company ?? 'the company'}, ${inWords(day)}.txt`, bytes.length, day, m.received).lastInsertRowid);
    if (!had) {
      const chunk = db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?,1,?,?,?)');
      const lines = [...text.matchAll(/[^\n]+/g)].map((l) => ({ start: l.index, end: l.index + l[0].length, box: null }));
      for (const l of lines) chunk.run(id, l.start, l.end, text.slice(l.start, l.end));
      db.prepare('INSERT INTO pages(paper_id, page, lines, picture) VALUES (?,1,?,0)').run(id, JSON.stringify(lines));
    }
    db.prepare('UPDATE messages SET paper_id = ? WHERE id = ?').run(id, m.message_id);
    return id;
  });
}

function keepWords(db: Db, dataDir: string, paper: PaperRow, read: Read) {
  if (!('pages' in read)) {
    if (read.how === 'sound') putDown(soundOf(dataDir, paper), Buffer.from(read.sound, 'base64'));
    const state = read.how === 'locked' ? 'locked' : read.how === 'sound' ? 'sound_waiting' : 'unopened';
    db.prepare('UPDATE papers SET state = ? WHERE id = ?').run(state, paper.id);
    return;
  }
  for (const p of read.pages) if (p.png) putDown(pictureOf(dataDir, paper, p.page), Buffer.from(p.png, 'base64'));
  inOneGo(db, () => {
    db.prepare('DELETE FROM chunks WHERE paper_id = ?').run(paper.id);
    db.prepare('DELETE FROM pages WHERE paper_id = ?').run(paper.id);
    const chunk = db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, box, text) VALUES (?,?,?,?,?,?)');
    for (const c of read.chunks) chunk.run(paper.id, c.page, c.char_start, c.char_end, c.box && JSON.stringify(c.box), c.text);
    const page = db.prepare('INSERT INTO pages(paper_id, page, lines, picture) VALUES (?,?,?,?)');
    for (const p of read.pages) page.run(paper.id, p.page, JSON.stringify(p.lines), p.png ? 1 : 0);
    // A company's message is dated by the day it reached us, whatever it says inside.
    const came = db.prepare('SELECT received FROM messages WHERE paper_id = ?').get(paper.id) as { received: number | null } | undefined;
    const dated = came?.received ? new Date(came.received).toISOString().slice(0, 10) : writtenOn(read.pages.map((p) => p.text).join('\n'));
    db.prepare("UPDATE papers SET state = 'done', how = ?, pages = ?, doc_date = ? WHERE id = ?").run(read.how, read.pages.length, dated, paper.id);
  });
}

// Set while the reader may still hold a visitor's files: whose, which, and the word they came with. Nothing else is opened
// there until it has been wiped, except one old paper of the same visit that is waiting to go with the letter.
let traces: { visit_id: string; stay: string; papers: number[]; room: boolean } | null = null;
// Set while we watch it come back clean. The next file waits for that, and nobody else does.
let wiping: Promise<void> | null = null;

// One at a time: a letter before his papers, then oldest first. The reader is wiped after every file a visitor sent, or after
// her letter and the one old paper she chose to go with it. If the reader cannot be reached the paper waits for next time.
export async function readWaiting(db: Db, dataDir: string, read: Reader): Promise<number> {
  let count = 0;
  // She may have taken it all away in the meantime.
  const there = (id: number) => !!db.prepare('SELECT 1 FROM papers WHERE id = ?').get(id);
  const wiped = (papers: number[]) => {
    logLine(db, { kind: 'wipe', text: "cleaned the machine that opened a visitor's file", public: true });
    if (!read.clean || !papers.length) return;
    const tell = (wiped: number | null) => papers.filter(there).forEach((id) => readerSaid(db, id, { wiped }));
    wiping = read.clean().catch(() => null).then(tell).finally(() => { wiping = null; });
  };
  for (;;) {
    const along = traces?.room ? (db.prepare("SELECT * FROM papers WHERE state = 'waiting' AND role = 'paper' AND visit_id = ? ORDER BY id LIMIT 1").get(traces.visit_id) as PaperRow | undefined) : undefined;
    if (traces && !along) {
      const { stay, papers } = traces;
      await read(Buffer.from('nothing'), 'nothing.txt', 1, { wipe: true, stay });
      traces = null;
      wiped(papers);
    }
    const paper = along ?? (db.prepare("SELECT * FROM papers WHERE state = 'waiting' ORDER BY role = 'demand' DESC, id LIMIT 1").get() as PaperRow | undefined);
    if (!paper) return count;
    if (wiping) {
      await wiping;
      continue;
    }
    const visitor = paper.visit_id !== FAMILY;
    db.prepare("UPDATE papers SET state = 'reading' WHERE id = ?").run(paper.id);
    try {
      const whose = visitor ? 'visit' : 'family';
      const bytes = bytesOf(dataDir, paper);
      // A letter of her own stays a moment, for the old paper that goes with it.
      const stays = visitor && !along && paper.role === 'demand' && paper.folder !== TRICK_FOLDER;
      const before = traces?.papers ?? [];
      const stay = traces?.stay ?? randomUUID();
      if (visitor) traces = { visit_id: paper.visit_id, stay, papers: before, room: false };
      const words = await read(bytes, paper.name, config.ocr_pages_per_file[whose], { sound_seconds: config.sound_minutes[whose] * 60, wipe: visitor && !stays, ...(stays || along ? { stay } : {}) });
      const papers = words.took ? [...before, paper.id] : before;
      traces = stays ? { visit_id: paper.visit_id, stay, papers, room: true } : null;
      if (there(paper.id)) {
        keepWords(db, dataDir, paper, words);
        count++;
        if (visitor && words.took) readerSaid(db, paper.id, words.took);
      }
      if (visitor && !stays) wiped(papers.filter(there));
    } catch (e) {
      if (!there(paper.id)) continue;
      db.prepare("UPDATE papers SET state = 'waiting' WHERE id = ? AND state = 'reading'").run(paper.id);
      throw e;
    }
  }
}

// He wrote it as an old Word file. When it turns out to be the paper that matters, the closed machine opens it once more beside
// the search. Nothing waits for that: not the answer, not a check, and no file that a visitor brought.
type Beside = { db: Db; case_id: number; run: number; paper: PaperRow; at: number };
let besides: Beside[] = [];
export const comingClean = () => wiping;

export function askBeside(db: Db, case_id: number, paper: PaperRow): boolean {
  if (paper.archive_id !== FAMILY || paper.visit_id !== FAMILY || paper.role !== 'paper' || paper.how !== 'converted' || !/\.doc$/i.test(paper.name)) return false;
  besides.push({ db, case_id, run: latestTry(db, case_id), paper, at: Date.now() });
  tell(db, case_id, 'again', { name: paper.name });
  return true;
}

// One opening for everybody who asked for the same paper before it began. True while others still stand in line. If the
// machine is away, busy or slow they are told that it is left out, and it is not tried again.
export async function openBeside(db: Db, dataDir: string, read: Reader): Promise<boolean> {
  const say = (those: Beside[], did: AgainDid) => those.forEach((b) => {
    if (db.prepare('SELECT 1 FROM cases WHERE id = ?').get(b.case_id) && latestTry(db, b.case_id) === b.run) tell(db, b.case_id, 'again', did);
  });
  const take = (which: (b: Beside) => boolean) => {
    const taken = besides.filter((b) => b.db === db && which(b));
    besides = besides.filter((b) => !taken.includes(b));
    return taken;
  };
  say(take((b) => Date.now() - b.at > config.beside_waits_seconds * 1000), { left: true });
  const next = besides.find((b) => b.db === db);
  if (!next) return false;
  if (traces || db.prepare("SELECT 1 FROM papers WHERE state = 'waiting'").get()) {
    const gone = await readWaiting(db, dataDir, read).then(() => false, () => true);
    if (gone) say(take(() => true), { left: true });
    return !gone;
  }
  if (wiping) {
    await wiping;
    return true;
  }
  const { paper } = next;
  const those = take((b) => b.paper.id === paper.id);
  try {
    if (!unchanged(dataDir, paper)) throw new Error('the file is not what it was');
    const words = await read(bytesOf(dataDir, paper), paper.name, config.ocr_pages_per_file.family, { wipe: true, within: config.beside_seconds });
    if (!('chunks' in words) || !words.took) throw new Error('it was not opened');
    const said = (all: { page: number; char_start: number; text: string }[]) => JSON.stringify(all.map((c) => [c.page, c.char_start, c.text]).sort());
    const same = said(words.chunks) === said(db.prepare('SELECT page, char_start, text FROM chunks WHERE paper_id = ?').all(paper.id) as { page: number; char_start: number; text: string }[]);
    if (!same) console.error(`the words of paper ${paper.id} are not the ones that were kept`);
    if (words.took.closed === false) console.error('the closed machine was not refused a way out');
    say(those, { ...words.took, same });
    logLine(db, { kind: 'wipe', text: 'cleaned the machine after it opened one of his old files again', public: true });
    if (read.clean) wiping = read.clean().catch(() => null).then((wiped) => say(those, { wiped })).finally(() => { wiping = null; });
  } catch (e) {
    if (!(e instanceof ReaderAway)) console.error(`an old file was not opened again: ${(e as Error).message}`);
    say(those, { left: true });
  }
  return besides.some((b) => b.db === db);
}

const NOT_HIS = /^(ABOUT THIS FAMILY\.txt|Thumbs\.db|.*\.lnk)$/;

// Walter's whole computer and the sample letters. Running it again adds nothing twice.
export function shelveFamily(db: Db, dataDir: string, fixtures: string): number {
  const put = (path: string, folder: string, role: NewFile['role']) =>
    keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder, name: basename(path), bytes: readFileSync(path), role }).fresh;
  const letters = join(fixtures, 'letters');
  let fresh = 0;
  for (const name of readdirSync(letters).sort()) if (put(join(letters, name), 'letters', 'demand')) fresh++;
  const walter = join(fixtures, 'walter');
  for (const e of readdirSync(walter, { recursive: true, withFileTypes: true }).sort((a, b) => join(a.parentPath, a.name).localeCompare(join(b.parentPath, b.name)))) {
    if (!e.isFile() || NOT_HIS.test(e.name)) continue;
    if (put(join(e.parentPath, e.name), relative(walter, e.parentPath), 'paper')) fresh++;
  }
  return fresh;
}

// The picture of a letter that goes to the model. The reader has set it upright; if that came out too heavy, the photo itself goes.
export function letterPicture(dataDir: string, paper: PaperRow): Buffer | undefined {
  if (paper.how !== 'ocr') return undefined;
  const photo = bytesOf(dataDir, paper);
  if (paper.archive_id === FAMILY && paper.folder === 'letters') return photo;
  const path = pictureOf(dataDir, paper, 1);
  const upright = existsSync(path) ? readFileSync(path) : photo;
  const whole = photo[0] === 0xff || photo[0] === 0x89;
  return whole && upright.length > config.model_picture_mb * 1e6 && photo.length < upright.length ? photo : upright;
}

export const SAMPLES = ['pinefield', 'water', 'evergreen', 'trick'] as const;
export type SampleId = (typeof SAMPLES)[number];

const sampleLetter = (db: Db, id: SampleId, visit: string) =>
  db.prepare("SELECT * FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'demand' AND folder = 'letters' AND name = ? AND state = 'done'").get(FAMILY, visit, `${id}.jpg`) as PaperRow | undefined;

// Gives a visit its own copy of a sample letter, already read. Null when the sample is not ready yet.
export function handSample(db: Db, dataDir: string, id: SampleId, visit: string): PaperRow | null {
  const mine = sampleLetter(db, id, visit);
  if (mine) return mine;
  const ours = sampleLetter(db, id, FAMILY);
  if (!ours) return null;
  mkdirSync(papersFolder(dataDir, visit), { recursive: true });
  const copy = (path: (p: { visit_id: string; sha256: string }) => string) => {
    const [from, to] = [path(ours), path({ visit_id: visit, sha256: ours.sha256 })];
    if (existsSync(from) && !existsSync(to)) linkSync(from, to);
  };
  copy((p) => fileOf(dataDir, p));
  for (let n = 1; n <= ours.pages; n++) copy((p) => pictureOf(dataDir, p, n));
  inOneGo(db, () => {
    const id = Number(db.prepare(`INSERT INTO papers(archive_id, visit_id, sha256, folder, name, bytes, state, how, doc_date, role, pages, added)
      SELECT archive_id, ?, sha256, folder, name, bytes, state, how, doc_date, role, pages, ? FROM papers WHERE id = ?`).run(visit, Date.now(), ours.id).lastInsertRowid);
    db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, box, text) SELECT ?, page, char_start, char_end, box, text FROM chunks WHERE paper_id = ? ORDER BY id').run(id, ours.id);
    db.prepare('INSERT INTO pages(paper_id, page, lines, picture) SELECT ?, page, lines, picture FROM pages WHERE paper_id = ?').run(id, ours.id);
  });
  return sampleLetter(db, id, visit)!;
}
