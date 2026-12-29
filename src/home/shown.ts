import { config } from '../config.ts';
import type { CaseRow } from './cases.ts';
import { FAMILY, type Db } from './db.ts';
import { addMonths, datesIn, holdsName, moneyIn } from './facts.ts';

// The checks and the answer speak in one short way about his papers. Here those words are made to fit this family,
// on their way to the page and to her ears. What was decided stays as it was.

const STOP = /\b(his papers stop in )(\d{4})\b/i;
const howMany = (n: number) => (n < 3 ? ['', 'one', 'two'][n] : n < 9 ? 'a few' : 'some');
const BILL = /\b(?:amount due|balance due|is due|now due|total due|pay by|payable|premium)\b/i;

// One new bill does not make his papers go on, but she can see it lying there. So it is named: "a few bills from this year".
function sinceThen(db: Db, row: CaseRow, year: string, now: Date): string | null {
  const today = now.toISOString().slice(0, 10);
  const name = (db.prepare('SELECT name FROM letters WHERE case_id = ? AND name IS NOT NULL ORDER BY id DESC LIMIT 1').get(row.id) as { name: string } | undefined)?.name;
  const papers = (db.prepare(`SELECT p.doc_date, group_concat(c.text, ' ') AS text FROM papers p JOIN chunks c ON c.paper_id = p.id
    WHERE p.archive_id = ? AND p.visit_id IN (?, ?) AND p.role = 'paper' AND p.state = 'done' AND p.how != 'speech' AND p.added <= ? AND p.doc_date > ? AND p.doc_date <= ? GROUP BY p.id`)
    .all(row.archive_id, row.archive_id, row.visit_id, row.opened, `${year}-12-31`, today) as { doc_date: string; text: string }[]).filter((p) => name && holdsName(p.text, name));
  if (!papers.length) return null;
  const years = [...new Set(papers.map((p) => p.doc_date.slice(0, 4)))].sort();
  const what = papers.every((p) => BILL.test(p.text) && moneyIn(p.text).length) ? 'bill' : 'paper';
  const from = years.length > 1 ? `${years[0]} to ${years.at(-1)}` : years[0] === today.slice(0, 4) ? 'this year' : years[0];
  return `${howMany(papers.length)} ${what}${papers.length === 1 ? '' : 's'} from ${from}`;
}

const APART = 'The dates do not line up.';

// He did end it before the charge, only so long ago that it settles nothing by itself. Then that is what is said.
function longBefore(db: Db, row: CaseRow): string | null {
  const a = db.prepare(`SELECT p.id, l.period_start AS charged, d.end_date AS ended, w.doc_date, (SELECT group_concat(c.text, ' ') FROM chunks c WHERE c.paper_id = w.id) AS text
    FROM proposals p JOIN letters l ON l.id = p.letter_id JOIN doubts d ON d.proposal_id = p.id JOIN papers w ON w.id = p.proof_paper_id
    WHERE l.case_id = ? AND 'cancelled' IN (p.reason, p.ruled_out) AND d.doubt = 'no' AND d.end_date IS NOT NULL AND l.period_start IS NOT NULL
    AND p.id = (SELECT max(q.id) FROM proposals q JOIN letters m ON m.id = q.letter_id WHERE m.case_id = l.case_id)
    AND (SELECT count(*) FROM checks k WHERE k.proposal_id = p.id AND k.passed = 1 AND k.check_id IN ('proof_exists', 'quote_real', 'same_account')) = 3`)
    .get(row.id) as { charged: string; ended: string; doc_date: string | null; text: string } | undefined;
  if (!a || a.charged <= addMonths(a.ended, config.cancel_max_gap_months)) return null;
  const inIt = datesIn(a.text);
  // The day it ended is worked out ("do not renew it in April"). Only the year is told, so the year has to stand in the paper.
  const year = a.ended.slice(0, 4);
  if (inIt.some((d) => d.unsure) || (a.doc_date?.slice(0, 4) !== year && !inIt.some((d) => d.iso.startsWith(year)))) return null;
  return `He ended it long before, in ${year}. That alone can't settle a charge for ${a.charged.slice(0, 4)}.`;
}

// The papers a visitor or a family brings in may be a woman's. The name on the letter is used, or "their".
const theirOwn = (words: string, name: string | null) => (/^I found /.test(words) ? words : words
  .replace(/\bHe (?=cancelled|ended)/, `${name ?? 'They'} `)
  .replace(/\bHere is his letter\b/, 'Here is that letter')
  .replace(/\bhis(?=\.)/g, 'theirs').replace(/\bof his (?=yet)/g, 'of theirs ')
  .replace(/\bHis\b/g, 'Their').replace(/\bhis\b/g, 'their')
  .replace(/\bhe\b/g, 'they'));

export const isWalters = (row: { archive_id: string }, env: NodeJS.ProcessEnv = process.env) => row.archive_id === FAMILY && env.FAMILY_MODE === undefined;

export function asShown(db: Db, row: CaseRow, now = new Date()): <T>(words: T) => T | string {
  const name = isWalters(row) ? null : (db.prepare('SELECT name FROM letters WHERE case_id = ? AND name IS NOT NULL ORDER BY id DESC LIMIT 1').get(row.id) as { name: string } | undefined)?.name ?? null;
  return (words) => {
    if (typeof words !== 'string') return words;
    const before = words === APART ? longBefore(db, row) : null;
    if (before) return isWalters(row) ? before : theirOwn(before, name);
    const stop = STOP.exec(words);
    const later = stop && sinceThen(db, row, stop[2], now);
    const whole = later ? words.replace(STOP, (all, _his, _year, at: number) => `${at ? 'apart' : 'Apart'} from ${later}, h${all.slice(1)}`) : words;
    return isWalters(row) ? whole : theirOwn(whole, name);
  };
}

// The steps of a letter being worked on carry the same words.
export const stepShown = (db: Db, row: CaseRow | undefined, { event, data }: { event: string; data: Record<string, unknown> }) =>
  (row && (event === 'check' || event === 'verdict') ? { ...data, words: asShown(db, row)(data.words) } : data);
