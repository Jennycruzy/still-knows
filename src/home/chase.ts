import { config } from '../config.ts';
import type { Ask } from '../connectors/model.ts';
import { getCase, moveCase, WrongState, type CaseRow } from './cases.ts';
import { inOneGo, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { holds, inWords } from './facts.ts';
import { fill, fromFile, WRITE_CHASE } from './prompts.ts';
import { whoFor, type Who } from './people.ts';
import { cancelledChase, plainChase, replyProblem, saveDraft, sentOn, whatCameBack, withSignOff, type Before } from './replies.ts';
import { settled } from './run.ts';

// Nobody answered, so it writes again. It drafts and it asks. It cannot say yes and it cannot send.

type Gone = { id: number; kind: 'first' | 'chase'; body: string; attached_pages: string; send_to: string | null; posted_at: number; posted_shift_days: number };

const DAY = 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

// `days` is set only where the wait is made short for a live test.
export async function chaseIfDue(db: Db, ask: Ask, row: CaseRow, now: number, days?: number): Promise<'not_due' | 'chase_ready' | 'needs_you'> {
  const gone = wentOut(db, row.id);
  const last = gone.at(-1);
  if (row.state !== 'waiting' || !last) return 'not_due';
  const chases = gone.filter((g) => g.kind === 'chase').length;
  const wait = days ?? (chases === 0 ? config.chase_first_days : config.chase_second_days);
  if ((now - last.posted_at) / DAY + row.clock_shift_days - last.posted_shift_days < wait) return 'not_due';
  const account = shortAccount(row.account);
  const short = days === undefined ? '' : `, after ${days} day for this live test`;

  if (chases >= config.chases_max) {
    moveCase(db, row.id, row.visit_id, 'waited_enough', 'daily');
    logLine(db, { case_id: row.id, kind: 'chase', text: `no answer after writing ${gone.length} times, account ${account}${short}`, public: true });
    return 'needs_you';
  }

  return writeAgain(db, ask, row, gone, 'daily', short);
}

// Mail times come in whole seconds, so what came after our letter is told by the order it was written down. A posted letter has only its time.
const dodged = (db: Db, case_id: number, last: Gone) => db.prepare(`SELECT m.received FROM messages m LEFT JOIN messages o ON o.reply_id = ? AND o.direction = 'out'
  WHERE m.case_id = ? AND m.direction = 'in' AND m.class = 'stalling' AND CASE WHEN o.id IS NULL THEN m.received >= ? ELSE m.id > o.id END ORDER BY m.id DESC LIMIT 1`).get(last.id, case_id, last.posted_at) as { received: number } | undefined;
const wentOut = (db: Db, case_id: number) => db.prepare('SELECT * FROM replies WHERE case_id = ? AND posted_at IS NOT NULL ORDER BY id').all(case_id) as Gone[];

// They replied to our last letter and did not answer it. She need not wait for the day: she may have the next letter now, while there is one left to write.
export function nextStep(db: Db, row: CaseRow): 'write' | 'check' | null {
  const gone = wentOut(db, row.id);
  if (row.state !== 'waiting' || !gone.length || !dodged(db, row.id, gone.at(-1)!)) return null;
  return gone.filter((g) => g.kind === 'chase').length < config.chases_max ? 'write' : 'check';
}

export async function writeNow(db: Db, ask: Ask, row: CaseRow) {
  if (nextStep(db, row) !== 'write') throw new WrongState('there is no letter to write now');
  return writeAgain(db, ask, row, wentOut(db, row.id), 'her', '');
}

async function writeAgain(db: Db, ask: Ask, row: CaseRow, gone: Gone[], by: 'daily' | 'her', short: string): Promise<'not_due' | 'chase_ready'> {
  const last = gone.at(-1)!;
  const reply = dodged(db, row.id, last);
  const known = settled(db, row.id);
  const before: Before = { sent: [...new Set(gone.map((g) => dayOf(g.posted_at)))], replied: reply ? dayOf(reply.received) : null, again: known?.again ?? null, attached: last.attached_pages !== '[]' };
  const body = row.answer === 'not_owed' && row.reason === 'cancelled' && known?.proof ? cancelledChase(known.facts, known.proof, before) : await written(ask, row, gone[0], before, known?.facts.who ?? whoFor(row.archive_id, null), known?.text ?? '');
  return inOneGo(db, () => {
    if (getCase(db, row.id, row.visit_id)?.state !== 'waiting') return 'not_due';
    saveDraft(db, { case_id: row.id, kind: 'chase', body, pages: JSON.parse(last.attached_pages), send_to: last.send_to });
    moveCase(db, row.id, row.visit_id, 'chase_due', by);
    logLine(db, { case_id: row.id, kind: 'chase', text: `wrote again and is waiting for a yes, account ${shortAccount(row.account)}${short}`, public: true });
    return 'chase_ready';
  });
}

// Only where no letter of ours fits. Whatever goes wrong, our own plain words are used.
async function written(ask: Ask, row: CaseRow, first: Gone, before: Before, who: Who, letter: string): Promise<string> {
  const prompt = fill(WRITE_CHASE, { sent_date: sentOn(before.sent), no_answer_or_their_reply: whatCameBack(before) });
  const day = inWords(before.sent[0]);
  try {
    for (let turn = 0; turn <= config.retries_on_failure; turn++) {
      const { text } = await ask({ job: 'small', messages: [{ role: 'user', text: `${prompt}\n\n${fromFile(first.body)}` }], max_tokens: config.second_reader_tokens });
      const body = withSignOff(text, who.sign);
      if (text.trim() && !replyProblem(body, 'chase', row.company, who.name, letter) && body.includes(day) && (!row.account || holds(body, row.account))) return body;
    }
  } catch {}
  return plainChase(row.account, before, who.sign);
}
