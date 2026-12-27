import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import type { Ask, Message, Tool } from '../connectors/model.ts';
import { fill, fromFile, HELPER, REDRAFT } from './prompts.ts';
import { openPaper, paperInScope, searchPapers, type Ask as Search, type Pointer, type Scope } from './search.ts';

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
      clues: { type: 'array', maxItems: 3, items: object(['paper_id', 'pointer', 'quote'], { paper_id: whole, pointer, quote: { type: 'string' } }) },
      what_to_check: { type: 'string' },
    }),
  },
  { name: 'draft_reply', description: 'Record the words of the reply, once, after propose.', input: object(['case_id', 'body'], { case_id: whole, body: { type: 'string', minLength: 1, maxLength: 1200 } }) },
];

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

// Fields that mean nothing for this answer are emptied, so nothing later can lean on them.
function tidy(p: Proposal): Proposal {
  const reason = p.answer === 'not_owed' ? p.reason : null;
  const ruled_out = p.answer === 'cant_tell' ? p.ruled_out : null;
  const second = (reason ?? ruled_out) === 'not_his' ? {} : { proof2_paper_id: null, pointer2: null, quote2: null };
  return { ...p, reason, ruled_out, ...second };
}

export type Desk = {
  db: DatabaseSync; scope: Scope; case_id: number; ask: Ask;
  letter: string; picture?: Buffer; today: string; papers_reach: string;
  steps_max?: number; signal?: AbortSignal;
  pastCases: (company: string) => PastCase[];
  proposed: (p: Proposal) => void;
  drafted: (body: string) => string | null; // what is wrong with the words, if anything
  tell: (event: string, fields: Record<string, unknown>) => void;
};

export type Found = { proposal: Proposal; steps: number };

export async function lookThrough(desk: Desk): Promise<Found> {
  const { db, scope, case_id, tell } = desk;
  const steps_max = desk.steps_max ?? config.steps_per_letter;
  let proposal: Proposal | null = null;
  let drafted = false;
  let steps = 0;
  const faults = { propose: 0, draft: 0, silent: 0 };

  function use(name: string, args: any): string {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return 'not accepted: there is no such tool';
    const bad = wrongField(args, tool.input) ?? (name === 'propose' ? wrongProposal(args) : null);
    if (bad) {
      if (name === 'propose' && ++faults.propose > config.retries_on_failure) throw new Stuck('the proposal was not in the right form');
      return `not accepted: ${bad}`;
    }
    if (name === 'search_papers') {
      const hits = searchPapers(db, scope, args as Search);
      tell('search', { words: args.words, hits: hits.length });
      return JSON.stringify({ hits });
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
  const messages: Message[] = [{ role: 'user', text: `The letter:\n${fromFile(desk.letter)}`, picture: desk.picture }];
  for (;;) {
    desk.signal?.throwIfAborted();
    const said = await desk.ask({ job: 'propose', system, messages, tools: TOOLS, max_tokens: config.model_tokens_per_step, signal: desk.signal });
    messages.push({ role: 'model', text: said.text, calls: said.calls });
    if (!said.calls.length) {
      if (proposal) return { proposal, steps };
      if (++faults.silent > config.retries_on_failure) throw new Stuck('no answer was proposed');
      messages.push({ role: 'user', text: 'Use a tool. When you are done looking, record your answer with propose.' });
    }
    for (const call of said.calls) {
      if (++steps > steps_max) {
        if (proposal) return { proposal, steps: steps_max };
        throw new Stuck('too many steps');
      }
      messages.push({ role: 'tool', id: call.id, text: fromFile(use(call.name, call.args)) });
    }
    if (proposal && (drafted || (proposal as Proposal).answer === 'owed')) return { proposal, steps };
  }
}
