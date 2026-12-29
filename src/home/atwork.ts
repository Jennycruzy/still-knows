import { config } from '../config.ts';
import type { CaseRow } from './cases.ts';
import { FAMILY, logLine, type Db } from './db.ts';
import { latestTry, tell } from './events.ts';

// What the two machines did for one letter, and how long it really took. All of it is read from the record of that run.

export type ReaderDid = { woke?: number | null; opened?: number; closed?: boolean; wiped?: number | null };

// The letter is opened before anybody looks into it, so this is kept against the paper. Whoever is already watching is told too.
export function readerSaid(db: Db, paper_id: number, did: ReaderDid) {
  const row = db.prepare("SELECT c.id FROM letters l JOIN cases c ON c.id = l.case_id WHERE l.paper_id = ? AND c.state = 'digging'").get(paper_id) as { id: number } | undefined;
  logLine(db, { case_id: null, kind: 'opened', text: JSON.stringify({ paper_id, ...did }), public: false });
  if (row) tell(db, row.id, 'reader', did);
}

// The same for his own old file, opened there again beside the search. `left` is said when it was not done after all.
export type AgainDid = ReaderDid & { name?: string; same?: boolean; left?: true };
export type Again = Omit<AgainDid, 'left'> & { waiting: boolean; wiping: boolean };

export type AtWork = { home: number | null; again?: Again; left?: true; reader: (ReaderDid & { wiping: boolean }) | null };

// `home` is null for a letter played back from an earlier run, and `reader` for one it was not needed for.
export function atWork(db: Db, row: CaseRow, paper: { id: number; archive_id: string; added: number }, now = Date.now()): AtWork {
  const from = latestTry(db, row.id);
  const at = (what: string) => (db.prepare(`SELECT at FROM log WHERE case_id = ? AND public = 0 AND id >= ? AND ${what} ORDER BY id LIMIT 1`).get(row.id, from) as { at: number } | undefined)?.at;
  const [began, done] = [at("kind = 'dig'"), at("kind = 'verdict'")];
  // Time spent standing in line is not work.
  const home = began && done && !at("kind IN ('recorded','queued')") ? done - began : null;
  if (paper.archive_id === FAMILY) return { home, reader: null, ...againOf(db, row.id, from, now) };
  const rows = db.prepare("SELECT at, text FROM log WHERE kind = 'opened' AND public = 0 AND at >= ? AND json_extract(text, '$.paper_id') = ? ORDER BY id").all(paper.added, paper.id) as { at: number; text: string }[];
  if (!rows.length) return { home, reader: null };
  const { paper_id: _, ...did } = Object.assign({}, ...rows.map((r) => JSON.parse(r.text)));
  // His one old paper may be opened after the letter, before the wipe that follows both.
  return { home, reader: { ...did, wiping: did.wiped === undefined && now - rows[0].at < (config.reader_seconds_per_file + config.reader_wake_seconds) * 1000 } };
}

function againOf(db: Db, case_id: number, from: number, now: number): { again?: Again; left?: true } {
  const rows = db.prepare("SELECT at, text FROM log WHERE case_id = ? AND public = 0 AND id >= ? AND kind = 'again' ORDER BY id").all(case_id, from) as { at: number; text: string }[];
  if (!rows.length) return {};
  const { left, ...did } = Object.assign({}, ...rows.map((r) => JSON.parse(r.text))) as AgainDid;
  const within = (since: number, seconds: number) => now - since < seconds * 1000;
  const waiting = did.opened === undefined && within(rows[0].at, config.beside_waits_seconds + config.beside_seconds + config.reader_wake_seconds);
  if (left || (did.opened === undefined && !waiting)) return { left: true };
  return { again: { ...did, waiting, wiping: !waiting && did.wiped === undefined && within(rows.at(-1)!.at, config.reader_wake_seconds) } };
}
