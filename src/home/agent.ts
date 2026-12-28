import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import type { Ask, Message, Tool } from '../connectors/model.ts';
import { fill, fromFile, HELPER, HER_NOTE, NEAREST, REDRAFT } from './prompts.ts';
import { datesIn, findQuote, saysNothingOwed } from './facts.ts';
import { openPaper, pagesOf, paperInScope, searchPapers, textOf, type Ask as Search, type Hit, type Pointer, type Scope } from './search.ts';
import { clausesOf } from './sums.ts';

// Looks through the papers and proposes. It can search, read and suggest; it has no way to decide, approve or send.

export type Reason = 'cancelled' | 'paid' | 'not_his' | 'company_cleared';
export type Clue = { paper_id: number; pointer: Pointer; quote: string };
export type Proposal = {
  answer: 'not_owed' | 'owed' | 'cant_tell'; reason: Reason | null;
  proof_paper_id: number | null; pointer: Pointer | null; quote: string | null;
  proof2_paper_id: number | null; pointer2: Pointer | null; quote2: string | null;
  ruled_out: Reason | 'owed' | null; clues: Clue[]; what_to_check: string;
};
export type PastCase = { case_id: number; company: string | null; state: string; answer: string | null; opened: number; closed: number | null };

// The run could not be finished. It is never an answer.
export class Stuck extends Error {}

type Schema = Record<string, any>;
const REASONS = ['cancelled', 'paid', 'not_his', 'company_cleared'];
const object = (required: string[], properties: Record<string, Schema>): Schema => ({ type: 'object', additionalProperties: false, required, properties });
const whole = { type: 'integer' };
const words = { type: 'string', minLength: 1 };
const orNull = (s: Schema): Schema => ({ anyOf: [s, { type: 'null' }] });
const pointer = object(['paper_id'], {
  paper_id: whole, page: whole, char_start: whole, char_end: whole,
  box: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
  ms_start: whole, ms_end: whole,
});

const CLUE = object(['paper_id', 'pointer', 'quote'], { paper_id: whole, pointer, quote: { type: 'string' } });

export const TOOLS: Tool[] = [
  { name: 'search_papers', description: 'Find papers by the words in them.', input: object(['words'], { words, year_from: whole, year_to: whole, kind: { enum: ['text', 'converted', 'ocr', 'speech', 'salvaged'] } }) },
  { name: 'open_paper', description: 'Read one paper, or one page or stretch of sound from it.', input: object(['paper_id'], { paper_id: whole, page: whole, ms_start: whole, ms_end: whole }) },
  { name: 'list_cases', description: 'Show past letters from the same company.', input: object(['company'], { company: words }) },
  {
    name: 'propose', description: 'Record your answer, once.',
    input: object(['answer', 'reason', 'proof_paper_id', 'pointer', 'quote', 'proof2_paper_id', 'pointer2', 'quote2', 'ruled_out', 'clues', 'what_to_check'], {
      answer: { enum: ['not_owed', 'owed', 'cant_tell'] },
      reason: { enum: [...REASONS, null] },
      proof_paper_id: { type: ['integer', 'null'] }, pointer: orNull(pointer), quote: { type: ['string', 'null'] },
      proof2_paper_id: { type: ['integer', 'null'] }, pointer2: orNull(pointer), quote2: { type: ['string', 'null'] },
      ruled_out: { enum: [...REASONS, 'owed', null] },
      clues: { type: 'array', maxItems: 3, items: CLUE },
      what_to_check: { type: 'string' },
    }),
  },
  { name: 'draft_reply', description: 'Record the words of the reply, once, after propose.', input: object(['case_id', 'body'], { case_id: whole, body: { type: 'string', minLength: 1, maxLength: 1200 } }) },
];

const PROPOSE = TOOLS.find((t) => t.name === 'propose')!.input;

const isType = (v: unknown, type: string) =>
  type === 'null' ? v === null : type === 'array' ? Array.isArray(v) : type === 'integer' ? Number.isSafeInteger(v)
    : type === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v) : typeof v === type;

