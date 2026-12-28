import { config } from '../config.ts';
import type { CaseRow } from './cases.ts';
import type { Db } from './db.ts';
import { textOf } from './search.ts';

// When a letter is over and done with, one thing he left behind that is not about money may come up: a voice note.
// It never comes while the letter is open or in the first minute, and once she has put it away it stays away.

const PAPERWORK = /[\d$£€]|\b(cancel|bill|pa(y|id)|money|bank|account|member|renew|letter|wr(ite|ote|itten)|cheque|insur|tax|debt|owe|company)/i;

export type Keepsake = { paper_id: number; date: string | null; says: string };

export function keepsakeFor(db: Db, row: CaseRow, now = Date.now()): { keepsake?: Keepsake; keepsake_in?: number } {
  if (row.state !== 'closed') return {};
  const { had } = db.prepare('SELECT count(*) AS had FROM keepsakes WHERE case_id = ?').get(row.id) as { had: number };
  if (had >= config.keepsakes_per_closed_case) return {};
  const notes = db.prepare(`SELECT id, doc_date FROM papers WHERE archive_id = ? AND visit_id IN (?, ?) AND how = 'speech' AND state = 'done'
    AND id NOT IN (SELECT k.paper_id FROM keepsakes k JOIN cases c ON c.id = k.case_id WHERE c.visit_id = ?) ORDER BY doc_date DESC, id`)
    .all(row.archive_id, row.archive_id, row.visit_id, row.visit_id) as { id: number; doc_date: string | null }[];
  for (const { id, doc_date } of notes) {
    const says = textOf(db, id).trim();
    if (!says || says.length > config.keepsake_max_chars || PAPERWORK.test(says)) continue;
    const early = row.opened + config.keepsake_after_seconds * 1000 - now;
    return early > 0 ? { keepsake_in: Math.ceil(early / 1000) } : { keepsake: { paper_id: id, date: doc_date, says } };
  }
  return {};
}

export function putKeepsakeAway(db: Db, row: CaseRow) {
  const { keepsake } = keepsakeFor(db, row);
  if (keepsake) db.prepare('INSERT INTO keepsakes(case_id, paper_id) VALUES (?, ?)').run(row.id, keepsake.paper_id);
}
