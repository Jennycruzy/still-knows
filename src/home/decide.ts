import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import type { Ask } from '../connectors/model.ts';
import { accountsIn, addDays, addMonths, asMoney, datesIn, endsMonth, findQuote, holds, holdsName, inWords, isDate, moneyIn, nameWords, notRenewed, paidOn, payDetails, periodIn, saysNothingOwed, saysPaid, squash, strangePayee, unbroken, widen, wordsIn, type Period } from './facts.ts';
import { endsIt, isLetter } from './ended.ts';
import { CLAIMS, fill, fromFile, SECOND_READER, TRY_AGAIN } from './prompts.ts';
import { allPapers, pagesOf, paperInScope, papersThatMatter, textOf, type PaperRow, type Pointer, type Scope, type Whole } from './search.ts';
import { askedOn, clausesOf, markedPaid, restExplained } from './sums.ts';

// Plain code decides. A proposal can be stopped here and it can never be raised.

export type Answer = 'not_owed' | 'owed' | 'cant_tell';
export type Reason = 'cancelled' | 'paid' | 'not_his' | 'company_cleared';
type Row = Reason | 'owed';

export type Put = {
  answer: Answer; reason: Reason | null; ruled_out: Row | null;
  proof_paper_id: number | null; pointer: Pointer | null; quote: string | null;
  proof2_paper_id: number | null; pointer2: Pointer | null; quote2: string | null;
  clues: { paper_id: number; pointer: Pointer; quote: string }[];
};
export type Letter = {
  text: string; sender: string | null; creditor: string | null; amount: string | null; account: string | null; name: string | null;
  period_start: string | null; period_end: string | null;
};
export type CheckName = 'letter_read' | 'proof_exists' | 'quote_real' | 'same_account' | 'dates_fit' | 'no_doubt' | 'right_source' | 'bill_fits' | 'papers_reach';
export type Checked = { check: CheckName; passed: boolean; words: string };
export type Doubt = { author: string; author2: string | null; amount: number | null; period: Period | null; end: string | null; doubt: 'yes' | 'no'; paper: string | null; paper_id: number | null; why: string; papers_given: number[]; model: string; cost: number; seconds: number };
export type Decision = {
  answer: Answer; reason: Reason | null; words: string; failed_check: CheckName | null; checks: Checked[]; doubt: Doubt | null; clues: Put['clues'];
  his_paper: boolean; // one of his papers may go with a reply that asks for details
  he_ended_it: boolean; // and it is his cancellation
};

export type Since = { paper_id: number; came: string; known: boolean }; // known: it came from where her reply on that case went
export type Question = {
  db: DatabaseSync; scope: Scope; letter: Letter; put: Put; ask: Ask;
  papers_reach: string | null;
  came_in: string; // the day the letter came in, never a day printed on it
  unchanged: (paper: PaperRow) => boolean; // the stored file still has the hash it came with
  approved_domain?: string | null; // where her approved reply on this account went
  told?: (paper: PaperRow) => string | null; // the domain a company's message came from
  since?: Since | null; // the newest message about this account that came in on another case
  found?: (paper: PaperRow, quote: string, pointer: Pointer) => void;
  near?: number[]; // papers the second reader may also see, after the ones it must
  signal?: AbortSignal;
};

const ALL: CheckName[] = ['letter_read', 'proof_exists', 'quote_real', 'same_account', 'dates_fit', 'no_doubt'];
export const MUST_PASS: Record<Row, CheckName[]> = {
  cancelled: [...ALL, 'papers_reach'],
  not_his: [...ALL, 'papers_reach'],
  paid: [...ALL, 'right_source'],
  company_cleared: [...ALL, 'right_source'],
  owed: [...ALL, 'right_source', 'bill_fits'],
};

const PASSED: Record<CheckName, string> = {
  letter_read: 'I could read the letter.',
  proof_exists: 'The paper is there, just as it was saved.',
  quote_real: 'The words are in the paper.',
  same_account: 'It is about the same account.',
  dates_fit: 'The dates line up.',
  no_doubt: 'A second look found nothing against it.',
  right_source: "It is the company's own word.",
  bill_fits: 'It matches his last bill.',
  papers_reach: 'His papers cover those months.',
};

const NO_MONTHS = 'The letter does not say which months it is for.';

