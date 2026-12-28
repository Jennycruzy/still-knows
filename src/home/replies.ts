import { createHash } from 'node:crypto';
import { WrongState, type CaseState } from './cases.ts';
import { inOneGo, type Db } from './db.ts';
import { holds, inWords, periodInWords, squash, asMoney, strangeAddress, type Period } from './facts.ts';
import type { Who } from './people.ts';

const NEVER = ['scam', 'fraud', 'illegal', 'lawyer', 'attorney', 'court', 'sue', 'harass', 'power of attorney', 'on behalf of', 'his debt', 'we will pay', 'settle', 'payment plan', 'you received', 'memory', 'forgot', 'confused', 'dementia', 'ill'];
const WORDS_MAX = { first: 120, chase: 80 };
const SENTENCES_MAX = 6;

const plain = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What is wrong with the words of a reply, or null. A company's own name is let through, and so is a person's, who may be called Sue.
// The only addresses it may name are the ones their letter prints.
export function replyProblem(body: string, kind: 'first' | 'chase', company: string | null, person: string | null = null, letter = ''): string | null {
  const place = strangeAddress(body, letter);
  if (place) return 'it names an address that is not in their letter';
  const known = [...(company ? [company] : []), ...(person?.split(/\s+/).filter((n) => /^\p{Lu}/u.test(n)) ?? [])];
  const names = known.reduce((text, name) => text.replace(new RegExp(`(?<![A-Za-z])${plain(name)}(?![A-Za-z])`, name === company ? 'gi' : 'g'), '#'), body);
  const word = NEVER.find((w) => new RegExp(`(?<![A-Za-z])${w.replace(/ /g, '\\s+')}(?![A-Za-z])`, 'i').test(names));
  if (word) return `it says "${word}"`;
  if (body.trim().split(/\s+/).length > WORDS_MAX[kind]) return `it is longer than ${WORDS_MAX[kind]} words`;
  if ((body.replace(/\b(?:Mr|Mrs|Ms|Dr|Co|Inc|Ltd|No|St|Rd)\./g, '').match(/[.!?](?=\s|$)/g) ?? []).length > SENTENCES_MAX) return `it is longer than ${SENTENCES_MAX} sentences`;
  return null;
}

export type Facts = {
  letter_date: string | null; cents: number | null; account: string | null; period: Period | null;
  who: Who; creditor: string | null;
};
export type Proof = { date: string | null; end: string | null; text: string; by_him: boolean };

const aboutWhat = ({ cents, account, period }: Facts) =>
  [cents === null ? '' : asMoney(cents), account ? `on account ${account}` : '', period ? `for ${periodInWords(period)}` : ''].filter(Boolean).join(' ').replace(/^on account/, 'account');

function theirLetter(facts: Facts): string {
  const about = aboutWhat(facts);
  return `You wrote${facts.letter_date ? ` on ${inWords(facts.letter_date)}` : ''}${about ? ` about ${about}` : ' to us'}.`;
}

function whatHeSaid(facts: Facts, proof: Proof): string {
  const thing = ['membership', 'subscription', 'policy'].find((t) => holds(proof.text, t)) ?? 'account';
  const when = proof.date ? ` on ${inWords(proof.date)}` : '';
  const end = proof.end ? `, to end on ${inWords(proof.end)}` : '';
  return proof.by_him ? `${facts.who.name.replace(/^the /, 'The ')} cancelled this ${thing} in writing${when}${end}.` : `${facts.creditor} said in writing${when} that this ${thing} was cancelled${end}.`;
}

// The replies that need no model. Every word is ours and every fact in them has been checked.
export const cancelledReply = (facts: Facts, proof: Proof) =>
  `${theirLetter(facts)} ${whatHeSaid(facts, proof)} A copy is attached. Please confirm in writing that nothing is owed. ${facts.who.sign}`;

// Writing again. `sent` holds every day we wrote, `replied` the day of an answer that settled nothing, `again` a new letter of theirs.
export type Before = { sent: string[]; replied: string | null; again: string | null; attached: boolean };
export const sentOn = (sent: string[]) => sent.map(inWords).join(' and again on ');

export function whatCameBack({ replied, again }: Before): string {
  return `${replied ? `Your reply of ${inWords(replied)} did not settle it.` : 'We have had no answer.'}${again ? ` You wrote again on ${inWords(again)}. This is still about your earlier letter.` : ''}`;
}

export function cancelledChase(facts: Facts, proof: Proof, before: Before): string {
  const about = aboutWhat({ ...facts, period: null });
  const first = `We wrote to you on ${sentOn(before.sent)}${about ? ` about ${about}` : ''}`;
  const back = whatCameBack(before);
  const start = back.startsWith('We have had no answer.') ? `${first} and have had no answer.${back.slice('We have had no answer.'.length)}` : `${first}. ${back}`;
  // Their new letter may ask for other months, so this one says which months it is about.
  const which = before.again && facts.period ? ` for ${periodInWords(facts.period)}` : '';
  return `${start} ${whatHeSaid(facts, proof)}${before.attached ? ' The copy is attached again.' : ''} Please confirm in writing that nothing is owed${which}. ${facts.who.sign}`;
}