// Names the first field that is not as asked, or gives null when all is well.
export function wrongField(v: any, s: Schema, name = 'arguments'): string | null {
  if (s.anyOf) return s.anyOf.some((one: Schema) => !wrongField(v, one)) ? null : name;
  if (s.enum) return s.enum.includes(v) ? null : name;
  if (![s.type].flat().some((t) => isType(v, t))) return name;
  if (typeof v === 'string' && (v.trim().length < (s.minLength ?? 0) || v.length > (s.maxLength ?? Infinity))) return name;
  if (Array.isArray(v)) {
    if (v.length < (s.minItems ?? 0) || v.length > (s.maxItems ?? Infinity)) return name;
    return v.some((one) => wrongField(one, s.items)) ? name : null;
  }
  if (!isType(v, 'object')) return null;
  for (const key of s.required) if (!Object.hasOwn(v, key)) return key;
  for (const key of Object.keys(v)) {
    if (!Object.hasOwn(s.properties, key)) return key;
    const bad = wrongField(v[key], s.properties[key], key);
    if (bad) return bad;
  }
  return null;
}

const wholePointer = (p: Pointer | null, paper: number | null) =>
  !!p && p.paper_id === paper && ((p.page !== undefined && p.char_start !== undefined && p.char_end !== undefined) || (p.ms_start !== undefined && p.ms_end !== undefined));

function wrongProposal(p: Proposal): string | null {
  const reason = p.answer === 'not_owed' ? p.reason : p.ruled_out;
  if (p.answer === 'not_owed' && !p.reason) return 'reason';
  if (p.answer !== 'cant_tell' || reason || p.proof_paper_id !== null) {
    if (p.proof_paper_id === null) return 'proof_paper_id';
    if (!wholePointer(p.pointer, p.proof_paper_id)) return 'pointer';
    if (!p.quote?.trim()) return 'quote';
  }
  if (reason === 'not_his') {
    if (p.proof2_paper_id === null) return 'proof2_paper_id';
    if (!wholePointer(p.pointer2, p.proof2_paper_id)) return 'pointer2';
    if (!p.quote2?.trim()) return 'quote2';
  }
  return p.clues.some((c) => !wholePointer(c.pointer, c.paper_id)) ? 'clues' : null;
}

