import { config } from '../config.ts';
import type { Ask, Said } from '../connectors/model.ts';
import type { Meaning } from '../connectors/pinecone.ts';
import { lookThrough, Stuck, type PastCase, type Proposal } from './agent.ts';
import { getCase, moveCase, sameMatter } from './cases.ts';
import { inOneGo, logLine, type Db } from './db.ts';
import { centsOf, decide, papersReach, quoteAt, saysCleared, type Decision, type Since } from './decide.ts';
import { keepWhy, shortAccount, shortNumbers, tell } from './events.ts';
import { herWords } from './familycopy.ts';
import { addMonths, dayCharged, daySaid, findQuote, holds, inWords, isDate, squash, whoWrites, type Period } from './facts.ts';
import { likenLetter, searchBoth } from './meaning.ts';
import { fromFile, READ_LETTER, TRY_AGAIN } from './prompts.ts';
import { whoFor } from './people.ts';
import { cancelledReply, detailsReply, replyProblem, saveDraft, withSignOff, type Facts, type Proof } from './replies.ts';
import { lookIn } from './samplepapers.ts';
import { pagesOf, paperInScope, textOf, type Hit, type PaperRow, type Scope } from './search.ts';

// Takes one letter from "it came" to an answer and a draft. Nothing here can say yes or send.

export type Limits = { steps: number; spend: number; seconds: number };
export const usualLimits = (): Limits => ({ steps: config.steps_per_letter, spend: config.spend_per_letter, seconds: config.seconds_per_letter });

export type Run = {
  db: Db; ask: Ask; case_id: number; visit_id: string;
  unchanged: (paper: PaperRow) => boolean;
  meaning?: Meaning | null;
  beside?: (paper: PaperRow) => void; // told of the paper that matters, as soon as it is found. Nothing here waits for it
  again?: () => void; // told when it looks once more from a clean start, so what was said before no longer counts
  by_post?: boolean; // a copy with no mail of its own prints every reply
  picture?: Buffer; limits?: Limits; signal?: AbortSignal; now?: number;
  came_in?: string; // for a set of letters only: the day this one came in. Otherwise it came today, whatever is printed on it
};

// The page went away, which is not the same as her pressing "Stop".
export const CUT_SHORT = 'nobody is watching';

type LetterRow = {
  id: number; paper_id: number; sender: string | null; creditor: string | null; amount: string | null; account: string | null; name: string | null;
  period_start: string | null; period_end: string | null; letter_date: string | null; printed_email: string | null;
};
export type Outcome = { state: 'judged' | 'stuck' | 'stopped'; decision?: Decision; cost: number; seconds: number; inexact?: boolean };

// Counts money, time and tries for one letter. Past any limit nothing more is asked.
function metered(ask: Ask, limits: Limits, stop?: AbortSignal) {
  const started = Date.now();
  const time = AbortSignal.timeout(Math.max(1, limits.seconds * 1000));
  const signal = stop ? AbortSignal.any([stop, time]) : time;
  const spent = { cost: 0, over: '' };
  const past = (limit: string) => {
    spent.over = limit;
    return new Stuck(limit);
  };
  const careful: Ask = async (question) => {
    for (let turn = 0; ; turn++) {
      stop?.throwIfAborted();
      if (time.aborted) throw past('out of time');
      if (spent.cost >= limits.spend) throw past('the money for this letter is used up');
      try {
        const said: Said = await ask({ ...question, signal });
        spent.cost += said.cost;
        return said;
      } catch (e) {
        if (stop?.aborted || turn >= config.retries_on_failure) throw e;
      }
    }
  };
  return { ask: careful, spent, signal, seconds: () => (Date.now() - started) / 1000 };
}

const FIELDS = ['sender', 'creditor', 'amount', 'account', 'name', 'period_start', 'period_end', 'letter_date', 'printed_email'] as const;

type Reading = Record<(typeof FIELDS)[number], string | null>;

