import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAMILY, type Db } from './db.ts';
import { shaOf } from './intake.ts';
import type { PaperRow, Scope } from './search.ts';

// The sample bill and old paper for a visitor with no letter to hand. They come in, are opened and are judged like her own,
// and are known only by what is in the files, so that a later run can be paid for and played back like our other letters.

export const PAIR = 'boat yard';
const at = (name: string) => shaOf(readFileSync(join(import.meta.dirname, '../../page', name)));
export const BILL = at('sample-bill.jpg');
export const RECEIPT = at('sample-receipt.doc');
export const isOurs = (sha: string) => sha === BILL || sha === RECEIPT;

export type Pair = { bill: number; receipt: number };

// The two papers of a letter that is our bill, with our old paper read and beside it.
export function pairOf(db: Db, letter: { id: number; sha256: string; archive_id: string; visit_id: string } | undefined): Pair | null {
  if (letter?.sha256 !== BILL) return null;
  const receipt = db.prepare("SELECT id FROM papers WHERE archive_id = ? AND visit_id = ? AND sha256 = ? AND role = 'paper' AND state = 'done'").get(letter.archive_id, letter.visit_id, RECEIPT) as { id: number } | undefined;
  return receipt ? { bill: letter.id, receipt: receipt.id } : null;
}

export const letterOf = (db: Db, case_id: number) => db.prepare('SELECT p.* FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = ? ORDER BY l.id DESC LIMIT 1').get(case_id) as PaperRow | undefined;

// Our bill is laid beside our paper alone, and her own letters are never looked for in ours.
export function lookIn(db: Db, row: { id: number; archive_id: string }): Pick<Scope, 'only' | 'leave'> {
  if (row.archive_id === FAMILY) return {};
  return letterOf(db, row.id)?.sha256 === BILL ? { only: RECEIPT } : { leave: RECEIPT };
}

// The papers have new numbers in every visit. A recording keeps the numbers of its own day, and they are changed for today's.
export function renumbered<T>(value: T, was: Pair, now: Pair): T {
  if (Array.isArray(value)) return value.map((v) => renumbered(v, was, now)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key,
    !/^(proof2?_)?paper_id$/.test(key) ? renumbered(v, was, now) : v === was.receipt ? now.receipt : v === was.bill ? now.bill : v])) as T;
}
