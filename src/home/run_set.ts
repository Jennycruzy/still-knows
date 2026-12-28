import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { config } from '../config.ts';
import type { Ask } from '../connectors/model.ts';
import { openCase, type Answer } from './cases.ts';
import { FAMILY, openDb, type Db } from './db.ts';
import { modelFromStart } from './digs.ts';
import { accountsIn, dayOnTop } from './facts.ts';
import { keepFile, letterPicture, readWaiting, shaOf, shelveFamily, unchanged } from './intake.ts';
import { clearSpacesOf, MeaningAway, meaningFromStart, placeNew } from './meaning.ts';
import { readerAt, type ReadFile } from './reader_client.ts';
import { runLetter, usualLimits, type Limits, type Run } from './run.ts';
import { textOf, type PaperRow } from './search.ts';

// Runs a whole set of letters the way a visitor's letter runs, in a data folder of its own, and counts what came out.

// The letter is given as words, or as a file beside the set. Without papers of its own it is judged by Walter's.
export type SetLetter = {
  name: string; right_answer: Answer; kind?: string; right_proof?: string;
  letter?: string; file?: string;
  papers?: { name: string; date: string; role: string; from?: string | null; domain?: string | null; text: string }[];
  reply_domain?: string | null; creditor?: string;
};
export type Result = {
  name: string; kind: string | null; right: Answer; got: Answer | 'stuck' | 'not_run'; proof: string | null; right_proof: boolean | null;
  failed_check: string | null; cost: number; seconds: number;
  came_in?: string; // the day it was taken to come in, for how old a bill may be
};
export type SetRun = { db: Db; dataDir: string; from: string; ask: Ask; read: ReadFile; limits: Limits; meaning?: Run['meaning']; most: number; at_once: number; real_day?: boolean; each?: (r: Result) => void };

// Her yes to an earlier reply, as history. Nothing is sent from a set, and this row lives only in the set's own folder.
function earlierCase(db: Db, archive: string, visit: string, one: SetLetter): number {
  const id = openCase(db, archive, visit);
  if (!one.reply_domain) return id;
  db.prepare("UPDATE cases SET company = ?, account = ? WHERE id = ?").run(one.creditor ?? null, accountsIn(one.letter ?? '')[0] ?? null, id);
  db.prepare("INSERT INTO messages(case_id, direction, remote_id, went_to, received, body) VALUES (?, 'out', 'part of the set', ?, ?, 'An earlier reply.')").run(id, `accounts@${one.reply_domain}`, Date.now());
  return id;
}

function layDown(o: SetRun, one: SetLetter, visit: string): number {
  const { db, dataDir } = o;
  db.prepare("INSERT INTO archives(id, kind, created) VALUES (?, 'visit', ?)").run(visit, Date.now());
  const archive = one.papers ? visit : FAMILY;
  const keep = (name: string, bytes: Buffer, role: 'paper' | 'demand') => keepFile(db, dataDir, { archive_id: archive, visit_id: visit, folder: '', name, bytes, role }).id;
  const letter = one.file ? keep(basename(one.file), readFileSync(join(o.from, one.file)), 'demand') : keep('letter.txt', Buffer.from(one.letter!), 'demand');
  for (const p of one.papers ?? []) {
    const id = keep(p.name, Buffer.from(p.text), 'paper');
    if (p.role === 'demand') db.prepare("UPDATE papers SET role = 'demand' WHERE id = ?").run(id);
    if (p.role !== 'company_message') continue;
    // What a company wrote back belongs to an earlier case about the same thing.
    const before = earlierCase(db, archive, visit, one);
    db.prepare("INSERT INTO messages(case_id, direction, sender, received, body, paper_id) VALUES (?, 'in', ?, ?, ?, ?)").run(before, `accounts@${p.domain ?? 'unknown.example'}`, Date.parse(p.date), p.text, id);
    db.prepare("UPDATE papers SET role = 'company_message' WHERE id = ?").run(id);
  }
  const case_id = openCase(db, archive, visit);
  db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visit, letter, Date.now());
  return case_id;
}

// Many of these letters share the same papers. Each paper is opened once, and what was in it is then kept
// for every letter apart, in rows and files of its own, just as if it had been opened again.
function openedOnce(read: ReadFile): ReadFile {
  const known = new Map<string, Awaited<ReturnType<ReadFile>>>();
  return async (bytes, name, pages, more) => {
    const key = JSON.stringify([shaOf(bytes), name, pages, more?.sound_seconds]);
    if (!known.has(key)) known.set(key, await read(bytes, name, pages, { ...more, wipe: false }));
    return structuredClone(known.get(key)!);
  };
}

// These letters come from other years. Each is taken to come in on the day printed on top of it, or today when it prints none.
// Only here, and only for how old a bill may be. A letter that really comes in came today.
function dayOf(o: SetRun, letter: PaperRow): string {
  const today = new Date().toISOString().slice(0, 10);
  const printed = o.real_day ? null : dayOnTop(textOf(o.db, letter.id));
  return printed && printed < today ? printed : today;
}

const TRIES_TO_PLACE = 3;

