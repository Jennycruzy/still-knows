import { config } from '../config.ts';
import { getCase, moves, openCase, WrongState, type CaseRow } from './cases.ts';
import { FAMILY, inOneGo, isVisitors, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { datesIn, holds, squash } from './facts.ts';
import { lookIn } from './samplepapers.ts';
import { textOf } from './search.ts';
import { TRICK_FOLDER } from './tricks.ts';

// They write again, under the same name or a new one. Every letter is a case of its own and is looked into by itself. Letters
// about one matter are kept together, so no answer to an earlier one can be taken for the answer to a later one.

type Known = Pick<CaseRow, 'id' | 'state' | 'company' | 'account' | 'opened' | 'matter'>;
const matterOf = (c: Pick<CaseRow, 'id' | 'matter'>) => c.matter ?? c.id;
// A trick is our own letter with a visitor's words in it. Every one stands alone.
const isAlone = (db: Db, row: { id: number; archive_id: string }) => row.archive_id === FAMILY && isVisitors(db, row.id);
// A sample letter and one of her own never meet, even in the same visit.
const others = (db: Db, visitId: string, archiveId: string) => (db.prepare('SELECT * FROM cases WHERE visit_id = ? AND archive_id = ? ORDER BY id').all(visitId, archiveId) as CaseRow[]).filter((c) => !isAlone(db, c)) as Known[];

// Clear means the letter prints both the company and the account of one matter, and of no other.
function earlierMatter(db: Db, paper_id: number, visitId: string, archiveId: string): Known | null {
  const text = textOf(db, paper_id);
  const known = others(db, visitId, archiveId).filter((c) => squash(c.account ?? '').length >= 4 && holds(text, c.account));
  return new Set(known.map(matterOf)).size === 1 ? known.findLast((c) => holds(text, c.company)) ?? null : null;
}

// Another picture of a letter we have: every word is the same, and so is the day printed on it.
function sameWords(db: Db, paper_id: number, visitId: string): number | undefined {
  const text = textOf(db, paper_id);
  if (!datesIn(text).length) return undefined;
  const rows = db.prepare('SELECT l.case_id, l.paper_id FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.visit_id = ? AND p.archive_id = (SELECT archive_id FROM papers WHERE id = ?)').all(visitId, paper_id) as { case_id: number; paper_id: number }[];
  return rows.find((r) => squash(textOf(db, r.paper_id)) === squash(text))?.case_id;
}

// A letter that has been read gets a case, whichever way it came. The same letter twice is the same case.
export function openLetter(db: Db, paper_id: number, visitId: string): { case_id: number; again: boolean } {
  return inOneGo(db, () => {
    const had = db.prepare('SELECT case_id FROM letters WHERE paper_id = ? AND visit_id = ?').get(paper_id, visitId) as { case_id: number } | undefined;
    const same = had?.case_id ?? sameWords(db, paper_id, visitId);
    if (same) return { case_id: same, again: true };
    const paper = db.prepare('SELECT archive_id, folder FROM papers WHERE id = ?').get(paper_id) as { archive_id: string; folder: string };
    const trick = paper.folder === TRICK_FOLDER;
    const old = trick ? null : earlierMatter(db, paper_id, visitId, paper.archive_id);
    // A trick is looked into among Walter's papers, like the letter it was made from.
    const case_id = openCase(db, trick ? FAMILY : paper.archive_id, visitId);
    db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visitId, paper_id, Date.now());
    if (old) {
      db.prepare('UPDATE cases SET matter = ? WHERE id = ?').run(matterOf(old), case_id);
      logLine(db, { case_id, kind: 'letter', text: `they wrote again, kept with the earlier letter, account ${shortAccount(old.account)}`, public: true });
    }
    return { case_id, again: false };
  });
}

// Has this letter still to be looked into?
export function toRead(db: Db, row: CaseRow): boolean {
  if (['new', 'digging', 'stuck'].includes(row.state)) return true;
  const { done } = db.prepare('SELECT EXISTS (SELECT 1 FROM proposals p JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ?) AS done').get(row.id) as { done: number };
  return !done && moves.new_letter.from.some((s) => s === row.state);
}

