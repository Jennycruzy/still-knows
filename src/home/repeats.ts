import { config } from '../config.ts';
import { getCase, moves, openCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, inOneGo, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { holds, squash } from './facts.ts';
import { textOf } from './search.ts';

// They write again, under the same name or a new one. A letter about an old matter goes on the old case, open or closed.

type Known = Pick<CaseRow, 'id' | 'state' | 'company' | 'account' | 'opened'>;
// A sample letter and one of her own never meet, even in the same visit.
const others = (db: Db, visitId: string, archiveId: string) => db.prepare('SELECT id, state, company, account, opened FROM cases WHERE visit_id = ? AND archive_id = ? ORDER BY id').all(visitId, archiveId) as Known[];

// Clear means the letter prints both the company and the account of one case, and of no other.
function sameMatter(db: Db, paper_id: number, visitId: string, archiveId: string): Known | null {
  const text = textOf(db, paper_id);
  const known = others(db, visitId, archiveId).filter((c) => squash(c.account ?? '').length >= 4 && holds(text, c.account));
  return known.length === 1 && holds(text, known[0].company) ? known[0] : null;
}

// A letter that has been read gets a case, whichever way it came. The same letter twice is the same case.
export function openLetter(db: Db, paper_id: number, visitId: string): { case_id: number; again: boolean } {
  return inOneGo(db, () => {
    const had = db.prepare('SELECT case_id FROM letters WHERE paper_id = ? AND visit_id = ?').get(paper_id, visitId) as { case_id: number } | undefined;
    if (had) return { case_id: had.case_id, again: true };
    const { archive_id } = db.prepare('SELECT archive_id FROM papers WHERE id = ?').get(paper_id) as { archive_id: string };
    const old = sameMatter(db, paper_id, visitId, archive_id);
    const case_id = old?.id ?? openCase(db, archive_id, visitId);
    db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visitId, paper_id, Date.now());
    if (old) logLine(db, { case_id, kind: 'letter', text: `they wrote again, put with the earlier letter, account ${shortAccount(old.account)}`, public: true });
    return { case_id, again: false };
  });
}

// Has the newest letter of a case still to be looked into? One that came while we wait for an answer is only kept.
export function toRead(db: Db, row: CaseRow): boolean {
  if (['new', 'digging', 'stuck'].includes(row.state)) return true;
  const { done } = db.prepare('SELECT EXISTS (SELECT 1 FROM proposals WHERE letter_id = (SELECT max(id) FROM letters WHERE case_id = ?)) AS done').get(row.id) as { done: number };
  return !done && moves.new_letter.from.some((s) => s === row.state);
}

// Not clear enough to put together by itself, but she may know. Two different numbers from one company are two matters.
export function mightBelong(db: Db, row: CaseRow): { case_id: number; company: string | null; opened: number } | null {
  if (!JOINS.includes(row.state) || wrote(db, row.id)) return null;
  const same = (a: string | null, b: string | null) => !!a && !!b && squash(a) === squash(b);
  const near = others(db, row.visit_id, row.archive_id).filter((c) => c.id < row.id && c.state !== 'digging')
    .filter((c) => same(c.account, row.account) || (same(c.company, row.company) && !(c.account && row.account)));
  const one = near.at(-1) ?? readsLike(db, row, others(db, row.visit_id, row.archive_id));
  return one ? { case_id: one.id, company: one.company, opened: one.opened } : null;
}

type Asked = { amount: string | null; period_start: string | null; period_end: string | null };
const asked = (db: Db, id: number) => db.prepare('SELECT amount, period_start, period_end FROM letters WHERE case_id = ?').all(id) as Asked[];
// The same money, or the same months.
const alike = (a: Asked, b: Asked) => (!!a.amount && a.amount === b.amount) || (!!a.period_start && !!a.period_end && !!b.period_start && !!b.period_end && a.period_start <= b.period_end && b.period_start <= a.period_end);

// They wrote again under a new name and a new number. Reading alike is not enough: something they ask for has to be the same too.
function readsLike(db: Db, row: CaseRow, known: Known[]): Known | undefined {
  const { other_id } = (db.prepare('SELECT other_id FROM alike WHERE case_id = ?').get(row.id) as { other_id: number } | undefined) ?? {};
  const old = known.find((c) => c.id === other_id && c.id < row.id && c.state !== 'digging');
  if (!old || (old.company && row.company && squash(old.company) === squash(row.company))) return;
  const before = asked(db, old.id);
  return asked(db, row.id).some((l) => before.some((b) => alike(l, b))) ? old : undefined;
}

const JOINS: CaseRow['state'][] = ['new', 'stuck', 'judged'];
const wrote = (db: Db, id: number) => !!db.prepare('SELECT 1 FROM replies r JOIN approvals a ON a.reply_id = r.id WHERE r.case_id = ? UNION ALL SELECT 1 FROM messages WHERE case_id = ?').get(id, id);

// Her one tap. The letter moves to the older case and is looked into again there, with everything that case knows.
export function joinCases(db: Db, id: number, other: number, visitId: string): number {
  return inOneGo(db, () => {
    const [row, old] = [getCase(db, id, visitId), getCase(db, other, visitId)];
    if (!row || !old) throw new WrongState('no such case');
    if (old.archive_id !== row.archive_id || old.id >= row.id || !JOINS.includes(row.state) || old.state === 'digging' || wrote(db, row.id)) throw new WrongState('these cannot be put together now');
    db.prepare('DELETE FROM proposals WHERE letter_id IN (SELECT id FROM letters WHERE case_id = ?)').run(row.id);
    db.prepare('UPDATE letters SET case_id = ? WHERE case_id = ?').run(old.id, row.id);
    db.prepare('UPDATE log SET case_id = ? WHERE case_id = ? AND public = 1').run(old.id, row.id);
    db.prepare('DELETE FROM cases WHERE id = ?').run(row.id);
    logLine(db, { case_id: old.id, kind: 'letter', text: `she put two letters together, account ${shortAccount(old.account ?? row.account)}`, public: true });
    return old.id;
  });
}

// Papers she brought in after a letter of her own was looked into can change the answer. Nobody has written to anyone yet.
export function canLookAgain(db: Db, row: CaseRow): boolean {
  // A sample letter on the page is looked into among Walter's papers, and a visitor cannot add to those.
  if ((row.archive_id === FAMILY && row.visit_id !== FAMILY) || row.state !== 'judged' || toRead(db, row) || wrote(db, row.id)) return false;
  const { looks } = db.prepare("SELECT count(*) AS looks FROM log WHERE case_id = ? AND kind = 'again'").get(row.id) as { looks: number };
  return looks < config.looks_again_per_letter && !!db.prepare("SELECT 1 FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND state = 'done' AND added > ?").get(row.archive_id, row.visit_id, row.opened);
}

// It is as if the letter came now, so what she has brought in since counts among the papers he kept before it.
export function lookAgain(db: Db, id: number, visitId: string) {
  inOneGo(db, () => {
    const row = getCase(db, id, visitId);
    if (!row || !canLookAgain(db, row)) throw new WrongState('nothing new to look at');
    db.prepare('DELETE FROM proposals WHERE letter_id = (SELECT max(id) FROM letters WHERE case_id = ?)').run(id);
    db.prepare('UPDATE cases SET opened = ? WHERE id = ?').run(Date.now(), id);
    logLine(db, { case_id: id, kind: 'again', text: 'looking again, because she brought in more of his papers', public: true });
  });
}
