import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { holds, inWords, periodInWords, squash, asMoney, type Period } from './facts.ts';

export const SIGN_OFF = 'Carol, helping her father Walter with his post.';

const NEVER = ['scam', 'fraud', 'illegal', 'lawyer', 'attorney', 'court', 'sue', 'harass', 'power of attorney', 'on behalf of', 'his debt', 'we will pay', 'settle', 'payment plan', 'you received', 'memory', 'forgot', 'confused', 'dementia', 'ill'];
const WORDS_MAX = { first: 120, chase: 80 };
const SENTENCES_MAX = 6;

// What is wrong with the words of a reply, or null. A company's own name is let through.
export function replyProblem(body: string, kind: 'first' | 'chase', company: string | null): string | null {
  const names = company ? body.replace(new RegExp(company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '#') : body;
  const word = NEVER.find((w) => new RegExp(`(?<![A-Za-z])${w.replace(/ /g, '\\s+')}(?![A-Za-z])`, 'i').test(names));
  if (word) return `it says "${word}"`;
  if (body.trim().split(/\s+/).length > WORDS_MAX[kind]) return `it is longer than ${WORDS_MAX[kind]} words`;
  if ((body.replace(/\b(?:Mr|Mrs|Ms|Dr|Co|Inc|Ltd|No|St|Rd)\./g, '').match(/[.!?](?=\s|$)/g) ?? []).length > SENTENCES_MAX) return `it is longer than ${SENTENCES_MAX} sentences`;
  return null;
}

export type Facts = {
  letter_date: string | null; cents: number | null; account: string | null; period: Period | null;
  name: string; creditor: string | null;
};
export type Proof = { date: string | null; end: string | null; text: string; by_him: boolean };

function theirLetter({ letter_date, cents, account, period }: Facts): string {
  const about = [cents === null ? '' : asMoney(cents), account ? `on account ${account}` : '', period ? `for ${periodInWords(period)}` : ''].filter(Boolean).join(' ');
  return `You wrote${letter_date ? ` on ${inWords(letter_date)}` : ''}${about ? ` about ${about.replace(/^on account/, 'account')}` : ' to us'}.`;
}

// The replies that need no model. Every word is ours and every fact in them has been checked.
export function cancelledReply(facts: Facts, proof: Proof): string {
  const thing = ['membership', 'subscription', 'policy'].find((t) => holds(proof.text, t)) ?? 'account';
  const when = proof.date ? ` on ${inWords(proof.date)}` : '';
  const end = proof.end ? `, to end on ${inWords(proof.end)}` : '';
  const said = proof.by_him ? `${facts.name} cancelled this ${thing} in writing${when}${end}.` : `${facts.creditor} said in writing${when} that this ${thing} was cancelled${end}.`;
  return `${theirLetter(facts)} ${said} A copy is attached. Please confirm in writing that nothing is owed. ${SIGN_OFF}`;
}

export function detailsReply(facts: Facts, proof: Proof | null, he_ended_it: boolean): string {
  const first = facts.name.split(/\s+/)[0];
  if (proof && he_ended_it && facts.account && proof.date) return `We have ${first}'s cancellation of ${facts.account} from ${proof.date.slice(0, 4)}, attached. If he joined again, please send the date and a copy of what he signed.`;
  const have = proof ? ` We have a paper about this account${proof.date ? ` from ${inWords(proof.date)}` : ''}. A copy is attached.` : '';
  return `${theirLetter(facts)}${have} Please tell us in writing what this charge is for and which dates it covers, and send a copy of anything ${facts.name} signed. ${SIGN_OFF}`;
}

export const withSignOff = (body: string) => (squash(body).endsWith(squash(SIGN_OFF)) ? body.trim() : `${body.trim()} ${SIGN_OFF}`);

export type Page = { paper_id: number; page: number };

// One hash over everything she says yes to: the words, the pages and where it goes.
export const hashOf = (reply: { body: string; pages: Page[]; send_to: string | null }) =>
  createHash('sha256').update(JSON.stringify([reply.body, reply.pages.map((p) => [p.paper_id, p.page]), reply.send_to])).digest('hex');

export function saveDraft(db: Db, draft: { case_id: number; kind: 'first' | 'chase'; body: string; pages: Page[]; send_to: string | null }): number {
  return Number(db.prepare('INSERT INTO replies(case_id, kind, body, attached_pages, send_to, how, full_hash, drafted) VALUES (?,?,?,?,?,?,?,?)')
    .run(draft.case_id, draft.kind, draft.body, JSON.stringify(draft.pages), draft.send_to, draft.send_to ? 'mail' : 'print', hashOf(draft), Date.now()).lastInsertRowid);
}