const said = (v: unknown) => (v === undefined || v === '' || (typeof v === 'string' && /^(null|none)$/i.test(v.trim())) ? null : v);
const bare = (quote: unknown) => (typeof quote === 'string' ? quote.trim().replace(/^["“”']+|["“”']+$/g, '').trim() || null : quote ?? null);

// Where the quoted words are. When a model gave no place, or a wrong one, code looks for the words itself: they must stand in that paper once.
function placed(db: DatabaseSync, scope: Scope, paper_id: unknown, at: any, quote: unknown): unknown {
  if (!Number.isSafeInteger(paper_id)) return at;
  if (typeof quote !== 'string' || at?.ms_start !== undefined || !paperInScope(db, scope, paper_id as number)) return at;
  const pages = pagesOf(db, paper_id as number);
  if (wholePointer(at, paper_id as number) && findQuote(pages.get(at.page) ?? '', quote, at.char_start, at.char_end)) return at;
  const found: Pointer[] = [];
  for (const [page, text] of pages) {
    for (let from = 0, m; (m = findQuote(text, quote, from)); from = m.end) found.push({ paper_id: paper_id as number, page, char_start: m.start, char_end: m.end });
  }
  return found.length === 1 ? found[0] : at;
}

// Puts a proposal in order before it is judged: boxes left out are empty, stray quote marks go, and places are looked up. It never changes what was claimed.
function inOrder(db: DatabaseSync, scope: Scope, args: any): any {
  if (!isType(args, 'object')) return args;
  const p: any = { ...args };
  for (const key of ['reason', 'proof_paper_id', 'pointer', 'quote', 'proof2_paper_id', 'pointer2', 'quote2', 'ruled_out']) p[key] = said(p[key]);
  p.what_to_check ??= '';
  p.quote = bare(p.quote);
  p.quote2 = bare(p.quote2);
  if (p.answer === 'not_owed') p.ruled_out = null;
  if (p.answer === 'cant_tell' && p.reason !== null) [p.ruled_out, p.reason] = [p.ruled_out ?? p.reason, null];
  if ((p.reason ?? p.ruled_out) !== 'not_his') p.proof2_paper_id = p.pointer2 = p.quote2 = null;
  p.pointer = placed(db, scope, p.proof_paper_id, p.pointer, p.quote);
  p.pointer2 = placed(db, scope, p.proof2_paper_id, p.pointer2, p.quote2);
  // A clue is only a hint for her. One that is not in order is left out.
  p.clues = (Array.isArray(p.clues) ? p.clues : [])
    .map((c: any) => (isType(c, 'object') ? { ...c, quote: bare(c.quote), pointer: placed(db, scope, c.paper_id, c.pointer, bare(c.quote)) } : c))
    .filter((c: any) => !wrongField(c, CLUE) && wholePointer(c.pointer, c.paper_id)).slice(0, 3);
  return p;
}

// "I can't tell" needs no proof. When the paper it leans on cannot be placed, the answer stands without it.
function unsure(args: any): Proposal | null {
  if (!isType(args, 'object') || args.answer !== 'cant_tell') return null;
  const plain = { ...args, reason: null, ruled_out: null, proof_paper_id: null, pointer: null, quote: null, proof2_paper_id: null, pointer2: null, quote2: null };
  return wrongField(plain, PROPOSE) || wrongProposal(plain) ? null : plain;
}

const HINTS: Record<string, string> = {
  pointer: 'the words in quote must be copied exactly from that paper', pointer2: 'the words in quote2 must be copied exactly from that second paper',
  proof_paper_id: 'name the paper', quote: 'copy the words from the paper', proof2_paper_id: 'not_his needs two papers', quote2: 'copy the words from the second paper',
};

// It ended after the months charged, so "cancelled" cannot settle them. But the same paper says nothing is owed, and that may.
function clearedInstead(db: DatabaseSync, scope: Scope, p: Proposal, from: string | null | undefined): boolean {
  if (p.answer !== 'not_owed' || p.reason !== 'cancelled' || !from || !paperInScope(db, scope, p.proof_paper_id!)) return false;
  const ends = datesIn(p.quote ?? '').map((d) => d.iso);
  return ends.length > 0 && ends.every((d) => d > from) && clausesOf(textOf(db, p.proof_paper_id!)).some(saysNothingOwed);
}

// Fields that mean nothing for this answer are emptied, so nothing later can lean on them.
function tidy(p: Proposal): Proposal {
  const reason = p.answer === 'not_owed' ? p.reason : null;
  const ruled_out = p.answer === 'cant_tell' ? p.ruled_out : null;
  const second = (reason ?? ruled_out) === 'not_his' ? {} : { proof2_paper_id: null, pointer2: null, quote2: null };
  return { ...p, reason, ruled_out, ...second };
}

// Only these replies are written by the model. The others are fixed words around checked facts, so nobody waits for a draft.
const needsWords = (p: Proposal) => p.answer === 'not_owed' && p.reason !== 'cancelled';

export type Desk = {
  db: DatabaseSync; scope: Scope; case_id: number; ask: Ask;
  letter: string; picture?: Buffer; today: string; papers_reach: string;
  charged_from?: string | null; // the first day the letter charges for
  bill_since?: string; // an earlier bill older than this is too old to compare with
  steps_max?: number; signal?: AbortSignal;
  near?: Hit[]; // what code found for the letter before anyone asked, best first
  note?: string | null; // what the family wrote about this case, a clue and never proof
  find?: (words: string) => Promise<Hit[]>; // a wider search than his words alone
  pastCases: (company: string) => PastCase[];
  proposed: (p: Proposal) => void;
  drafted: (body: string) => string | null; // what is wrong with the words, if anything
  tell: (event: string, fields: Record<string, unknown>) => void;
};

// The best papers are laid out with the letter, whole when they are short, so the first look costs no step.
function laidOut({ db, scope, near = [], tell }: Desk): string {
  if (!near.length) return '';
  let room = config.papers_to_start_chars;
  const papers = near.map((hit, i) => {
    const parts = i < config.papers_to_start ? openPaper(db, scope, hit.paper_id) : null;
    const size = parts?.reduce((n, p) => n + p.text.length, 0) ?? Infinity;
    if (!parts || size > room) return hit;
    room -= size;
    const { how } = paperInScope(db, scope, hit.paper_id)!;
    tell('paper_opened', { paper_id: hit.paper_id, name: hit.name, doc_date: hit.doc_date, how });
    return { paper_id: hit.paper_id, name: hit.name, doc_date: hit.doc_date, parts };
  });
  return `\n\n${NEAREST}\n${fromFile(JSON.stringify({ papers }))}`;
}

export type Found = { proposal: Proposal; steps: number };

export async function lookThrough(desk: Desk): Promise<Found> {
  const { db, scope, case_id, tell } = desk;
  const steps_max = desk.steps_max ?? config.steps_per_letter;
  let proposal: Proposal | null = null;
  let drafted = false;
  let steps = 0;
  const faults = { propose: 0, draft: 0, silent: 0 };
  let askedForNewer = false;
  let askedForReason = false;

  function use(name: string, given: any): string | Promise<string> {
    const tool = TOOLS.find((t) => t.name === name);
    let args = name === 'propose' ? inOrder(db, scope, given) : given;
    if (!tool) return 'not accepted: there is no such tool';
    let bad = wrongField(args, tool.input) ?? (name === 'propose' ? wrongProposal(args) : null);
    if (bad && name === 'propose' && ++faults.propose >= config.tries_to_propose) {
      const plain = unsure(args);
      if (!plain) throw new Stuck(`the proposal was not in the right form: ${bad}`);
      [args, bad] = [plain, null];
    }
    if (bad) {
      return `not accepted: ${bad}${name === 'propose' && HINTS[bad] ? ` (${HINTS[bad]})` : ''}`;
    }
    if (name === 'search_papers') {
      const { words, ...only } = args as Search;
      const show = (hits: Hit[]) => {
        tell('search', { words, hits: hits.length });
        return JSON.stringify({ hits });
      };
      return desk.find && !Object.keys(only).length ? desk.find(words).then(show) : show(searchPapers(db, scope, args));
    }
    if (name === 'open_paper') {
      const paper = paperInScope(db, scope, args.paper_id);
      if (!paper) return 'not accepted: paper_id';
      const parts = openPaper(db, scope, args.paper_id, args);
      if (!parts) return 'cannot be opened';
      tell('paper_opened', { paper_id: paper.id, name: paper.name, doc_date: paper.doc_date, how: paper.how });
      return JSON.stringify({ parts });
    }
    if (name === 'list_cases') return JSON.stringify({ cases: desk.pastCases(args.company) });
    if (name === 'propose') {
      const since = desk.bill_since;
      if (!proposal && !askedForNewer && args.answer === 'owed' && since && (paperInScope(db, scope, args.proof_paper_id)?.doc_date ?? since) < since) {
        askedForNewer = true;
        return `not accepted yet: that bill is too old to compare. Search the account number with year_from ${since.slice(0, 4)} for his newest bill, then propose again`;
      }
      if (!proposal && !askedForReason && clearedInstead(db, scope, args, desk.charged_from)) {
        askedForReason = true;
        return 'not accepted yet: it ended after the months this letter charges for, so cancelled does not cover them. The same paper says nothing is owed. If the company wrote that, with no condition, the reason is company_cleared: propose again and quote those words with the account number. If not, answer cant_tell';
      }
      if (!proposal) desk.proposed((proposal = tidy(args)));
      return 'received';
    }
    if (args.case_id !== case_id) return 'not accepted: case_id';
    if (!proposal) return 'not accepted: propose first';
    if (proposal.answer === 'owed') return 'not accepted: no reply is written for owed';
    if (drafted) return 'received';
    const problem = desk.drafted(args.body);
    if (!problem) {
      drafted = true;
      return 'received';
    }
    if (++faults.draft > config.retries_on_failure) throw new Stuck('the reply broke a rule twice');
    return fill(REDRAFT, { problem });
  }

  const system = fill(HELPER, { today: desk.today, papers_reach: desk.papers_reach, case_id, max_steps: steps_max });
  const messages: Message[] = [{ role: 'user', text: `The letter:\n${fromFile(desk.letter)}${laidOut(desk)}${desk.note ? `\n\n${HER_NOTE}\n${fromFile(desk.note)}` : ''}`, picture: desk.picture }];
  for (;;) {
    desk.signal?.throwIfAborted();
    const said = await desk.ask({ job: 'propose', system, messages, tools: TOOLS, max_tokens: config.model_tokens_per_step, signal: desk.signal });
    messages.push({ role: 'model', text: said.text, calls: said.calls });
    if (!said.calls.length) {
      if (proposal) return { proposal, steps };
      if (++faults.silent > config.retries_on_failure) throw new Stuck('no answer was proposed');
      messages.push({ role: 'user', text: 'Use a tool. When you are done looking, record your answer with propose.' });
    }
    const answers: { id: string; text: string | Promise<string> }[] = [];
    for (const call of said.calls) {
      if (++steps > steps_max) {
        if (proposal) return { proposal, steps: steps_max };
        throw new Stuck('too many steps');
      }
      answers.push({ id: call.id, text: use(call.name, call.args) });
    }
    for (const { id, text } of answers) messages.push({ role: 'tool', id, text: fromFile(await text) });
    if (proposal && (drafted || !needsWords(proposal))) return { proposal, steps };
  }
}