export const centsOf = (amount: string | null) => (amount && /^\d+\.\d\d$/.test(amount) ? Math.round(Number(amount) * 100) : null);
const same = (a: Period | null, b: Period | null) => String(a) === String(b);
const readPeriod = (l: Letter): Period | null => (isDate(l.period_start) && isDate(l.period_end) && l.period_start <= l.period_end ? [l.period_start, l.period_end] : null);
const unique = <T>(list: T[]) => [...new Set(list)];

// "Dear Mr Pruett" is the person his papers name in full, when they nearly all name the same one.
function inFull(name: string | null, papers: Whole[]): string | null {
  const [, title, surname] = /^(mr|mrs|ms|miss|dr)\b\.?\s*(\S+)$/i.exec(name?.trim() ?? '') ?? [];
  if (!surname) return name;
  const seen = new Map<string, number>();
  const printed = new RegExp(`(?<![A-Za-z])(?!(?:Mr|Mrs|Ms|Miss|Dr|Dear|To)\\b)([A-Z])[a-z]*\\.?\\s+(?:[A-Z]\\.?\\s+)?${surname.replace(/[^\p{L}'’-]/gu, '')}(?![a-z])`, 'g');
  for (const p of papers) for (const first of unique([...p.text.matchAll(printed)].map((m) => m[1]))) seen.set(first, (seen.get(first) ?? 0) + 1);
  const [top] = [...seen].sort((a, b) => b[1] - a[1]);
  const share = top ? top[1] / [...seen.values()].reduce((n, c) => n + c, 0) : 0;
  return share === 1 || (share >= 0.8 && /mr$|dr/i.test(title)) ? `${top[0]} ${surname}` : name;
}

// The dated papers of the person the letter names, oldest first.
function datedPapers(db: DatabaseSync, scope: Scope, letter: { name: string | null; creditor: string | null }, today: string, opened = Infinity): Whole[] {
  const kept = new Map((db.prepare(`SELECT l.paper_id, l.creditor FROM letters l JOIN papers p ON p.id = l.paper_id WHERE p.archive_id = ?`).all(scope.archive_id) as { paper_id: number; creditor: string | null }[]).map((k) => [k.paper_id, k.creditor]));
  const papers = allPapers(db, scope).filter((p) => p.role === 'paper' && p.how !== 'speech' && p.added <= opened);
  const name = inFull(letter.name, papers);
  return papers
    .filter((p) => p.doc_date && p.doc_date <= today && name && holdsName(p.text, name))
    .filter((p) => !kept.has(p.id) || squash(kept.get(p.id) ?? '') === squash(letter.creditor ?? ''))
    .sort((a, b) => a.doc_date!.localeCompare(b.doc_date!));
}

// How far his papers go. The walk stops at the first long gap, so one new bill never stretches it.
export function papersReach(db: DatabaseSync, scope: Scope, letter: { name: string | null; creditor: string | null }, opened: number, today: string): { last: string | null; paper_id: number | null } {
  const dated = datedPapers(db, scope, letter, today, opened);
  let last: Whole | null = null;
  for (const paper of dated) {
    if (last && paper.doc_date! >= addMonths(last.doc_date!, config.coverage_gap_years * 12)) break;
    last = paper;
  }
  return { last: last?.doc_date ?? null, paper_id: last?.id ?? null };
}

export function quoteAt(pages: Map<number, string>, pointer: Pointer | null, quote: string | null, account: string | null): string | null {
  const page = pointer && pages.get(pointer.page ?? 0);
  if (!page || !quote || pointer.page === undefined) return null;
  const at = findQuote(page, quote, pointer.char_start, pointer.char_end);
  if (!at) return null;
  if (wordsIn(quote) < config.quote_min_words) {
    const lines = `${unbroken(page)}\n`;
    const row = page.slice(lines.lastIndexOf('\n', at.start - 1) + 1, lines.indexOf('\n', at.end));
    if (squash(row) !== squash(quote) || !(holds(row, account) || accountsIn(row).length || moneyIn(row).length)) return null;
  }
  const { start, end } = widen(page, at);
  return page.slice(start, end);
}

