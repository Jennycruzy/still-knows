import { config } from '../config.ts';
import { logLine, type Db } from './db.ts';

// What the page watches while a letter is worked on. Every step is kept, so a second tab or a lost
// connection gets the same steps again. None of these lines are public.

export type LiveEvent = 'queued' | 'recorded' | 'letter_read' | 'search' | 'paper_opened' | 'paper_found' | 'check' | 'verdict' | 'reply_ready' | 'stuck' | 'stopped' | 'reader' | 'again';
export const LAST: LiveEvent[] = ['reply_ready', 'stuck', 'stopped'];
const NAMES = "'queued','recorded','letter_read','search','paper_opened','paper_found','check','verdict','reply_ready','stuck','stopped','reader','again'";

export type Step = { seq: number; event: LiveEvent; data: Record<string, unknown> };

export const tell = (db: Db, case_id: number, event: LiveEvent, fields: Record<string, unknown> = {}) =>
  logLine(db, { case_id, kind: event, text: JSON.stringify(fields), public: false });

// What was not taken and why a letter ended without an answer, in our own words. It is never sent to the page.
export const keepWhy = (db: Db, case_id: number, why: string) => logLine(db, { case_id, kind: 'why', text: why, public: false });

export function stepsSince(db: Db, case_id: number, seq: number): Step[] {
  const rows = db.prepare(`SELECT id, kind, text FROM log WHERE case_id = ? AND id > ? AND public = 0 AND kind IN (${NAMES}) ORDER BY id`).all(case_id, seq) as { id: number; kind: LiveEvent; text: string }[];
  return rows.map((r) => ({ seq: r.id, event: r.kind, data: JSON.parse(r.text) }));
}

// Trying again starts a clean list, so the page only ever sees the steps of the latest try.
export const startSteps = (db: Db, case_id: number) => logLine(db, { case_id, kind: 'dig', text: '', public: false });
export const recordedAt = (db: Db, case_id: number) => (db.prepare("SELECT json_extract(text, '$.run_at') AS at FROM log WHERE case_id = ? AND id > ? AND kind = 'recorded'").get(case_id, latestTry(db, case_id)) as { at: number } | undefined)?.at ?? null;
export const latestTry = (db: Db, case_id: number) => (db.prepare("SELECT ifnull(max(id), 0) AS id FROM log WHERE case_id = ? AND kind = 'dig'").get(case_id) as { id: number }).id;

// "PF-20417" is written down as "…17" wherever anyone may read it.
export const shortAccount = (account: string | null) => (account ? `…${account.replace(/[^A-Za-z0-9]/g, '').slice(-config.log_account_digits_shown)}` : 'no number');

// The name of a file can have an account number in it too.
export const shortNumbers = (text: string) => text.replace(/\d{5,}/g, (n) => `…${n.slice(-config.log_account_digits_shown)}`);
