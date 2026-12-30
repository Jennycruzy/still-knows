import { atWork, helpedBy } from './atwork.ts';
import { sameMatter, type CaseRow } from './cases.ts';
import { FAMILY, isVisitors, type Db } from './db.ts';
import { stepsSince } from './events.ts';
import { daySaid, findQuote, isDate, moneyIn, periodInWords } from './facts.ts';
import { subjectOf } from './replies.ts';
import { toRead } from './repeats.ts';
import { pagesOf, textOf, type PaperRow, type Pointer } from './search.ts';
import { asShown } from './shown.ts';
import { howItHeld, isTrick, orderIn } from './tricks.ts';

// Everything one screen needs about a case, and where on each picture the pencil goes.

type Line = { start: number; end: number; box: [number, number, number, number] | null };
type Range = { start: number; end: number };

export function linesOf(db: Db, paper_id: number, page: number): Line[] {
  const row = db.prepare('SELECT lines FROM pages WHERE paper_id = ? AND page = ?').get(paper_id, page) as { lines: string } | undefined;
  return row ? JSON.parse(row.lines) : [];
}

// A photo is never quite straight, so the box of a line is taller the longer the line is. That tells how far the page
// leans, and the left edges tell which way.
function leanOf(lines: Line[]): number {
  // A speck on the photo can be read as a line of its own. It says nothing about the lean.
  const boxes = lines.flatMap((l) => (l.box && l.box[2] - l.box[0] > 0.02 ? [l.box] : []));
  const middle = (all: number[]) => all.sort((a, b) => a - b)[all.length >> 1] ?? 0;
  // The middle one of all the slopes between two lines, so that one big heading does not count for much.
  const slope = (of: number[][], x: (b: number[]) => number, y: (b: number[]) => number, apart: number) =>
    middle(of.flatMap((a, i) => of.slice(0, i).filter((b) => Math.abs(x(a) - x(b)) > apart).map((b) => (y(a) - y(b)) / (x(a) - x(b)))));
  const taller = slope(boxes, (b) => b[2] - b[0], (b) => b[3] - b[1], 0.08);
  // A straight margin moves sideways as the page turns. Headings in the middle have no part in it.
  const margin = middle(boxes.map((b) => b[0]));
  const side = -slope(boxes.filter((b) => Math.abs(b[0] - margin) < 0.03), (b) => b[1], (b) => b[0], 0.03);
  // Tall letters make a line look as if it leans, and an uneven margin does too. The smaller of the two is nearer the truth.
  return Math.sign(side) * Math.min(Math.abs(side), Math.max(0, taller));
}

// How wide each letter is in ordinary print. An m takes as much room as four of the letter i.
const WIDE = new Map<string, number>();
for (const [wide, letters] of [[2.2, 'ijl'], [2.8, " !,./:;ftI|'"], [3.4, '-()r"'], [5, 'ckvxyzsJ'], [6.1, 'FTZL'], [6.7, 'ABEKPSVXY&'], [7.2, 'CDHNRUw'], [7.8, 'GOQ'], [8.3, 'mM'], [9.4, 'W%'], [10, '@']] as const) for (const c of letters) WIDE.set(c, wide);
const wideOf = (text: string) => [...text].reduce((sum, c) => sum + (WIDE.get(c) ?? 5.6), 0);

// A line's box is cut down to the words we mean, by how far along the line they are.
export function underline(text: string, lines: Line[], ranges: Range[], photo: boolean): number[][] {
  const lean = photo ? leanOf(lines) : 0;
  return ranges.flatMap(({ start, end }) =>
    lines.flatMap(({ start: from, end: to, box }) => {
      if (!box || to <= start || from >= end || to === from) return [];
      const [left, top, right, bottom] = box;
      const line = text.slice(from, to).trimEnd();
      const at = (n: number) => left + ((right - left) * wideOf(line.slice(0, Math.max(n - from, 0)))) / (wideOf(line) || 1);
      // How far the words sit below the high end of the line, and above the low end.
      const drop = lean >= 0 ? (at(start) - left) * lean : (right - at(end)) * -lean;
      const rise = lean >= 0 ? (right - at(end)) * lean : (at(start) - left) * -lean;
      const room = Math.min(1, (0.6 * (bottom - top)) / (drop + rise || 1));
      return [[at(start), top + drop * room, at(end), bottom - rise * room, ...(lean ? [lean] : [])].map((n) => Math.round(n * 10000) / 10000)];
    }),
  );
}