function readDoubt(text: string): Pick<Doubt, 'author' | 'author2' | 'amount' | 'period' | 'end' | 'doubt' | 'paper' | 'why'> | null {
  let v: any;
  try {
    v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const authors = ['company', 'bank', 'him', 'other_person', 'unclear'];
  const period = v?.period ?? null;
  if (!authors.includes(v?.author) || (v.author2 != null && !authors.includes(v.author2)) || !['yes', 'no'].includes(v.doubt)) return null;
  if (period !== null && !(Array.isArray(period) && period.length === 2 && period.every(isDate) && period[0] <= period[1])) return null;
  if (v.end != null && !isDate(v.end)) return null;
  const amount = centsOf(typeof v.amount === 'number' ? v.amount.toFixed(2) : typeof v.amount === 'string' ? v.amount.replace(/^[$£€]\s?|,/g, '') : null);
  const why = typeof v.why === 'string' ? v.why.replace(/\s+/g, ' ').trim().slice(0, config.why_max_chars) : '';
  return { author: v.author, author2: v.author2 ?? null, amount, period, end: v.end ?? null, doubt: v.doubt, paper: typeof v.paper === 'string' ? v.paper : null, why };
}

// A mail is the company's own word only when it came from where her approved reply went.
function fromCompany(q: Pick<Question, 'told' | 'approved_domain'>, paper: PaperRow): boolean {
  const domain = q.told?.(paper);
  return paper.role === 'company_message' && !!domain && !!q.approved_domain && domain.toLowerCase() === q.approved_domain.toLowerCase();
}

// Words for something that ended and then went on. An offer to come back counts too: it is better to ask once too often.
const WENT_ON = /\b(?:re-?(?:join|open|instat|activat|start|enrol|subscri|new(?!s))[a-z]*|resum(?:e[ds]?|ing|ption)|welcome back|(?:new|another|second|fresh) (?:\w+ )?(?:contract|agreement|member(?:ship)?|subscription|account|policy|plan|lease|term)|(?:join|open|start|sign|tak|took|subscri|enrol|connect|deliver)[a-z]*\b[^.!?\n]{0,40}\bagain|back (?:with us|as a member|on (?:our|the) (?:books|list)))\b/i;

// Money that came in and went out again.
const BACK = '(?:sent (?:\\w+ ){0,5}back|came back|returned|bounced|dishonou?red|not (?:been )?honou?red|refused|reversed|recalled|stopped|taken back|unpaid)';
const MONEY = '(?:cheques?|checks?|payments?|debits?|transfers?)';
const WENT_BACK = new RegExp(`\\b${MONEY}\\b[^.!?]{0,160}\\b${BACK}\\b|\\b${BACK}\\b[^.!?]{0,40}\\b${MONEY}\\b|\\b(?:sent|gave|given|handed) (?:\\w+ ){0,3}${MONEY} (?:\\w+ ){0,4}back\\b|\\b(?:insufficient|not enough|lack of) funds\\b`, 'i');

// What he typed himself, a note or a list, is not a company's or a bank's paper.
const TYPED_BY_HIM = /\.(?:txt|text|md|csv|json|log|xlsx?|wks|ods)$/i;

async function secondReader(q: Pick<Question, 'db' | 'scope' | 'letter' | 'ask' | 'signal' | 'near' | 'told' | 'approved_domain' | 'since'>, row: keyof typeof CLAIMS, proofs: Whole[], leave: number[] = []): Promise<Doubt | string> {
  const cents = centsOf(q.letter.amount);
  const papers = allPapers(q.db, q.scope).filter((p) => !leave.includes(p.id));
  const { always, perhaps } = papersThatMatter(papers, { creditor: q.letter.creditor, account: q.letter.account, cents });
  const given = [...proofs, ...always.filter((p) => !proofs.some((o) => o.id === p.id))];
  const size = (list: Whole[]) => list.reduce((n, p) => n + p.text.length, 0);
  if (given.length > config.second_reader_papers_max || size(given) > config.second_reader_chars_max) return 'There is too much here for me to be sure.';
  const near = (q.near ?? []).flatMap((id) => papers.find((p) => p.id === id) ?? []);
  for (const p of [...perhaps, ...near]) {
    if (given.length === config.second_reader_papers_max) break;
    if (!given.some((g) => g.id === p.id) && size(given) + p.text.length <= config.second_reader_chars_max) given.push(p);
  }
  const system = fill(SECOND_READER, { name: q.letter.name ?? 'him', claim: CLAIMS[row] });
  // A file name is a stranger's words too, so out here a paper is only a number.
  const from = (p: Whole) => (p.role !== 'company_message' ? '' : fromCompany(q, p) || (q.since?.known && q.since.paper_id === p.id) ? ', a message from the company' : ', a message from an address we never wrote to');
  const text = [
    `THE LETTER:\n${fromFile(q.letter.text)}`,
    'PAPER PUT FORWARD: paper 1',
    ...(proofs[1] ? ['SECOND PAPER PUT FORWARD: paper 2'] : []),
    'THE PAPERS:',
    ...given.map((p, i) => `[paper ${i + 1}] ${p.doc_date ? `dated ${inWords(p.doc_date)}` : 'no date'}${from(p)}\n${fromFile(`File name: ${p.name}\n${p.text}`)}`),
    `Answer with one JSON object with exactly these keys: author, author2, amount, period, end, why, paper, doubt. Dates as YYYY-MM-DD. amount as digits with two decimals, or null. period is a list of two dates or null. doubt is "yes" or "no".`,
  ].join('\n\n');
  const spent = { cost: 0, seconds: 0 };
  for (let turn = 0; turn <= config.second_reader_retries; turn++) {
    try {
      const said = await q.ask({ job: 'doubt', system, messages: [{ role: 'user', text: turn ? `${text}\n\n${TRY_AGAIN}` : text }], max_tokens: config.second_reader_tokens, signal: q.signal });
      spent.cost += said.cost;
      spent.seconds += said.seconds;
      const read = readDoubt(said.text);
      if (!read) continue;
      const number = /^\W*(?:paper )?(\d{1,2})\W*$/i.exec(read.paper ?? '')?.[1];
      const named = (number ? given[+number - 1] : given.find((p) => p.name === read.paper)) ?? null;
      const why = read.why.replace(/\[?\bpaper (\d{1,2})\b\]?/gi, (as_is, n) => given[+n - 1]?.name ?? as_is);
      return { ...read, why, paper: named?.name ?? null, paper_id: named?.id ?? null, papers_given: given.map((p) => p.id), model: said.model, ...spent };
    } catch (e) {
      if (q.signal?.aborted) throw e;
      break; // the caller has already tried twice
    }
  }
  return 'I could not take a second look at this.';
}

// The same second look at one message from the company. When nobody could look, that is an error and not a doubt.
export async function saysCleared(q: Pick<Question, 'db' | 'scope' | 'letter' | 'ask' | 'unchanged' | 'signal' | 'told' | 'approved_domain'>, paper_id: number): Promise<boolean> {
  const paper = paperInScope(q.db, q.scope, paper_id);
  if (paper?.role !== 'company_message' || paper.state !== 'done' || !q.unchanged(paper)) return false;
  let failed: unknown;
  const ask: Ask = async (question) => {
    try {
      return await q.ask(question);
    } catch (e) {
      failed = e;
      throw e;
    }
  };
  // An earlier mail that only said "we are looking into it" is not a different answer. One that said it is still due stays in.
  const earlier = q.db.prepare(`SELECT o.paper_id FROM messages m JOIN messages o ON o.case_id = m.case_id AND o.id < m.id
    WHERE m.paper_id = ? AND m.direction = 'in' AND o.direction = 'in' AND o.class IN ('stalling','automatic') AND o.paper_id IS NOT NULL`).all(paper_id) as { paper_id: number }[];
  const read = await secondReader({ ...q, ask }, 'company_cleared', [{ ...paper, text: textOf(q.db, paper.id) }], earlier.map((e) => e.paper_id));
  if (failed) throw failed;
  return typeof read !== 'string' && read.author === 'company' && read.doubt === 'no';
}

export async function decide(q: Question): Promise<Decision> {
  const { db, scope, letter, put } = q;
  const claimed = put.answer === 'owed' ? 'owed' : put.answer === 'not_owed' ? put.reason : put.ruled_out;
  const row: Row | null = claimed && Object.hasOwn(MUST_PASS, claimed) ? claimed : null;
  const checks: Checked[] = [];
  const add = (check: CheckName, wrong: string | null) => checks.push({ check, passed: wrong === null, words: wrong ?? PASSED[check] });

  // Look the papers up again. Nothing the agent said about them is believed.
  const look = (id: number | null): Whole | null => {
    const paper = id === null ? undefined : paperInScope(db, scope, id);
    if (!paper || paper.state !== 'done' || !['text', 'converted', 'ocr'].includes(paper.how ?? '') || !q.unchanged(paper)) return null;
    return { ...paper, text: textOf(db, paper.id) };
  };
  const needsTwo = row === 'not_his';
  const proof = look(put.proof_paper_id);
  const proof2 = needsTwo ? look(put.proof2_paper_id) : null;
  const papersFound = !!proof && (!needsTwo || (!!proof2 && proof2.id !== proof.id));
  const words = papersFound ? quoteAt(pagesOf(db, proof.id), put.pointer?.paper_id === proof.id ? put.pointer : null, put.quote, letter.account) : null;
  const words2 = papersFound && proof2 ? quoteAt(pagesOf(db, proof2.id), put.pointer2?.paper_id === proof2.id ? put.pointer2 : null, put.quote2, null) : null;
  const quoted = !!words && (!needsTwo || !!words2);
  if (papersFound && quoted) q.found?.(proof, words, put.pointer!);

  const clues = put.clues.filter((c) => {
    const paper = paperInScope(db, scope, c.paper_id);
    return paper?.state === 'done' && c.pointer.paper_id === paper.id && !!quoteAt(pagesOf(db, paper.id), c.pointer, c.quote, letter.account);
  });

  const [read, against] = row && papersFound ? await Promise.all([secondReader(q, row, proof2 ? [proof, proof2] : [proof]), theirWordSince()]) : [null, null];
  const second = read && typeof read !== 'string' ? read : null;
  const period = readPeriod(letter);
  const cents = centsOf(letter.amount);

  add('letter_read', letterWrong());
  if (row || put.proof_paper_id !== null) {
    add('proof_exists', papersFound ? null : damaged() ?? 'I could not find the paper again.');
    add('quote_real', quoted ? null : 'The words I quoted are not in the paper.');
  }
  if (!row) {
    if (put.answer !== 'cant_tell') add('same_account', 'The paper may be about a different account.');
    return finish();
  }

  add('same_account', accountFits() ? null : 'The paper may be about a different account.');
  add('dates_fit', datesWrong());
  const later = !proof ? null : row === 'cancelled' ? wentOn(proof) : row === 'paid' ? wentBack(proof) : null;
  const wish = row === 'cancelled' && !!words && (!endsIt(words, proof!.text) || (second?.author === 'him' && !isLetter(proof!.text, letter.name, letter.creditor)));
  add('no_doubt', second?.doubt === 'no' && !against && !later && !wish ? null : doubtWords(later));
  if (MUST_PASS[row].includes('right_source')) add('right_source', rightSource() ? null : "I need the company's own word for this.");
  if (MUST_PASS[row].includes('bill_fits')) {
    add('bill_fits', billChanged());
  }
  if (MUST_PASS[row].includes('papers_reach')) {
    const reach = q.papers_reach;
    const bare = row === 'cancelled' && period ? silence(period) : null;
    const stop = reach ? `His papers stop in ${reach.slice(0, 4)}, so I can't see what came later.` : "I have no dated papers of his yet, so I can't see what came later.";
    add('papers_reach', !period ? NO_MONTHS : !reach || period[1] > reach ? stop : bare ? `He ended it long before, and after ${bare} there are months with no paper of his.` : null);
  }
  return finish();

  // Bits saved from a broken file can point her to it. They are never proof.
  function damaged(): string | null {
    const broken = [put.proof_paper_id, needsTwo ? put.proof2_paper_id : null].map((id) => (id === null ? undefined : paperInScope(db, scope, id))).find((p) => p?.how === 'salvaged');
    return broken ? `I found ${broken.name}, but the file is damaged and I could only read parts of it. That is not enough to be sure. Look for the same letter on paper, or another copy.` : null;
  }

  // His paper may be good and the company may still have answered it. What they wrote after it is weighed too, and so is who wrote it.
  async function theirWordSince(): Promise<Doubt | string | null> {
    const since = q.since;
    if (!since || row === 'owed' || since.paper_id === proof!.id || (proof!.doc_date && since.came < proof!.doc_date)) return null;
    const paper = paperInScope(db, scope, since.paper_id);
    if (!paper || paper.state !== 'done' || !q.unchanged(paper)) return "I'm not sure: they have written about this account since, and I could not read it.";
    if (!since.known) return `I'm not sure: a message about this account came from an address we never wrote to (${paper.name}).`;
    const said = await secondReader(q, 'unopposed', [{ ...paper, text: textOf(db, paper.id) }]);
    return typeof said !== 'string' && said.author === 'company' && said.doubt === 'no' ? null : said;
  }

  function letterWrong(): string | null {
    const unsure = 'I could not read the letter for sure.';
    for (const field of [letter.sender, letter.creditor, letter.name]) if (!holds(letter.text, field)) return unsure;
    if (letter.account !== null && !holds(letter.text, letter.account)) return unsure;
    const sums = unique(moneyIn(letter.text));
    const amount = 'I could not read the amount for sure.';
    if (cents === null || !sums.includes(cents)) return sums.length > 1 ? 'There is more than one amount here.' : amount;
    if (second && second.amount !== null && second.amount !== cents) return amount;
    if (sums.length > 1 && ((second && second.amount === null) || !restExplained(letter.text, cents, period))) return 'There is more than one amount here.';
    if (!row) return null;
    const months = 'I could not be sure which months this letter is about.';
    if (!same(period, second?.period ?? null)) return months;
    return period && !letter.text.includes(period[1].slice(0, 4)) ? months : null;
  }

  function accountFits(): boolean {
    if (!proof || !letter.account || squash(letter.account).length < 2) return false;
    if (row === 'paid' && cents !== null) return paidOn(proof.text, cents, letter.account);
    if (row !== 'not_his') return holds(proof.text, letter.account);
    const his = proof2 && letter.name && holdsName(proof2.text, letter.name) && !holds(proof2.text, letter.account)
      && holds(proof2.text, letter.creditor) && accountsIn(proof2.text).some((a) => squash(a) !== squash(letter.account!));
    return second?.author === 'other_person' && holds(proof.text, letter.account) && second.author2 === 'company' && !!his;
  }

  function datesWrong(): string | null {
    const wrong = 'The dates do not line up.';
    if (!period) return NO_MONTHS;
    if (!proof || [letter.text, proof.text, proof2?.text ?? ''].some((t) => datesIn(t).some((d) => d.unsure))) return wrong;
    const [from, to] = period;
    if (row === 'cancelled') {
      const end = second?.end ?? null;
      const last = second?.author === 'him' && proof.doc_date ? notRenewed(proof.text, proof.doc_date) : null;
      if (last && (!end || end === proof.doc_date || end === last || end === addDays(last, 1))) return from > last && to <= addMonths(last, config.cancel_max_gap_months) ? null : wrong;
      if (end && !datesIn(proof.text).some((d) => d.iso === end) && !endsMonth(proof.text, end)) return wrong;
      if (!end && !proof.doc_date) return wrong;
      const earliest = end ?? addDays(proof.doc_date!, config.cancel_no_end_min_days);
      return from >= earliest && to <= addMonths(end ?? proof.doc_date!, config.cancel_max_gap_months) ? null : wrong;
    }
    // A receipt that says which months it is for is no proof of others.
    const said = (words ?? '').replace(/\s+/g, ' ');
    const paidFor = row === 'paid' && words ? periodIn(said.slice(Math.max(0, said.search(/\bfor (?=(?:the )?(?:months? of |year |quarter )?(?:[A-Z][a-z]{2,8}\.? (?:19|20)\d\d|\d))/)))) : null;
    if (paidFor && (paidFor[1] < from || paidFor[0] > to)) return wrong;
    if (row === 'paid' || row === 'company_cleared') return proof.doc_date && proof.doc_date > from ? null : wrong;
    // Whose account it was years ago does not say whose it is now.
    if (row === 'not_his') return !proof.doc_date || (from <= addMonths(proof.doc_date, config.not_his_max_gap_months) && to >= addMonths(proof.doc_date, -config.not_his_max_gap_months)) ? null : wrong;
    return null;
  }

  // A paper about this account or company, from the ending onwards or with no date, that speaks of it going on. No reader has a say in this.
  function wentOn(ended: Whole): Whole | null {
    return allPapers(db, scope).find((p) => p.id !== ended.id && (!p.doc_date || !ended.doc_date || p.doc_date >= ended.doc_date)
      && (holds(p.text, letter.account) || holds(p.text, letter.creditor)) && (WENT_ON.test(p.text) || WENT_ON.test(p.text.replace(/\s+/g, ' ')))) ?? null;
  }

  // The same for money: a paper from the receipt onwards, or with no date, that speaks of a payment to them coming back.
  function wentBack(receipt: Whole): Whole | null {
    const { always } = papersThatMatter(allPapers(db, scope), { creditor: letter.creditor, account: letter.account, cents });
    return always.find((p) => p.id !== receipt.id && (!p.doc_date || !receipt.doc_date || p.doc_date >= receipt.doc_date) && WENT_BACK.test(p.text.replace(/\s+/g, ' ').replace(/\bnos?\./gi, 'no').replace(/(\d)\.(?=\d)/g, '$1,'))) ?? null;
  }

  // Long after he left, his papers have to go on through the months charged without a long silence in which he may have come back.
  function silence([, to]: Period): string | null {
    const ended = second?.end ?? proof?.doc_date;
    if (!ended || to <= addMonths(ended, config.cancel_quiet_after_months)) return null;
    const days = [ended, ...datedPapers(db, scope, letter, q.papers_reach ?? to).map((p) => p.doc_date!).filter((d) => d > ended)];
    const at = days.findIndex((d, i) => i > 0 && days[i - 1] <= to && d > addMonths(days[i - 1], config.cancel_quiet_max_months));
    return at < 0 ? null : inWords(days[at - 1]).replace(/^\d+ /, '');
  }

  function doubtWords(later: Whole | null): string {
    if (typeof read === 'string') return read;
    if (!second) return "I'm not sure: I could not take a second look at this.";
    if (typeof against === 'string' && second.doubt === 'no') return against;
    if (later && second.doubt === 'no' && !against) return `I'm not sure: a later paper may say ${row === 'paid' ? 'the money went back' : 'it went on after that'} (${later.name}).`;
    if (wish && second.doubt === 'no' && !against) return "I'm not sure: I can't see plain words in that paper that it was ended.";
    const from = second.doubt === 'no' && against && typeof against !== 'string' ? against : second;
    const why = from.why.replace(/[.\s]+$/, '') || 'something here does not settle it';
    return `I'm not sure: ${why}${from.paper && !why.includes(from.paper) ? ` (${from.paper})` : ''}.`;
  }

  function rightSource(): boolean {
    if (!proof || !second) return false;
    const mailed = fromCompany(q, proof);
    // The quoted words must say it by themselves, whatever either model made of them.
    if (row === 'paid') {
      return ['company', 'bank'].includes(second.author) && cents !== null && !!words && saysPaid(words, cents)
        && (mailed || (proof.role === 'paper' && !TYPED_BY_HIM.test(proof.name)));
    }
    if (row === 'company_cleared') {
      return second.author === 'company' && !!words && saysNothingOwed(words)
        && (mailed || (proof.role === 'paper' && proof.how === 'ocr' && holds(words, letter.account)));
    }
    const sender = squash(letter.sender ?? '');
    return proof.role === 'paper' && second.author === 'company' && sender !== '' && sender === squash(letter.creditor ?? '') && proof.text.split('\n').some((line) => squash(line) === sender);
  }

  // The last bill he kept, or the very bill that is being asked for again.
  function billChanged(): string | null {
    const off = (what: string) => `This does not match his last bill: ${what}.`;
    if (!proof || !period || cents === null) return off('I could not compare them');
    const kept = proof.doc_date;
    if (!kept || kept < addMonths(q.came_in, -config.owed_bill_max_age_months) || kept > addMonths(q.came_in, config.owed_bill_max_age_months)) return off(`that bill is ${kept ? `from ${kept.slice(0, 4)}, too far from now` : 'not dated'}`);
    const last = periodIn(proof.text);
    const sum = last && askedOn(proof.text, last);
    if (!last || !sum) return off('I could not read his last bill for sure');
    const again = same(period, last);
    if (again && cents !== sum) return off(`for the same months it said ${asMoney(sum)} and this says ${asMoney(cents)}`);
    if (!again && (period[0] <= last[1] || period[0] > addMonths(last[1], config.owed_lookback_months))) return off('the months do not follow on');
    if (Math.abs(cents - sum) > sum * config.owed_amount_tolerance) return off(`the amount was ${asMoney(sum)} and is now ${asMoney(cents)}`);
    const paid = again && markedPaid(proof.text) ? proof : shownPaid();
    if (paid) return `This may be paid already: see ${paid.name}.`;
    // Where he lives is printed on some bills and not on others. It is not a place to pay.
    const [before, now] = [payDetails(proof.text), payDetails(letter.text)];
    const his = (value: string) => holds(proof.text, `${letter.name}${value}`);
    for (const [key, value] of now) if (!key.startsWith('pay to:') && !his(value) && !before.has(key)) return off(`the ${key.split(':')[0]} is new, ${value}`);
    const payee = strangePayee(letter.text, letter.creditor ?? '', [...before.values(), letter.name ?? '', letter.account ?? '']);
    return payee && off(`the place to pay is new, ${payee}`);
  }

  // Any paper about this account, his own notes too, that has this sum on it and says it was paid.
  function shownPaid(): Whole | null {
    return allPapers(db, scope).find((p) => {
      if (p.id === proof!.id || (p.role !== 'paper' && p.role !== 'company_message') || (p.doc_date && p.doc_date < period![0])) return false;
      if (!holds(p.text, letter.account) && !holds(p.text, letter.creditor)) return false;
      if (!moneyIn(p.text).includes(cents!) || !markedPaid(p.text)) return false;
      const spans = clausesOf(p.text).filter((words) => moneyIn(words).includes(cents!)).map((words) => periodIn(words) ?? periodIn(p.text));
      return spans.some((span) => !span || (span[0] <= period![1] && span[1] >= period![0]));
    }) ?? null;
  }

  function finish(): Decision {
    const failed = (name: CheckName) => checks.find((c) => c.check === name && !c.passed);
    const first = failed('proof_exists') ?? failed('papers_reach') ?? failed('no_doubt') ?? checks.find((c) => !c.passed) ?? null;
    const stands = !first && put.answer !== 'cant_tell';
    const answer = stands ? put.answer : 'cant_tell';
    const reason = stands && answer === 'not_owed' ? put.reason : null;
    const his_paper = row !== null && row !== 'owed' && !wish && checks.slice(0, 4).every((c) => c.passed);
    // The second reader may doubt the claim because of the very paper put forward. Then it is not called a cancellation.
    const he_ended_it = his_paper && row === 'cancelled' && !!second && (second.doubt === 'no' || (second.paper_id !== null && second.paper_id !== proof!.id));
    return { answer, reason, words: lineFor(answer, first, he_ended_it), failed_check: first?.check ?? null, checks, doubt: weighed(), clues, his_paper, he_ended_it };
  }

  // One record of the second look, with the paper that caused the doubt.
  function weighed(): Doubt | null {
    if (!second || !against || second.doubt === 'yes') return second;
    if (typeof against === 'string') return { ...second, doubt: 'yes', paper_id: q.since!.paper_id, why: against.replace("I'm not sure: ", '') };
    return { ...second, doubt: 'yes', paper: against.paper, paper_id: against.paper_id ?? q.since!.paper_id, why: against.why, cost: second.cost + against.cost };
  }

  function lineFor(answer: Answer, first: Checked | null, he_ended_it: boolean): string {
    const year = proof?.doc_date?.slice(0, 4);
    if (answer === 'owed') {
      const last = periodIn(proof!.text);
      if (same(period, last)) return `This is the bill you already kept: his account, the same months and the same ${asMoney(cents!)}. I found nothing showing it was paid.`;
      return `This one looks right. It is his account, and the last bill you kept was ${asMoney(askedOn(proof!.text, last)!)}. I found nothing showing this one was paid.`;
    }
    if (answer === 'not_owed') {
      if (put.reason === 'cancelled') return `He cancelled this${year ? ` in ${year}` : ''}, before the months they are charging for. Here is ${second!.author === 'him' ? 'his letter' : 'the letter that says so'}.`;
      if (put.reason === 'paid') return `This was paid. Here is the ${second!.author === 'bank' ? "bank's" : "company's"} own paper that says so.`;
      if (put.reason === 'not_his') return 'This account is not his. Here is the paper that says whose it is, and one with his own number.';
      return 'They have already said nothing is owed for this. Here are their own words.';
    }
    if (first?.check === 'papers_reach' && he_ended_it && period && year && q.papers_reach) {
      const company = nameWords(letter.creditor ?? '')[0]?.replace(/^./, (c) => c.toUpperCase());
      return `He cancelled in ${year}. But his papers stop in ${q.papers_reach.slice(0, 4)}, so I can't see if he joined again. Check: any ${company} card in his wallet, or a payment on a recent bank statement.`;
    }
    return first?.words ?? 'His papers do not settle this.';
  }
}