// Not clear enough to put together by itself, but she may know. Two different numbers from one company are two matters.
export function mightBelong(db: Db, row: CaseRow): { case_id: number; company: string | null; opened: number } | null {
  if (!JOINS.includes(row.state) || row.matter || isAlone(db, row) || wrote(db, row.id)) return null;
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
  const mine = asked(db, row.id);
  const near = db.prepare('SELECT other_id FROM alike WHERE case_id = ? ORDER BY score DESC').all(row.id) as { other_id: number }[];
  return near.map((n) => known.find((c) => c.id === n.other_id)).find((c) => c && c.id < row.id && c.state !== 'digging'
    && !(c.company && row.company && squash(c.company) === squash(row.company))
    && asked(db, c.id).some((b) => mine.some((l) => alike(l, b))));
}

const JOINS: CaseRow['state'][] = ['new', 'stuck', 'judged'];
const wrote = (db: Db, id: number) => !!db.prepare('SELECT 1 FROM replies r JOIN approvals a ON a.reply_id = r.id WHERE r.case_id = ? UNION ALL SELECT 1 FROM messages WHERE case_id = ?').get(id, id);

// Her one tap. The letters are kept together from then on. Each keeps the answer it was given.
export function joinCases(db: Db, id: number, other: number, visitId: string): number {
  return inOneGo(db, () => {
    const [row, old] = [getCase(db, id, visitId), getCase(db, other, visitId)];
    if (!row || !old) throw new WrongState('no such case');
    if (old.archive_id !== row.archive_id || isAlone(db, row) || isAlone(db, old) || old.id >= row.id || row.matter || !JOINS.includes(row.state) || old.state === 'digging' || wrote(db, row.id)) throw new WrongState('these cannot be put together now');
    db.prepare('UPDATE cases SET matter = ? WHERE ifnull(matter, id) = ?').run(matterOf(old), matterOf(row));
    logLine(db, { case_id: row.id, kind: 'letter', text: `she put two letters together, account ${shortAccount(old.account ?? row.account)}`, public: true });
    return row.id;
  });
}

// Papers she brought in after a letter of her own was looked into can change the answer. Nobody has written to anyone yet.
export function canBringMore(db: Db, row: CaseRow): boolean {
  // A sample letter on the page is looked into among Walter's papers, and a visitor cannot add to those.
  if ((row.archive_id === FAMILY && row.visit_id !== FAMILY) || row.state !== 'judged' || toRead(db, row) || wrote(db, row.id)) return false;
  const { looks } = db.prepare("SELECT count(*) AS looks FROM log WHERE case_id = ? AND kind = 'again'").get(row.id) as { looks: number };
  return looks < config.looks_again_per_letter;
}

export function canLookAgain(db: Db, row: CaseRow): boolean {
  const { only, leave } = lookIn(db, row);
  return !only && canBringMore(db, row) && !!db.prepare("SELECT 1 FROM papers WHERE archive_id = ? AND visit_id = ? AND role = 'paper' AND state = 'done' AND added > ? AND sha256 != ?").get(row.archive_id, row.visit_id, row.opened, leave ?? '');
}

// It is as if the letter came now, so what she has brought in since counts among the papers he kept before it.
export function lookAgain(db: Db, id: number, visitId: string) {
  inOneGo(db, () => {
    const row = getCase(db, id, visitId);
    if (!row || !canLookAgain(db, row)) throw new WrongState('nothing new to look at');
    db.prepare('DELETE FROM proposals WHERE letter_id = (SELECT max(id) FROM letters WHERE case_id = ?)').run(id);
    db.prepare('UPDATE cases SET opened = ? WHERE id = ?').run(Date.now(), id);
    logLine(db, { case_id: id, kind: 'again', text: 'looking again, because she brought in more papers', public: true });
  });
}