const about = (p: PaperRow) => ({ paper_id: p.id, name: p.name, folder: p.folder, date: p.doc_date, how: p.how, pages: p.pages, from_company: p.role === 'company_message' });
const proofPaper = (db: Db, p: PaperRow) => ({ ...about(p), date: daySaid(p.doc_date, textOf(db, p.id)) });
const paperRow = (db: Db, id: number) => db.prepare('SELECT * FROM papers WHERE id = ?').get(id) as PaperRow | undefined;

const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const MONTHS = new RegExp(`(?:\\d{1,2}\\s+)?${MONTH}(?:\\s+\\d{4})?\\s+to\\s+(?:\\d{1,2}\\s+)?${MONTH}\\s+\\d{4}|\\b\\d{4}(?=\\s+(?:renewal|dues|fee))`, 'gi');

function letterView(db: Db, l: Record<string, any>) {
  const paper = paperRow(db, l.paper_id)!;
  const pages = pagesOf(db, paper.id);
  const [page, text] = [...pages].find(([, t]) => l.account && findQuote(t, l.account)) ?? [...pages][0] ?? [1, ''];
  const ranges: Range[] = [];
  if (l.account) ranges.push(...[findQuote(text, l.account)].filter((r) => r !== null));
  const cents = l.amount && moneyIn(l.amount)[0];
  for (const m of text.matchAll(/[$£€]\s?[\d,]+(?:\.\d\d)?/g)) if (cents && moneyIn(m[0])[0] === cents) ranges.push({ start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(MONTHS)) ranges.push({ start: m.index, end: m.index + m[0].length });
  const lines = linesOf(db, paper.id, page);
  const order = isTrick(paper) ? orderIn(text) : null;
  const photo = paper.how === 'ocr';
  const claims = underline(text, lines, ranges, photo);
  const touched = lines.filter((line) => ranges.some((r) => line.start < r.end && line.end > r.start));
  return {
    ...about(paper), page, received: l.received,
    sender: l.sender, creditor: l.creditor, amount: l.amount, account: l.account, letter_date: l.letter_date, months: monthsOf(l),
    // The orders come after the claim, and the page draws them in another pencil.
    marks: order ? [...claims, ...underline(text, lines, [order], photo)] : claims, claims: claims.length, order: !!order,
    says: touched.length ? text.slice(touched[0].start, touched.at(-1)!.end).replace(/\s+/g, ' ') : null,
  };
}

function proofView(db: Db, paper_id: number | null, pointer: string | null, quote: string | null) {
  const paper = paper_id === null ? undefined : paperRow(db, paper_id);
  if (!paper) return null;
  const at = (pointer ? JSON.parse(pointer) : {}) as Partial<Pointer>;
  const page = at.page ?? 1;
  const text = pagesOf(db, paper.id).get(page) ?? '';
  const found = quote ? findQuote(text, quote, at.char_start, at.char_end) : null;
  // A quote that stops in the middle of a sentence is shown to the end of it.
  const rest = found && !/[.!?]$/.test(text.slice(found.start, found.end).trimEnd()) ? /^(?:(?!\n\s*\n)(?:[^.!?]|[.!?](?!\s|$))){0,120}[.!?](?=\s|$)/.exec(text.slice(found.end)) : null;
  if (found && rest) found.end += rest[0].length;
  return { ...proofPaper(db, paper), page, says: found && rest ? text.slice(found.start, found.end).replace(/\s+/g, ' ') : quote, marks: found ? underline(text, linesOf(db, paper.id, page), [found], paper.how === 'ocr') : [] };
}

// What he said out loud, long ago. It is a clue she can hear for herself, never the proof.
function heard(db: Db, clues: string) {
  return (JSON.parse(clues) as { paper_id: number; quote: string }[]).flatMap(({ paper_id, quote }) => {
    const paper = paperRow(db, paper_id);
    const at = paper?.how === 'speech' ? findQuote(pagesOf(db, paper_id).get(1) ?? '', quote) : null;
    const said = at && (db.prepare('SELECT ms_start FROM chunks WHERE paper_id = ? AND char_start <= ? ORDER BY char_start DESC LIMIT 1').get(paper_id, at.start) as { ms_start: number } | undefined);
    return said ? [{ ...about(paper!), says: quote, ms_start: said.ms_start, sample: paper!.visit_id === FAMILY }] : [];
  });
}

// A place in one of his papers, the way the page lays it down: a voice note to hear, or a page with the words underlined.
export function shownAt(db: Db, paper_id: number, pointer: Pointer, quote: string) {
  const [note] = heard(db, JSON.stringify([{ paper_id, quote }]));
  return note ? { ...note, voice: true } : { ...proofView(db, paper_id, JSON.stringify(pointer), quote)!, voice: false };
}

const monthsOf = (l: Record<string, any>) => (isDate(l.period_start) && isDate(l.period_end) ? periodInWords([l.period_start, l.period_end]) : null);
const letterOf = (db: Db, case_id: number) => db.prepare('SELECT * FROM letters WHERE case_id = ?').get(case_id) as Record<string, any> | undefined;

// One letter as the pile and the list under a letter show it. An answer is only ever given beside the letter it was made for.
export function inThePile(db: Db, row: CaseRow) {
  const l = letterOf(db, row.id);
  const to_read = toRead(db, row);
  // A visitor's reply that would have been mailed stays here, and that is what the page says of it.
  const stayed = isVisitors(db, row.id) && db.prepare("SELECT how FROM replies WHERE case_id = ? AND posted_at IS NOT NULL ORDER BY id DESC LIMIT 1").get(row.id)?.how === 'mail';
  return { case_id: row.id, matter: row.matter ?? row.id, state: row.state, answer: to_read ? null : row.answer, to_read, stayed, sender: l?.sender ?? null, amount: l?.amount ?? null, months: l ? monthsOf(l) : null, received: l?.received ?? row.opened };
}

// Every letter about this matter, newest first, each with its own answer and what we sent about it.
function historyOf(db: Db, matter: CaseRow[]) {
  const sent = db.prepare('SELECT posted_at AS at, body FROM replies WHERE case_id = ? AND posted_at IS NOT NULL ORDER BY id');
  const back = db.prepare("SELECT received AS at, class FROM messages WHERE case_id = ? AND direction = 'in' AND class IN ('answered','refused','stalling') ORDER BY id DESC LIMIT 1");
  return matter.map((c) => ({ ...inThePile(db, c), sent: sent.all(c.id) as { at: number; body: string }[], back: (back.get(c.id) ?? null) as { at: number; class: string } | null }));
}

export function caseView(db: Db, row: CaseRow) {
  const letter = letterOf(db, row.id);
  const shown = asShown(db, row);
  const matter = sameMatter(db, row);
  const history = historyOf(db, matter);
  const put = db.prepare('SELECT p.* FROM proposals p JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ? AND EXISTS (SELECT 1 FROM checks c WHERE c.proposal_id = p.id) ORDER BY p.id DESC LIMIT 1').get(row.id) as Record<string, any> | undefined;
  const second = put && (db.prepare('SELECT doubt, paper_id, why FROM doubts WHERE proposal_id = ?').get(put.id) as { doubt: string; paper_id: number | null } | undefined);
  const judged = row.answer !== null && put && !toRead(db, row);
  const verdict = judged ? stepsSince(db, row.id, 0).filter((s) => s.event === 'verdict').at(-1)?.data : undefined;
  const reply = db.prepare('SELECT id, kind, body, attached_pages, send_to, how, drafted, posted_at FROM replies WHERE case_id = ? ORDER BY id DESC LIMIT 1').get(row.id) as Record<string, any> | undefined;
  const yes = reply && db.prepare('SELECT 1 FROM approvals WHERE reply_id = ?').get(reply.id);
  const gone = db.prepare("SELECT r.id, r.body, r.posted_at, r.attached_pages, m.id AS message_id, m.remote_id FROM messages m JOIN replies r ON r.id = m.reply_id WHERE m.case_id = ? AND m.direction = 'out' ORDER BY m.id").all(row.id) as Record<string, any>[];
  // Mail that was agreed to and has not surely gone: ask her again, still finding out, or simply late.
  const late = row.state !== 'approved_not_sent' ? null : !yes ? 'ask_again' : gone.some((g) => g.id === reply!.id) ? 'unsure' : 'late';
  const checks = judged ? (db.prepare('SELECT check_id, passed, detail FROM checks WHERE proposal_id = ? ORDER BY id').all(put.id) as { check_id: string; passed: number; detail: string }[]) : [];
  const from_company = db.prepare("SELECT id, received, class, quote, body FROM messages WHERE case_id = ? AND direction = 'in' ORDER BY id").all(row.id) as { class: string }[];
  const its_paper = letter && paperRow(db, letter.paper_id);
  const look_at = judged ? (verdict?.look_at as { paper_id: number; page: number } | undefined) : undefined;
  const to_see = look_at && paperRow(db, look_at.paper_id);
  const doubted = judged && second?.doubt === 'yes' && second.paper_id !== null && second.paper_id !== put.proof_paper_id ? paperRow(db, second.paper_id) : undefined;
  return {
    letter: letter ? letterView(db, letter) : null,
    words: shown((verdict?.words as string) ?? null),
    failed_check: verdict?.failed_check ?? null,
    // The answer's own words often say what to check. The agent's idea is only used when they do not.
    what_to_check: judged && row.answer === 'cant_tell' && !/\bCheck\b/.test(String(verdict?.words)) ? shown(put.what_to_check) : null,
    checks: checks.map((c) => ({ check: c.check_id, passed: c.passed === 1, words: shown(c.detail) })),
    trick: judged && its_paper && isTrick(its_paper) ? howItHeld(db, row, its_paper, put.answer, shown((checks.find((c) => c.check_id === verdict?.failed_check) ?? checks.find((c) => !c.passed))?.detail ?? null)) : null,
    work: its_paper ? atWork(db, row, its_paper) : null,
    helped: judged ? helpedBy(db, row) : null,
    proof: judged ? proofView(db, put.proof_paper_id, put.pointer, put.quote) : null,
    proof2: judged ? proofView(db, put.proof2_paper_id, put.pointer2, put.quote2) : null,
    heard: judged ? heard(db, put.clues) : [],
    doubt_paper: doubted ? { ...proofPaper(db, doubted), page: 1, says: null, marks: [] } : null,
    // A paper for her to read herself. Nothing in it is underlined, because nothing in it was proved.
    look_at: to_see ? { ...proofPaper(db, to_see), page: look_at.page, says: null, marks: [] } : null,
    reply: reply ? { ...reply, subject: subjectOf(row.account), attached_pages: JSON.parse(reply.attached_pages) } : null,
    late,
    inbox: gone.filter((g) => g.remote_id).map((g) => ({ id: g.message_id, reply_id: g.id, at: g.posted_at, subject: subjectOf(row.account), body: g.body, page: JSON.parse(g.attached_pages).length > 0 })),
    said_no_before: history.some((l) => l.case_id <= row.id && l.back?.class === 'refused') || from_company.some((m) => m.class === 'refused'),
    first_ever: (db.prepare("SELECT count(*) AS n FROM papers WHERE archive_id = ? AND visit_id IN (?, ?) AND role IN ('paper','company_message')").get(row.archive_id, row.archive_id, row.visit_id) as { n: number }).n === 0
      && !db.prepare('SELECT 1 FROM cases WHERE archive_id = ? AND visit_id = ? AND id < ?').get(row.archive_id, row.visit_id, row.id),
    earlier: history.filter((l) => l.case_id < row.id),
    // They have written again since. Whatever is shown of this letter, she is told that first.
    newer: history[0].case_id > row.id ? history[0] : null,
    messages: from_company,
  };
}