async function readOnce(ask: Ask, letter: string, text: string, picture?: Buffer): Promise<Reading | null> {
  for (let turn = 0; turn <= config.retries_on_failure; turn++) {
    const said = await ask({ job: 'read', messages: [{ role: 'user', text: turn ? `${letter}\n\n${TRY_AGAIN}` : letter, picture }], max_tokens: config.second_reader_tokens });
    try {
      const v = JSON.parse(said.text.slice(said.text.indexOf('{'), said.text.lastIndexOf('}') + 1));
      const right = Object.keys(v).length === FIELDS.length && FIELDS.every((f) => v[f] === null || typeof v[f] === 'string');
      const dates = ['period_start', 'period_end', 'letter_date'].every((f) => v[f] === null || isDate(v[f]));
      if (right && dates) return { ...v, sender: whoWrites(v.sender, v.creditor, text) };
    } catch {}
  }
  return null;
}

const AS_PRINTED = ['sender', 'creditor', 'name', 'account'] as const;
// Said to the model only, she never reads it.
const copyAgain = (letter: string) => `${letter}\n\nA name or a number in your last answer does not stand in the letter like that. Read the letter again and copy each one letter by letter, as it is printed. Use null for what you cannot read for sure.`;

// A name or an account that does not stand in the letter was copied badly. Then the letter is read once more, and only once.
// The second reading counts only when all of it stands there. If not, the first one stays, and the check refuses it as ever.
async function readLetter(ask: Ask, text: string, picture?: Buffer): Promise<Reading & { misread: boolean }> {
  const letter = picture ? READ_LETTER : `${READ_LETTER}\n\n${fromFile(text)}`;
  const first = await readOnce(ask, letter, text, picture);
  if (!first) throw new Stuck('the letter could not be read');
  if (AS_PRINTED.every((f) => first[f] === null || holds(text, first[f]))) return { ...first, misread: false };
  const second = await readOnce(ask, copyAgain(letter), text, picture);
  const right = !!second && AS_PRINTED.every((f) => (second[f] === null ? first[f] === null : holds(text, second[f])));
  return right ? { ...second, misread: false } : { ...first, misread: true };
}

function pastCases(db: Db, scope: Scope, company: string): PastCase[] {
  const rows = db.prepare('SELECT id AS case_id, company, state, answer, opened, closed FROM cases WHERE archive_id = ? AND visit_id = ? ORDER BY id DESC').all(scope.archive_id, scope.visit_id) as PastCase[];
  return rows.filter((c) => c.company && (squash(c.company).includes(squash(company)) || squash(company).includes(squash(c.company))));
}

// Looks by his words and by what they mean. Once the meaning search is away, this letter goes on with his words alone.
function finder({ db, case_id, meaning = null }: Run, scope: Scope) {
  return async (words: string): Promise<{ hits: Hit[]; meaning_used: boolean }> => {
    const asked = meaning;
    const found = await searchBoth(db, scope, asked, words);
    if (asked && meaning && !found.meaning_used && words.trim()) {
      meaning = null;
      logLine(db, { case_id, kind: 'away', text: 'the meaning search did not answer, so only his own words were searched', public: true });
      if (found.why_not) logLine(db, { case_id, kind: 'away', text: found.why_not, public: false });
    }
    return found;
  };
}

// What a claim came with when its paper or its words were not copied exactly on any try. It never counts as proof.
type Claimed = { proof_paper_id?: unknown; quote?: unknown; clues?: unknown };
const LAST_TRY = /^(?:not_owed|owed)\b.*, the last try, so it is can't tell$/;

