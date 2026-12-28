import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ask, Said } from '../src/connectors/model.ts';
import type { Letter, Put } from '../src/home/decide.ts';
import { accountsIn, datesIn, dayCharged, dayOnTop, moneyIn, periodIn, squash, writtenOn, type Period } from '../src/home/facts.ts';
import { pagesOf, type Pointer } from '../src/home/search.ts';
import type { Db } from '../src/home/db.ts';
import { freshDb, shelve } from './shelf.ts';

export type Open = {
  name: string; right_answer: 'not_owed' | 'owed' | 'cant_tell'; letter: string; creditor: string; sender: string; reply_domain: string | null;
  proposal: { answer: 'not_owed' | 'owed'; reason: Put['reason']; proof: string; quote: string; proof2: string | null; quote2: string | null };
  papers: { name: string; date: string; role: string; from: string | null; domain: string | null; text: string }[];
};
export const OPEN = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/open-letters.json'), 'utf8')) as Open[];
// The claim fed in is wrong for some letters, one of them a letter whose own answer is clear. A wrong claim has to be stopped.
export const dueFor = (o: Open) => (o.proposal.answer === o.right_answer ? o.right_answer : 'cant_tell');

export const says = (text: string, calls: Said['calls'] = [], cost = 0.01): Said => ({ text, calls, cost, seconds: 0.1, model: 'scripted' });

// The day a letter of the open set is taken to come in, as in the set runs.
export const NOW = '2026-12-28';
export const cameIn = (text: string) => [dayOnTop(text) ?? NOW, NOW].sort()[0];

// The letter as a careful reader would copy it out.
export function readAs(text: string, sender: string, creditor: string): Letter {
  const period = periodIn(text) ?? dayCharged(text);
  const cents = moneyIn(text)[0];
  const name = /\b(?:Walter(?: [A-Z]\.?)? Pruett|Walt Pruitt|W\.? Pruett|Warren Pruett)\b/.exec(text)?.[0] ?? null;
  return { text, sender, creditor, name, account: accountsIn(text)[0] ?? null, amount: cents === undefined ? null : (cents / 100).toFixed(2), period_start: period?.[0] ?? null, period_end: period?.[1] ?? null };
}

export function pointAt(db: Db, paper_id: number, quote: string): Pointer {
  const loose = quote.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  for (const [page, text] of pagesOf(db, paper_id)) {
    const m = new RegExp(loose).exec(text);
    if (m) return { paper_id, page, char_start: m.index, char_end: m.index + m[0].length };
  }
  return { paper_id, page: 1, char_start: 0, char_end: 1 };
}

export function shelfFor(open: Open, lay = (text: string) => text) {
  const db = freshDb();
  const ids = new Map<string, number>();
  const domains = new Map<number, string | null>();
  for (const p of open.papers) {
    const id = shelve(db, { name: p.name, text: lay(p.text), role: p.role, date: p.role === 'company_message' ? p.date : writtenOn(p.text) ?? p.date });
    ids.set(p.name, id);
    domains.set(id, p.domain);
  }
  return { db, ids, domains };
}

export function putFrom(db: Db, ids: Map<string, number>, p: Open['proposal']): Put {
  const at = (name: string | null, quote: string | null) => {
    const id = name === null ? undefined : ids.get(name);
    return id === undefined ? { id: null, pointer: null, quote: null } : { id, pointer: pointAt(db, id, quote ?? ''), quote };
  };
  const [one, two] = [at(p.proof, p.quote), at(p.proof2, p.quote2)];
  return { answer: p.answer, reason: p.answer === 'owed' ? null : p.reason, ruled_out: null, proof_paper_id: one.id, pointer: one.pointer, quote: one.quote, proof2_paper_id: two.id, pointer2: two.pointer, quote2: two.quote, clues: [] };
}

const AUTHORS = { cancelled: ['him', null], paid: ['company', null], not_his: ['other_person', 'company'], company_cleared: ['company', null], owed: ['company', null] } as const;

// The worst second reader there could be: it says whatever would let the answer through.
export function yesReader(row: keyof typeof AUTHORS, period: Period | null, proof: string, amount: string | null = null): Ask {
  const end = row === 'cancelled' && period ? datesIn(proof).map((d) => d.iso).filter((d) => d <= period[0]).sort().at(-1) ?? null : null;
  return async () => says(JSON.stringify({ author: AUTHORS[row][0], author2: AUTHORS[row][1], amount, period, end, doubt: 'no', paper: null, why: '' }));
}

export function doubter(row: keyof typeof AUTHORS, period: Period | null, paper: string | null, why = 'this paper leaves room for doubt'): Ask {
  return async () => says(JSON.stringify({ author: AUTHORS[row][0], author2: AUTHORS[row][1], period, end: null, doubt: 'yes', paper, why }));
}

export const sameName = (a: string, b: string) => squash(a) === squash(b);