export function plainChase(account: string | null, before: Before, sign: string): string {
  return `We wrote on ${sentOn(before.sent)}${account ? ` about account ${account}` : ''}. ${whatCameBack(before)}${before.attached ? ' The copy is attached again.' : ''} Please reply in writing. ${sign}`;
}

export function detailsReply(facts: Facts, proof: Proof | null, he_ended_it: boolean): string {
  const { name, first, again, sign } = facts.who;
  if (proof && he_ended_it && facts.account && proof.date) return `We have ${first}'s cancellation of ${facts.account} from ${proof.date.slice(0, 4)}, attached. ${again}`;
  const have = proof ? ` We have a paper about this account${proof.date ? ` from ${inWords(proof.date)}` : ''}. A copy is attached.` : '';
  return `${theirLetter(facts)}${have} Please tell us in writing what this charge is for and which dates it covers, and send a copy of anything ${name} signed. ${sign}`;
}

export const withSignOff = (body: string, sign: string) => (squash(body).endsWith(squash(sign)) ? body.trim() : `${body.trim()} ${sign}`);

// Lines she blacked out are burned into a new picture. Its hash is kept, so nothing else can go in its place.
export type Page = { paper_id: number; page: number; boxes?: number[][]; covered?: string };

// One hash over everything she says yes to: the words, the pages and where it goes.
export const hashOf = (reply: { body: string; pages: Page[]; send_to: string | null }) =>
  createHash('sha256').update(JSON.stringify([reply.body, reply.pages.map((p) => [p.paper_id, p.page, ...(p.covered ? [p.covered] : [])]), reply.send_to])).digest('hex');

export function onePageOnly(pages: Page[]) {
  if (pages.length > 1) throw new Error('only one page goes with a reply');
}

export function saveDraft(db: Db, draft: { case_id: number; kind: 'first' | 'chase'; body: string; pages: Page[]; send_to: string | null }): number {
  onePageOnly(draft.pages);
  return Number(db.prepare('INSERT INTO replies(case_id, kind, body, attached_pages, send_to, how, full_hash, drafted) VALUES (?,?,?,?,?,?,?,?)')
    .run(draft.case_id, draft.kind, draft.body, JSON.stringify(draft.pages), draft.send_to, draft.send_to ? 'mail' : 'print', hashOf(draft), Date.now()).lastInsertRowid);
}

export type ReplyRow = {
  id: number; case_id: number; kind: 'first' | 'chase'; body: string; pages: Page[]; send_to: string | null; how: 'mail' | 'print';
  full_hash: string; posted_at: number | null; visit_id: string; archive_id: string; state: CaseState; account: string | null;
};

export function replyOf(db: Db, id: number, visit_id: string): ReplyRow | undefined {
  const row = db.prepare('SELECT r.*, c.visit_id, c.archive_id, c.state, c.account FROM replies r JOIN cases c ON c.id = r.case_id WHERE r.id = ? AND c.visit_id = ?').get(id, visit_id) as (ReplyRow & { attached_pages: string }) | undefined;
  return row && { ...row, pages: JSON.parse(row.attached_pages) };
}

// It can still be changed or agreed to: the newest one, not agreed to yet, on a case that is waiting for her.
export const isOpen = (db: Db, r: ReplyRow) =>
  ['judged', 'chase_ready', 'approved_not_sent'].includes(r.state) &&
  !db.prepare('SELECT 1 FROM replies WHERE case_id = ? AND id > ?').get(r.case_id, r.id) &&
  !db.prepare('SELECT 1 FROM approvals WHERE reply_id = ?').get(r.id);

export function changeReply(db: Db, was: ReplyRow, to: { body: string; pages: Page[] }): string {
  onePageOnly(to.pages);
  return inOneGo(db, () => {
    const now = replyOf(db, was.id, was.visit_id);
    if (!now || now.full_hash !== was.full_hash || !isOpen(db, now)) throw new WrongState('the words changed');
    const full_hash = hashOf({ ...to, send_to: now.send_to });
    db.prepare('UPDATE replies SET body = ?, attached_pages = ?, full_hash = ? WHERE id = ?').run(to.body, JSON.stringify(to.pages), full_hash, now.id);
    if (full_hash !== was.full_hash) db.prepare('DELETE FROM tokens WHERE reply_id = ?').run(now.id);
    return full_hash;
  });
}

export const subjectOf = (account: string | null) => (account ? `About account ${account}` : 'About your letter');