// The paper such a claim was about, for her to look at herself.
function lookAt(db: Db, scope: Scope, letter: number, { proof_paper_id, quote, clues }: Claimed): { paper_id: number; page: number } | null {
  const named = [proof_paper_id, ...(Array.isArray(clues) ? clues.map((c) => c?.paper_id) : [])]
    .filter((id): id is number => Number.isSafeInteger(id) && id !== letter && !!paperInScope(db, scope, id as number));
  const words = typeof quote === 'string' ? quote.replace(/^[\s"“”']+|[\s"“”']+$/g, '') : '';
  for (const paper_id of named) for (const [page, text] of pagesOf(db, paper_id)) if (findQuote(text, words)) return { paper_id, page };
  return named.length ? { paper_id: named[0], page: 1 } : null;
}

const pointerText = (p: unknown) => (p ? JSON.stringify(p) : null);

function saveProposal(db: Db, letter_id: number, p: Proposal): number {
  return Number(db.prepare(`INSERT INTO proposals(letter_id, answer, reason, proof_paper_id, pointer, quote, proof2_paper_id, pointer2, quote2, ruled_out, clues, what_to_check)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(letter_id, p.answer, p.reason, p.proof_paper_id, pointerText(p.pointer), p.quote, p.proof2_paper_id, pointerText(p.pointer2), p.quote2, p.ruled_out, JSON.stringify(p.clues), p.what_to_check).lastInsertRowid);
}

export async function runLetter(run: Run): Promise<Outcome> {
  const { db, case_id, visit_id } = run;
  const now = run.now ?? Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const row = getCase(db, case_id, visit_id);
  if (!row) throw new Error('no such case');
  const scope: Scope = { archive_id: row.archive_id, visit_id, ...lookIn(db, row) };
  // Looking once more is a move of its own.
  moveCase(db, case_id, visit_id, ['new', 'stuck'].includes(row.state) ? 'dig' : 'new_letter', 'her');
  const limits = run.limits ?? usualLimits();
  const meter = metered(run.ask, limits, run.signal);
  const done = (state: Outcome['state'], decision?: Decision): Outcome => ({ state, decision, cost: meter.spent.cost, seconds: meter.seconds() });
  try {
    const letter = db.prepare('SELECT * FROM letters WHERE case_id = ? ORDER BY id DESC LIMIT 1').get(case_id) as LetterRow;
    const text = textOf(db, letter.paper_id);
    const find = finder(run, scope);
    const nearest = find(text); // while the letter is being read
    // A question for her at most, so the answer never fails for it.
    const likened = run.meaning && letter.paper_id ? likenLetter(db, run.meaning, case_id, letter.paper_id).catch(() => {}) : null;
    let misread = false;
    if (letter.sender === null) {
      const { misread: twice, ...read } = await readLetter(meter.ask, text, run.picture);
      misread = twice;
      Object.assign(letter, read);
      const day = !letter.period_start && !letter.period_end ? dayCharged(text) : null;
      if (day) [letter.period_start, letter.period_end] = day;
      if (letter.printed_email && !text.toLowerCase().includes(letter.printed_email.toLowerCase())) letter.printed_email = null;
      db.prepare(`UPDATE letters SET ${FIELDS.map((f) => `${f} = :${f}`).join(', ')} WHERE id = :id`).run({ id: letter.id, ...Object.fromEntries(FIELDS.map((f) => [f, letter[f]])) });
      db.prepare('UPDATE cases SET company = ?, account = ? WHERE id = ?').run(letter.creditor, letter.account, case_id);
    }
    const { sender, creditor, amount, account, period_start, period_end } = letter;
    const { who } = factsOf(row.archive_id, letter, text, false);
    tell(db, case_id, 'letter_read', { sender, creditor, amount, account, period_start, period_end });

    const { hits: near, meaning_used } = await nearest;
    await likened;
    tell(db, case_id, 'search', { hits: near.length, ...(meaning_used && { by_meaning: true }) });

    const reach = papersReach(db, scope, letter, row.opened, today);
    if (reach.last) db.prepare('INSERT OR REPLACE INTO coverage(archive_id, visit_id, company, last_date, paper_id) VALUES (?,?,?,?,?)').run(scope.archive_id, visit_id, creditor, reach.last, reach.paper_id);

    const listed = new Set<string>();
    const paperOpened = (name: string) => {
      if (listed.has(name)) return;
      listed.add(name);
      logLine(db, { case_id, kind: 'paper', text: `opened ${shortNumbers(name)}`, public: true });
    };

    const toldOf = new Set<string>();
    const look = async (steps_max: number, once_more = false) => {
      let proposal_id = 0;
      let body: string | null = null;
      let given: Claimed = {};
      let claimed: Claimed | null = null;
      const ask: Ask = async (question) => {
        const said = await meter.ask(question);
        for (const c of said.calls) if (c.name === 'propose' && c.args && typeof c.args === 'object') given = c.args as Claimed;
        return said;
      };
      const found = await lookThrough({
        db, scope, case_id, ask, letter: text, picture: run.picture, today: inWords(today), asks_cents: centsOf(amount), charged_from: letter.period_start, bill_since: addMonths(letter.period_start ?? today, -config.owed_lookback_months), papers_reach: reach.last ? inWords(reach.last) : 'no dated paper yet',
        steps_max, signal: run.signal, near, note: sameMatter(db, row).map((c) => herWords(db, c.id)).filter(Boolean).join('\n') || null, find: async (words) => (await find(words)).hits,
        pastCases: (company) => pastCases(db, scope, company),
        proposed: (p) => { proposal_id = saveProposal(db, letter.id, p); },
        drafted: (words) => {
          const { answer, reason } = db.prepare('SELECT answer, reason FROM proposals WHERE id = ?').get(proposal_id) as Proposal;
          const whole = withSignOff(words, who.sign);
          const problem = answer === 'not_owed' && reason !== 'cancelled' ? replyProblem(whole, 'first', creditor, who.name, text) : null;
          if (!problem) body = whole;
          return problem;
        },
        tell: (event, fields) => {
          const what = `${event} ${fields.paper_id ?? fields.words}`;
          // The page shows one search, so a second look does not tell it the same things again.
          if (once_more && toldOf.has(what)) return;
          toldOf.add(what);
          tell(db, case_id, event as 'search', fields);
          if (event === 'paper_opened') paperOpened(String(fields.name));
        },
        refused: (why) => {
          keepWhy(db, case_id, why);
          if (LAST_TRY.test(why)) claimed = given;
        },
      });
      return { ...found, proposal_id, body, claimed: claimed as Claimed | null };
    };

    const judge = (put: Proposal) => decide({
      db, scope, letter: { ...letter, text }, put, ask: meter.ask, papers_reach: reach.last, came_in: run.came_in ?? today, unchanged: run.unchanged, signal: run.signal,
      near: meaning_used ? near.slice(0, config.second_reader_near_papers).map((h) => h.paper_id) : [],
      approved_domain: approvedDomain(db, scope, creditor, account),
      told: (paper) => cameFrom(db, paper.id),
      since: heardSince(db, scope, sameMatter(db, row).map((c) => c.id), account),
      found: (paper, quote, pointer) => {
        tell(db, case_id, 'paper_found', { paper_id: paper.id, name: paper.name, doc_date: paper.doc_date, quote, pointer });
        run.beside?.(paper);
      },
    });

    let seen = await look(limits.steps);
    let decision = await judge(seen.proposal);
    // Nothing was found wrong with this answer. Its proof was only copied badly, each time. So it is thrown away and the
    // papers are looked through once more, with the money, the time and the steps that are left. No check is any easier.
    if (seen.claimed && !decision.failed_check && seen.steps < limits.steps) {
      run.signal?.throwIfAborted();
      const first = seen.proposal_id;
      try {
        run.again?.();
        const second = await look(limits.steps - seen.steps, true);
        const judged = await judge(second.proposal);
        if (meter.spent.over) throw new Stuck(meter.spent.over);
        db.prepare('DELETE FROM proposals WHERE id = ?').run(first);
        [seen, decision] = [{ ...second, steps: seen.steps + second.steps }, judged];
      } catch (e) {
        if (run.signal?.aborted) throw e;
        // It could not be finished, so the first answer stands.
        db.prepare('DELETE FROM proposals WHERE letter_id = ? AND id > ?').run(letter.id, first);
        meter.spent.over = '';
        keepWhy(db, case_id, `the second look was not finished: ${e instanceof Stuck ? e.message : e instanceof Error ? e.name : 'no reason given'}`);
      }
    }
    const { proposal, steps, proposal_id, body } = seen;
    const inexact = !!seen.claimed && !decision.failed_check;
    const look_at = inexact ? lookAt(db, scope, letter.paper_id, seen.claimed!) : null;
    if (inexact) decision = { ...decision, words: look_at ? 'I could not copy the proof exactly from this paper. Look at the paper itself.' : 'I could not copy the proof exactly. Look through his papers yourself.' };
    run.signal?.throwIfAborted();
    if (meter.spent.over) throw new Stuck(meter.spent.over);
    if (getCase(db, case_id, visit_id)?.state !== 'digging') return done('stopped');

    const reply = decision.answer === 'owed' ? null : writeReply(db, row.archive_id, letter, text, proposal, decision, body);
    const seconds = meter.seconds();
    inOneGo(db, () => {
      db.prepare('UPDATE proposals SET steps = ?, cost = ?, seconds = ? WHERE id = ?').run(steps, meter.spent.cost, seconds, proposal_id);
      const d = decision.doubt;
      if (d) db.prepare('INSERT INTO doubts(proposal_id, author, author2, period_start, period_end, end_date, doubt, paper_id, why, papers_given, model, cost, seconds) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(proposal_id, d.author, d.author2, d.period?.[0] ?? null, d.period?.[1] ?? null, d.end, d.doubt, d.paper_id, d.why, JSON.stringify(d.papers_given), d.model, d.cost, d.seconds);
      for (const c of decision.checks) {
        db.prepare('INSERT INTO checks(proposal_id, check_id, passed, detail, at) VALUES (?,?,?,?,?)').run(proposal_id, c.check, c.passed ? 1 : 0, c.words, Date.now());
        tell(db, case_id, 'check', c);
        logLine(db, { case_id, kind: 'check', text: `${c.check} ${c.passed ? 'passed' : 'failed'}, account ${shortAccount(account)}`, public: true });
      }
    });
    moveCase(db, case_id, visit_id, 'judge', 'code', { answer: decision.answer, reason: decision.reason, proposal_id });
    logLine(db, { case_id, kind: 'verdict', text: `${decision.answer}, account ${shortAccount(account)}`, public: true });
    tell(db, case_id, 'verdict', { answer: decision.answer, reason: decision.reason, words: decision.words, proof_paper_id: proposal.proof_paper_id, failed_check: decision.failed_check, ...(look_at && { look_at }) });
    // A reply drafted for an earlier answer that nobody said yes to is not put before her again.
    db.prepare('DELETE FROM replies WHERE case_id = ? AND posted_at IS NULL AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.reply_id = replies.id)').run(case_id);
    if (reply) tell(db, case_id, 'reply_ready', { reply_id: saveDraft(db, { case_id, kind: 'first', ...reply, send_to: run.by_post ? null : letter.printed_email }) });
    return { ...done('judged', decision), inexact: inexact || misread };
  } catch (e) {
    if (run.signal?.aborted) {
      if (run.signal.reason !== CUT_SHORT) tell(db, case_id, 'stopped');
      return done('stopped');
    }
    if (getCase(db, case_id, visit_id)?.state === 'digging') moveCase(db, case_id, visit_id, 'give_up', 'code');
    logLine(db, { case_id, kind: 'stuck', text: e instanceof Stuck ? `stopped: ${e.message}` : 'stopped: something we rely on did not answer', public: true });
    keepWhy(db, case_id, `stuck: ${e instanceof Stuck ? e.message : e instanceof Error ? e.name : 'no reason given'}`);
    tell(db, case_id, 'stuck', { words: 'I could not finish. Nothing was sent. Try again.' });
    return done('stuck');
  }
}

// Mail she said yes to and that was taken. The address is the one it really went to.
const WENT = "m.direction = 'out' AND m.remote_id IS NOT NULL AND m.went_to IS NOT NULL";

function approvedDomain(db: Db, scope: Scope, creditor: string | null, account: string | null): string | null {
  const rows = db.prepare(`SELECT m.went_to, c.company, c.account FROM messages m JOIN cases c ON c.id = m.case_id
    WHERE c.archive_id = ? AND c.visit_id = ? AND ${WENT} ORDER BY m.id DESC`).all(scope.archive_id, scope.visit_id) as { went_to: string; company: string | null; account: string | null }[];
  const match = rows.find((r) => account && squash(r.account ?? '') === squash(account) && squash(r.company ?? '') === squash(creditor ?? ''));
  return match?.went_to.split('@').at(-1) ?? null;
}

// The newest message on another matter about this account. On this matter itself a refusal is shown to her, and the answer stays.
function heardSince(db: Db, scope: Scope, matter: number[], account: string | null): Since | null {
  if (!account) return null;
  const rows = db.prepare(`SELECT m.case_id, m.sender, m.received, m.paper_id, m.body, c.account FROM messages m JOIN cases c ON c.id = m.case_id
    WHERE m.direction = 'in' AND m.paper_id IS NOT NULL AND c.archive_id = ? AND c.visit_id = ? ORDER BY m.received DESC, m.id DESC`)
    .all(scope.archive_id, scope.visit_id) as { case_id: number; sender: string | null; received: number; paper_id: number; body: string; account: string | null }[];
  const newest = rows.find((r) => !matter.includes(r.case_id) && (squash(r.account ?? '') === squash(account) || holds(r.body, account)));
  if (!newest) return null;
  const wrote = db.prepare(`SELECT m.went_to FROM messages m WHERE m.case_id = ? AND ${WENT}`).all(newest.case_id) as { went_to: string }[];
  return { paper_id: newest.paper_id, came: new Date(newest.received).toISOString().slice(0, 10), known: wrote.some((w) => domainOf(w.went_to) === domainOf(newest.sender ?? '')) };
}

const domainOf = (address: string) => address.split('@').at(-1)!.toLowerCase();

function cameFrom(db: Db, paper_id: number): string | null {
  const from = db.prepare("SELECT sender FROM messages WHERE paper_id = ? AND direction = 'in'").get(paper_id) as { sender: string | null } | undefined;
  return from?.sender ? domainOf(from.sender) : null;
}

// The words a company used, out to whole sentences, or null when they did not write them.
export const theirQuote = (text: string, quote: string, account: string | null) =>
  quoteAt(new Map([[1, text]]), { paper_id: 0, page: 1, char_start: 0, char_end: text.length }, quote, account);

// Does this message really settle the letter of the case? It has to come from where her reply went, and a second look must find no doubt.
export async function companyCleared(run: { db: Db; ask: Ask; case_id: number; visit_id: string; paper_id: number; unchanged: (paper: PaperRow) => boolean }): Promise<boolean> {
  const { db, ask, case_id, visit_id, paper_id, unchanged } = run;
  const row = getCase(db, case_id, visit_id);
  const letter = db.prepare('SELECT l.* FROM letters l JOIN proposals p ON p.letter_id = l.id WHERE l.case_id = ? ORDER BY p.id DESC LIMIT 1').get(case_id) as LetterRow | undefined;
  const from = db.prepare("SELECT sender FROM messages WHERE case_id = ? AND paper_id = ? AND direction = 'in'").get(case_id, paper_id) as { sender: string } | undefined;
  const wrote = db.prepare(`SELECT m.went_to FROM messages m WHERE m.case_id = ? AND ${WENT}`).all(case_id) as { went_to: string }[];
  if (!row || !letter || !from || !wrote.some((w) => domainOf(w.went_to) === domainOf(from.sender))) return false;
  return saysCleared({ db, scope: { archive_id: row.archive_id, visit_id }, letter: { ...letter, text: textOf(db, letter.paper_id) }, ask, unchanged, told: (paper) => cameFrom(db, paper.id), approved_domain: domainOf(from.sender) }, paper_id);
}

function factsOf(archive_id: string, letter: LetterRow, text: string, read: boolean): Facts {
  const printed = (what: string | null) => (holds(text, what) ? what : null);
  return {
    letter_date: letter.letter_date, account: printed(letter.account), who: whoFor(archive_id, printed(letter.name)), creditor: letter.creditor,
    cents: read ? centsOf(letter.amount) : null,
    period: read && letter.period_start && letter.period_end ? ([letter.period_start, letter.period_end] as Period) : null,
  };
}

// What the checks settled about the letter she answered, for writing again about it. A letter that came after it is only mentioned.
export function settled(db: Db, case_id: number): { facts: Facts; proof: Proof | null; again: string | null; text: string } | null {
  const put = db.prepare(`SELECT p.*, d.end_date, d.author, c.archive_id FROM proposals p JOIN letters l ON l.id = p.letter_id JOIN cases c ON c.id = l.case_id LEFT JOIN doubts d ON d.proposal_id = p.id
    WHERE l.case_id = ? AND EXISTS (SELECT 1 FROM checks c WHERE c.proposal_id = p.id) ORDER BY p.id DESC LIMIT 1`).get(case_id) as { id: number; letter_id: number; proof_paper_id: number | null; end_date: string | null; author: string | null; archive_id: string } | undefined;
  if (!put) return null;
  const letter = db.prepare('SELECT * FROM letters WHERE id = ?').get(put.letter_id) as LetterRow;
  const read = !!db.prepare("SELECT 1 FROM checks WHERE proposal_id = ? AND check_id = 'letter_read' AND passed = 1").get(put.id);
  const paper = put.proof_paper_id === null ? undefined : (db.prepare('SELECT * FROM papers WHERE id = ?').get(put.proof_paper_id) as PaperRow | undefined);
  const later = db.prepare(`SELECT l.letter_date, l.received FROM letters l JOIN cases c ON c.id = l.case_id JOIN cases mine ON mine.id = ?
    WHERE c.visit_id = mine.visit_id AND c.id > mine.id AND ifnull(c.matter, c.id) = ifnull(mine.matter, mine.id) ORDER BY l.id DESC LIMIT 1`).get(case_id) as { letter_date: string | null; received: number } | undefined;
  const text = textOf(db, letter.paper_id);
  return {
    text,
    facts: factsOf(put.archive_id, letter, text, read),
    proof: paper ? proofOf(db, paper, put.end_date, put.author === 'him') : null,
    again: later ? later.letter_date ?? new Date(later.received).toISOString().slice(0, 10) : null,
  };
}

function proofOf(db: Db, paper: PaperRow, end: string | null, by_him: boolean): Proof {
  const text = textOf(db, paper.id);
  return { date: daySaid(paper.doc_date, text), end, text, by_him };
}

// The agent's own words are used only where no fixed reply fits and the answer is still the one it wrote them for.
function writeReply(db: Db, archive_id: string, letter: LetterRow, text: string, put: Proposal, decision: Decision, drafted: string | null) {
  const facts = factsOf(archive_id, letter, text, !!decision.checks.find((c) => c.check === 'letter_read')?.passed);
  const paper = put.proof_paper_id === null ? null : (db.prepare('SELECT * FROM papers WHERE id = ?').get(put.proof_paper_id) as PaperRow | undefined);
  const proof: Proof | null = paper && decision.his_paper ? proofOf(db, paper, decision.doubt?.end ?? null, decision.doubt?.author === 'him') : null;
  const page = (p: Proposal['pointer']) => (p?.page === undefined ? [] : [{ paper_id: p.paper_id, page: p.page }]);
  if (decision.answer === 'cant_tell') return { body: detailsReply(facts, proof, decision.he_ended_it), pages: proof ? page(put.pointer) : [] };
  const words = decision.reason === 'cancelled' ? cancelledReply(facts, proof!) : drafted;
  if (!words) throw new Stuck('no reply was written');
  return { body: words, pages: page(put.pointer) };
}