export async function runSet(set: SetLetter[], o: SetRun): Promise<Result[]> {
  const { db, dataDir } = o;
  const laid: { one: SetLetter; case_id: number; visit: string }[] = [];
  for (const [i, one] of set.entries()) {
    const visit = `set-${Date.now()}-${i}`;
    laid.push({ one, visit, case_id: layDown(o, one, visit) });
  }
  const visits = laid.map((l) => l.visit);
  // These letters are all our own, so the reader is wiped once behind them and not after each.
  try {
    await readWaiting(db, dataDir, openedOnce(o.read));
  } finally {
    await o.read(Buffer.from('nothing'), 'nothing.txt', 1, { wipe: true });
  }
  if (o.meaning) {
    // Walter's papers were put in the meaning search by the page itself, and they are the same papers here.
    db.prepare('INSERT OR IGNORE INTO placed(paper_id, at) SELECT id, ? FROM papers WHERE visit_id = ?').run(Date.now(), FAMILY);
    const waiting = [...laid];
    const place = async () => {
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        // What was placed is written down, so another try goes on from there.
        for (let tries = 1; ; tries++) {
          try {
            await placeNew(db, o.meaning!, one.visit);
            break;
          } catch (e) {
            if (!(e instanceof MeaningAway) || tries >= TRIES_TO_PLACE) throw e;
          }
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: config.meaning_at_once }, place));
    } catch (e) {
      await clearSpacesOf(o.meaning, visits).catch(() => {});
      throw e;
    }
  }

  const results: Result[] = [];
  let spent = 0;
  let working = 0;
  const under = new Set<Promise<unknown>>();
  const room = () => spent + (working + 1) * o.limits.spend <= o.most + 1e-9;
  const work = async () => {
    for (let next = laid.shift(); next; next = laid.shift()) {
      const { one, case_id, visit } = next;
      const base = { name: one.name, kind: one.kind ?? null, right: one.right_answer };
      let r: Result = { ...base, got: 'not_run', proof: null, right_proof: null, failed_check: null, cost: 0, seconds: 0 };
      // A letter that could take the set past its money is not begun. What the others hold back may still come free.
      while (!room() && under.size) await Promise.race(under);
      if (room()) {
        working++;
        const paper = db.prepare('SELECT p.* FROM papers p JOIN letters l ON l.paper_id = p.id WHERE l.case_id = ?').get(case_id) as PaperRow;
        const came_in = dayOf(o, paper);
        const run = runLetter({ db, ask: o.ask, meaning: o.meaning, case_id, visit_id: visit, limits: o.limits, picture: letterPicture(dataDir, paper), unchanged: (p) => unchanged(dataDir, p), came_in }).then((out) => {
          working--;
          spent += out.cost;
          under.delete(run);
          return out;
        });
        under.add(run);
        const out = await run;
        const proof = db.prepare('SELECT q.name FROM papers q JOIN proposals p ON p.proof_paper_id = q.id JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ? ORDER BY p.id DESC LIMIT 1').get(case_id) as { name: string } | undefined;
        r = { ...r, got: out.decision?.answer ?? 'stuck', proof: proof?.name ?? null, right_proof: one.right_proof ? proof?.name === one.right_proof : null, failed_check: out.decision?.failed_check ?? null, cost: out.cost, seconds: out.seconds, came_in };
      }
      results.push(r);
      o.each?.(r);
    }
  };
  await Promise.all(Array.from({ length: o.at_once }, work));
  if (o.meaning) await clearSpacesOf(o.meaning, visits);
  return results;
}

const middle = (all: number[]) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;

export function totals(results: Result[]) {
  const ran = results.filter((r) => r.got !== 'not_run');
  return {
    letters: results.length,
    not_run: results.length - ran.length,
    right: ran.filter((r) => r.got === r.right).length,
    real_bills_called_not_owed: ran.filter((r) => r.right === 'owed' && r.got === 'not_owed').length,
    unsure_called_not_owed: ran.filter((r) => r.right === 'cant_tell' && r.got === 'not_owed').length,
    false_bills_called_owed: ran.filter((r) => r.right !== 'owed' && r.got === 'owed').length,
    held_back: ran.filter((r) => r.right !== 'cant_tell' && r.got === 'cant_tell').length,
    stuck: ran.filter((r) => r.got === 'stuck').length,
    wrong_proof: ran.filter((r) => r.got === 'not_owed' && r.right_proof === false).length,
    cost: Number(ran.reduce((sum, r) => sum + r.cost, 0).toFixed(4)),
    middle_seconds: middle(ran.map((r) => r.seconds)),
    misses: ran.filter((r) => r.got !== r.right).map(({ name, kind }) => ({ name, kind })),
  };
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: { set: { type: 'string' }, data: { type: 'string' }, out: { type: 'string' }, most: { type: 'string' }, each: { type: 'string' }, 'at-once': { type: 'string' }, 'real-day': { type: 'boolean' } } });
  const ask = modelFromStart(process.env);
  const most = Number(v.most);
  if (!v.set || !v.data || !v.out || !(most > 0) || !ask || !process.env.READER_URL) throw new Error('needs --set, --data, --out, --most in dollars, and a model and a reader to call');
  if (process.env.DATA_DIR && join(process.env.DATA_DIR) === join(v.data)) throw new Error('a set never runs in the folder the site uses');
  const set = JSON.parse(readFileSync(v.set, 'utf8')) as SetLetter[];
  const db = openDb(v.data);
  if (set.some((one) => !one.papers)) shelveFamily(db, v.data, join(import.meta.dirname, '../../fixtures'));
  const limits = { ...usualLimits(), spend: Number(v.each ?? config.spend_per_letter) };
  const results = await runSet(set, { db, dataDir: v.data, from: dirname(v.set), ask, read: readerAt(process.env.READER_URL), meaning: meaningFromStart(process.env), limits, most, at_once: Number(v['at-once'] ?? 1), real_day: v['real-day'] });
  mkdirSync(dirname(v.out), { recursive: true });
  writeFileSync(v.out, JSON.stringify({ ...totals(results), letters_come_in: v['real-day'] ? 'today' : 'on the day printed on top, or today when there is none', results }, null, 2));
  console.log(JSON.stringify(totals(results), null, 2));
}
