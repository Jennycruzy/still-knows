import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { config } from '../config.ts';
import { boxAt, BoxRefused, Changed, type Box, type Item } from '../connectors/box.ts';
import { sameMatter, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, inOneGo, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { asMoney, inWords, moneyIn } from './facts.ts';
import { attachedPicture, bytesOf, keepFile } from './intake.ts';
import { subjectOf, type Page } from './replies.ts';
import type { PaperRow } from './search.ts';

// The family's own readable copy, in their Box folder: a folder for each case, a note she can write in, and two
// folders she can drop things into. Only the family's own cases go there. Her words in a note are a clue for the
// next look and never proof.

export const NOTE = 'Case note.txt';
export const LETTERS_IN = 'Letters in';
export const OLD_PAPERS = 'Old papers';
const INVITE = 'Write anything you like in this file. I read it, keep your words and never change them.';

// Thrown when Box cannot be reached. The case goes on, and the copy is made on a later wake.
export { BoxAway } from '../connectors/box.ts';

export const boxFromStart = (env: NodeJS.ProcessEnv): Box | null => (env.BOX_URL && env.BOX_FOLDER ? boxAt(env.BOX_URL, env.BOX_FOLDER) : null);

// Only the family's own cases and papers go to Box. A visitor's never do.
export class NotFamily extends WrongState {}

export type FamilyCopyOptions = { db: Db; dataDir: string; box: Box };
export type FamilyCopy = ReturnType<typeof startFamilyCopy>;

type NoteRow = { box_file_id: string | null; last_hash: string | null; last_writer: string | null; text: string | null; ours: string; trying: string | null };
type Out = { name: string; bytes: Buffer };

const MB = 1024 * 1024;
const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex');
const day = (ms: number) => inWords(new Date(ms).toISOString().slice(0, 10));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const oneLine = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
// Box takes no slashes and no odd signs in a name. A name read off a letter gets the same care as any other old text.
const plain = (s: string | null) => oneLine((s ?? '').normalize('NFC').replace(/[^\p{L}\p{N} .,'&()+-]|[\u{10000}-\u{10FFFF}]/gu, ' ')).slice(0, config.box_name_chars).replace(/[ .]+$/, '');
const linesOf = (text: string) => text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);

function asText(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

// The lines of one text that the other does not have, each as often as it is there.
function notIn(lines: string[], other: string[]): string[] {
  const left = new Map<string, number>();
  for (const l of other) left.set(l, (left.get(l) ?? 0) + 1);
  return lines.filter((l) => {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    return !n;
  });
}

// What she wrote in a case note, for the next look at that case. It is not one of the papers and can never be quoted as proof.
export function herWords(db: Db, case_id: number): string | null {
  const n = db.prepare('SELECT text, ours FROM notes WHERE case_id = ?').get(case_id) as Pick<NoteRow, 'text' | 'ours'> | undefined;
  const ours = new Set(n?.ours.split('\n'));
  const hers = linesOf(n?.text ?? '').filter((l) => !ours.has(l));
  return hers.length ? hers.join('\n') : null;
}

export function startFamilyCopy({ db, dataDir, box }: FamilyCopyOptions) {
  let going: Promise<unknown> = Promise.resolve();

  // One job at a time, so two looks never write the same thing twice.
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = going.then(work);
    going = mine.catch(() => {});
    return mine;
  }

  // Every case and every paper is looked at here on its way out.
  function familyOnly(row: { archive_id: string; visit_id: string }, case_id: number) {
    if (row.archive_id === FAMILY && row.visit_id === FAMILY) return;
    logLine(db, { kind: 'refused', text: `refused to copy a visitor's papers to the family folder, case ${case_id}`, public: true });
    throw new NotFamily("a visitor's papers never go to Box");
  }

  const noteOf = (case_id: number) => db.prepare('SELECT * FROM notes WHERE case_id = ?').get(case_id) as NoteRow;

  // What has happened in a case, a line for each thing, oldest first. Every line is written into the note once.
  function ourLines(row: CaseRow): string[] {
    const lines: { at: number; says: string }[] = [];
    const letters = db.prepare('SELECT sender, creditor, amount, account, received FROM letters WHERE case_id = ? AND sender IS NOT NULL ORDER BY id').all(row.id) as Record<string, any>[];
    for (const l of letters) {
      const cents = l.amount ? moneyIn(`$${l.amount}`)[0] : undefined;
      const who = `${oneLine(l.sender)}${l.creditor && !same(l.creditor, l.sender) ? ` for ${oneLine(l.creditor)}` : ''}`;
      lines.push({ at: l.received, says: `A letter came from ${who}.${cents === undefined ? '' : ` It asks for ${asMoney(cents)}${l.account ? ` on account ${oneLine(l.account)}` : ''}.`}` });
    }
    const SAID = { not_owed: 'Not owed.', owed: 'This one looks right.', cant_tell: "I can't tell." };
    for (const v of db.prepare("SELECT at, text FROM log WHERE case_id = ? AND kind = 'verdict' AND public = 0 ORDER BY id").all(row.id) as { at: number; text: string }[]) {
      const { answer, words } = JSON.parse(v.text) as { answer: keyof typeof SAID; words: string };
      lines.push({ at: v.at, says: words.startsWith(SAID[answer]) ? words : `${SAID[answer]} ${words}` });
    }
    for (const r of sentReplies(row.id)) lines.push({ at: r.posted_at, says: `${r.kind === 'chase' ? 'A reminder' : 'The reply'} ${r.went_to ? `went to ${r.went_to}` : 'was posted by hand'}.` });
    const came = db.prepare("SELECT received, class, quote FROM messages WHERE case_id = ? AND direction = 'in' AND class IN ('answered','refused','stalling') ORDER BY id").all(row.id) as { received: number; class: string; quote: string | null }[];
    for (const m of came) {
      const says = m.class === 'stalling' ? 'They wrote back, but did not answer.' : `They wrote back${m.class === 'refused' ? ' that it is still due' : ''}: "${oneLine(m.quote)}"`;
      lines.push({ at: m.received, says });
    }
    // This answer is about this letter only. A letter that came since has a folder of its own.
    for (const later of sameMatter(db, row).filter((c) => c.id > row.id)) lines.push({ at: later.opened, says: 'They wrote again. What is said here is about the earlier letter. The new one is looked into by itself and gets a folder of its own.' });
    if (row.state === 'closed' && row.closed) lines.push({ at: row.closed, says: `This case is closed. ${came.some((m) => m.class === 'answered') ? 'They wrote that nothing is owed.' : 'You said it is dealt with.'}` });
    return lines.sort((a, b) => a.at - b.at).map((l) => `${day(l.at)}: ${oneLine(l.says)}`);
  }

  const sentReplies = (case_id: number) =>
    db.prepare("SELECT r.kind, r.body, r.attached_pages, r.posted_at, m.went_to FROM replies r LEFT JOIN messages m ON m.reply_id = r.id AND m.direction = 'out' WHERE r.case_id = ? AND r.posted_at IS NOT NULL ORDER BY r.id")
      .all(case_id) as { kind: 'first' | 'chase'; body: string; attached_pages: string; posted_at: number; went_to: string | null }[];

  // One page of one of his papers, as a picture. With lines blacked out, it is the picture that went and no other.
  function pageOut(row: CaseRow, page: Page, sent?: string): Out | null {
    const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(page.paper_id) as PaperRow | undefined;
    if (!paper) return null;
    familyOnly(paper, row.id);
    const path = attachedPicture(db, dataDir, FAMILY, page);
    if (!path || !existsSync(path)) return null;
    return { name: page.covered && sent ? `${sent}, the copy that went with it.png` : `From his papers, ${plain(paper.name)}, page ${page.page}.png`, bytes: readFileSync(path) };
  }

  // Everything that belongs in a case's folder, apart from the note. The same case always gives the same files.
  function filesOf(row: CaseRow): Out[] {
    const out: Out[] = [];
    const add = (o: Out | null) => void (o && !out.some((x) => same(x.name, o.name)) && out.push(o));
    const letters = db.prepare('SELECT p.* FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = ? ORDER BY l.id').all(row.id) as PaperRow[];
    letters.forEach((paper, i) => {
      familyOnly(paper, row.id);
      const kind = /^\.[a-z0-9]{1,5}$/.exec(extname(paper.name).toLowerCase())?.[0] ?? '';
      try {
        add({ name: `Their letter${i ? ` ${i + 1}` : ''}${kind}`, bytes: bytesOf(dataDir, paper) });
      } catch {}
    });
    const put = db.prepare('SELECT p.proof_paper_id, p.pointer FROM proposals p JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ? AND EXISTS (SELECT 1 FROM checks c WHERE c.proposal_id = p.id) ORDER BY p.id DESC LIMIT 1')
      .get(row.id) as { proof_paper_id: number | null; pointer: string | null } | undefined;
    if (put?.proof_paper_id) add(pageOut(row, { paper_id: put.proof_paper_id, page: (JSON.parse(put.pointer ?? '{}') as { page?: number }).page ?? 1 }));
    sentReplies(row.id).forEach((r, i) => {
      const name = `${r.kind === 'chase' ? 'Reminder' : 'Reply'} ${i + 1}`;
      const withIt = (JSON.parse(r.attached_pages) as Page[]).map((p) => pageOut(row, p, name)).filter((o) => o !== null);
      withIt.forEach(add);
      const top = r.went_to ? [`Sent to ${r.went_to} on ${day(r.posted_at)}`, `Subject: ${subjectOf(row.account)}`] : [`Posted by hand on ${day(r.posted_at)}`];
      const text = [...top, '', r.body, ...(withIt.length ? ['', `With it went: ${withIt.map((o) => o.name).join(', ')}`] : [])].join('\n');
      add({ name: `${name}, sent ${day(r.posted_at)}.txt`, bytes: Buffer.from(`${text}\n`) });
    });
    const came = db.prepare("SELECT sender, received, body FROM messages WHERE case_id = ? AND direction = 'in' AND class IN ('answered','refused','stalling') ORDER BY id").all(row.id) as { sender: string; received: number; body: string }[];
    came.forEach((m, i) => add({ name: `Their answer ${i + 1}, ${day(m.received)}.txt`, bytes: Buffer.from(`From: ${m.sender}\nReceived: ${day(m.received)}\n\n${m.body}\n`) }));
    return out;
  }

  function say(row: CaseRow, who: 'I changed' | 'you changed', added: string[], gone: string[]) {
    const count = [added.length ? `${added.length} added` : '', gone.length ? `${gone.length} taken out` : ''].filter(Boolean).join(', ');
    const kept = who === 'you changed' ? '. Your words are kept as a clue for the next look' : '';
    logLine(db, { case_id: row.id, kind: 'note', text: `${who} the case note: ${count}${kept}, account ${shortAccount(row.account)}`, public: true });
    // Her own words stay out of the log that anyone may read.
    const lines = [...added.map((l) => `+ ${l}`), ...gone.map((l) => `- ${l}`)];
    const more = lines.length - config.note_lines_logged;
    logLine(db, { case_id: row.id, kind: 'note', text: [`${who}:`, ...lines.slice(0, config.note_lines_logged), ...(more > 0 ? [`and ${more} more`] : [])].join('\n'), public: false });
  }

  // The note is not as we left it. Lines we were in the middle of writing are ours. Every other change is hers, and is kept.
  function readBack(row: CaseRow, n: NoteRow, at: Item, bytes: Buffer): boolean {
    const text = at.size > config.note_max_kb * 1024 ? null : asText(bytes);
    if (text === null) {
      // Too long, or no longer plain text. It is hers to keep as it is: we read no more of it and add nothing.
      db.prepare("UPDATE notes SET box_file_id = ?, last_hash = ?, last_writer = 'her', trying = NULL WHERE case_id = ?").run(at.id, at.sha1, row.id);
      logLine(db, { case_id: row.id, kind: 'note', text: `you changed the case note and I cannot read it now. I left it as it is, account ${shortAccount(row.account)}`, public: true });
      return true;
    }
    const [was, is] = [linesOf(n.text ?? ''), linesOf(text)];
    const tried = new Set<string>(n.trying ? JSON.parse(n.trying) : []);
    const added = notIn(is, was);
    const [mine, hers, gone] = [added.filter((l) => tried.has(l)), added.filter((l) => !tried.has(l)), notIn(was, is)];
    const she = hers.length + gone.length > 0;
    inOneGo(db, () => {
      db.prepare('UPDATE notes SET box_file_id = ?, last_hash = ?, last_writer = ?, text = ?, ours = ?, trying = NULL WHERE case_id = ?')
        .run(at.id, sha1(bytes), she ? 'her' : mine.length ? 'me' : n.last_writer, text, [...linesOf(n.ours), ...mine].join('\n'), row.id);
      if (mine.length) say(row, 'I changed', mine, []);
      if (she) say(row, 'you changed', hers, gone);
    });
    return she;
  }

  // What we are about to write is written down first. If we are cut off after Box takes it, the next look knows those lines as our own.
  async function write(row: CaseRow, bytes: Buffer, lines: string[], send: () => Promise<Item>) {
    db.prepare('UPDATE notes SET trying = ? WHERE case_id = ?').run(JSON.stringify(lines), row.id);
    let item: Item;
    try {
      item = await send();
    } catch (e) {
      if (!(e instanceof Changed)) throw e;
      // She was writing at the same moment. Hers stands, and ours waits for the next look.
      db.prepare('UPDATE notes SET trying = NULL WHERE case_id = ?').run(row.id);
      return;
    }
    inOneGo(db, () => {
      db.prepare("UPDATE notes SET box_file_id = ?, last_hash = ?, last_writer = 'me', text = ?, ours = ?, trying = NULL WHERE case_id = ?")
        .run(item.id, sha1(bytes), bytes.toString('utf8'), [...linesOf(noteOf(row.id).ours), ...lines].join('\n'), row.id);
      say(row, 'I changed', lines, []);
    });
  }

  // Reads the note back, then adds whatever has happened since. Our lines only ever go after hers.
  async function keepNote(row: CaseRow, folder: string, there: Item[]): Promise<boolean> {
    db.prepare('INSERT OR IGNORE INTO notes(case_id) VALUES (?)').run(row.id);
    let n = noteOf(row.id);
    const at = there.find((i) => !i.folder && i.id === n.box_file_id) ?? there.find((i) => !i.folder && same(i.name, NOTE));
    const lines = ourLines(row);
    if (!at) {
      const head = `${plain(row.company) || 'A letter'}${row.account ? `, account ${oneLine(row.account)}` : ''}`;
      const bytes = Buffer.from(`${head}\n${INVITE}\n\n${lines.join('\n')}\n`);
      db.prepare("UPDATE notes SET ours = '', text = NULL WHERE case_id = ?").run(row.id);
      await write(row, bytes, [head, INVITE, ...lines], () => box.put(folder, NOTE, bytes));
      return false;
    }
    const most = config.note_max_kb * 1024;
    let now: Buffer | null = null;
    let she = false;
    if (at.sha1 !== n.last_hash) {
      now = at.size > most ? Buffer.alloc(0) : await box.get(at.id, most);
      she = readBack(row, n, at, now);
      n = noteOf(row.id);
    }
    const told = new Set(linesOf(n.ours));
    const fresh = lines.filter((l) => !told.has(l));
    if (!fresh.length || at.size > most) return she;
    now ??= await box.get(at.id, most);
    const text = asText(now);
    // If it changed again while we were reading, the next look takes it from there.
    if (text === null || sha1(now) !== n.last_hash) return she;
    const end = text.includes('\r\n') ? '\r\n' : '\n';
    const bytes = Buffer.concat([now, Buffer.from(`${!text || text.endsWith('\n') ? '' : end}${fresh.join(end)}${end}`)]);
    await write(row, bytes, fresh, () => box.putAgain(at, bytes));
    return she;
  }

  async function copyOne(row: CaseRow, top: Item[]) {
    familyOnly(row, row.id);
    const want = filesOf(row);
    let folder = top.find((i) => i.folder && i.id === row.box_folder)?.id;
    if (!folder) {
      folder = await box.folder(`${plain(row.company) || 'A letter'}, ${day(row.opened)}, case ${row.id}`);
      db.prepare('UPDATE cases SET box_folder = ? WHERE id = ?').run(folder, row.id);
    }
    const there = await box.list(folder);
    let put = 0;
    for (const f of want) {
      const had = there.find((i) => !i.folder && same(i.name, f.name));
      if (had?.sha1 === sha1(f.bytes)) continue;
      try {
        await (had ? box.putAgain(had, f.bytes) : box.put(folder, f.name, f.bytes));
        put++;
      } catch (e) {
        // Someone got there first. The next look sees what they left.
        if (!(e instanceof Changed)) throw e;
      }
    }
    return { put, you_changed: await keepNote(row, folder, there) };
  }

  const oneCase = (case_id: number) => db.prepare('SELECT * FROM cases WHERE id = ?').get(case_id) as CaseRow | undefined;

  // Every family case that has an answer. If Box is away we stop, and the next wake starts again from the top.
  async function copyAll() {
    const rows = db.prepare('SELECT id FROM cases WHERE archive_id = ? AND visit_id = ? AND answer IS NOT NULL ORDER BY id').all(FAMILY, FAMILY) as { id: number }[];
    const done = { cases: 0, put: 0, you_changed: [] as number[] };
    if (!rows.length) return done;
    const top = await box.list();
    for (const { id } of rows) {
      const row = oneCase(id);
      if (!row) continue;
      try {
        const one = await copyOne(row, top);
        done.cases++;
        done.put += one.put;
        if (one.you_changed) done.you_changed.push(id);
      } catch (e) {
        // One case that cannot go must not hold up the others.
        if (!(e instanceof BoxRefused) && !(e instanceof NotFamily)) throw e;
        if (e instanceof BoxRefused) logLine(db, { case_id: id, kind: 'late', text: `could not copy this case to the family folder, account ${shortAccount(row.account)}`, public: true });
      }
    }
    return done;
  }

  // New files in the two folders she can drop things into. Each is kept once, as it came, and nothing here opens it.
  async function takeIn() {
    const top = await box.list();
    const most = config.file_mb.family * MB;
    const seen = db.prepare('SELECT 1 FROM came_by_box WHERE box_file_id = ? AND sha1 = ?');
    let came = 0;
    for (const [name, role] of [[LETTERS_IN, 'demand'], [OLD_PAPERS, 'paper']] as const) {
      const folder = top.find((i) => i.folder && same(i.name, name))?.id ?? (await box.folder(name));
      for (const item of await box.list(folder)) {
        if (item.folder || !item.sha1 || seen.get(item.id, item.sha1)) continue;
        if (came >= config.box_files_per_look) break;
        // One that is gone again, or grew while we looked, is left for the next look.
        const fits = item.size > 0 && item.size <= most;
        const bytes = fits ? await box.get(item.id, most).catch((e) => (e instanceof BoxRefused ? undefined : Promise.reject(e))) : null;
        if (bytes === undefined) continue;
        inOneGo(db, () => {
          const kept = bytes && keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: name, name: item.name, bytes, role });
          db.prepare('INSERT OR IGNORE INTO came_by_box(box_file_id, sha1, paper_id) VALUES (?,?,?)').run(item.id, bytes ? sha1(bytes) : item.sha1, kept ? kept.id : null);
          const what = role === 'demand' ? 'a letter' : 'an old paper';
          if (!kept) logLine(db, { kind: 'box', text: `left ${what} in the family folder: it is empty or too big`, public: true });
          else if (kept.fresh) logLine(db, { kind: 'box', text: `${what} came in through the family folder`, public: true });
        });
        if (bytes) came++;
      }
    }
    // Every letter that came this way and has no case yet, so one that was missed is handed over the next time.
    const letters = db.prepare("SELECT p.* FROM papers p WHERE p.role = 'demand' AND p.id IN (SELECT paper_id FROM came_by_box) AND NOT EXISTS (SELECT 1 FROM letters l WHERE l.paper_id = p.id) ORDER BY p.id").all() as PaperRow[];
    return { came, letters };
  }

  return {
    // One case now: after an answer, a reply that went, something they wrote back, or a close.
    copyCase: (case_id: number) =>
      inTurn(async () => {
        const row = oneCase(case_id);
        if (!row) throw new WrongState('no such case');
        familyOnly(row, case_id);
        return row.answer ? copyOne(row, await box.list()) : { put: 0, you_changed: false };
      }),
    copyAll: () => inTurn(copyAll),
    takeIn: () => inTurn(takeIn),
  };
}
