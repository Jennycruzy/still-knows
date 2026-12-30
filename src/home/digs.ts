import type { ServerResponse } from 'node:http';
import { config } from '../config.ts';
import { modelAt, ModelFailed, NoCredit, type Ask, type Question, type Said } from '../connectors/model.ts';
import { helpedWith } from './atwork.ts';
import { getCase, moveCase, WrongState, type CaseRow } from './cases.ts';
import type { Db } from './db.ts';
import { LAST, latestTry, startSteps, stepsSince, tell } from './events.ts';
import { letterPicture, SAMPLES, unchanged, type SampleId } from './intake.ts';
import { noteSpent, spentToday } from './money.ts';
import { CUT_SHORT, runLetter, usualLimits, type Limits, type Run } from './run.ts';
import { PAIR, pairOf, renumbered, type Pair } from './samplepapers.ts';
import type { PaperRow } from './search.ts';
import { stepShown } from './shown.ts';

// Who is digging, who is waiting, who is watching, and whether there is money left for today.

export type DigsOptions = { db: Db; dataDir: string; ask: Ask | null; meaning?: Run['meaning']; by_post?: boolean; beside?: (case_id: number, paper: PaperRow) => void; limits?: Limits; day?: number; at_once?: number; page_wait?: number };

type Dig = { case_id: number; visit_id: string; hand: AbortController; watchers: Set<ServerResponse>; running: boolean; alone?: boolean; done?: Promise<void>; over?: () => void; leave?: NodeJS.Timeout; recorded?: Recording };
type Recording = { run_at: number; case_id: number; said: Turn[] };
type Turn = Said & { job: Question['job'] };
// Our letters, by the name their recording has.
type Ours = SampleId | typeof PAIR;
const KEPT_AS: Pair = { bill: -1, receipt: -2 };

export type Digs = ReturnType<typeof startDigs>;

const pause = (seconds: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const timer = setTimeout(ok, seconds * 1000);
    signal?.addEventListener('abort', () => { clearTimeout(timer); no(signal.reason); }, { once: true });
  });

// Where the model is and which ones to use is told at start. Without it nothing is asked.
export function modelFromStart(env: NodeJS.ProcessEnv): Ask | null {
  const { MODEL_URL, MODEL_NAME, SECOND_READER_MODEL, SMALL_MODEL } = env;
  return MODEL_URL && MODEL_NAME ? modelAt(MODEL_URL, { read: MODEL_NAME, propose: MODEL_NAME, doubt: SECOND_READER_MODEL ?? MODEL_NAME, small: SMALL_MODEL ?? MODEL_NAME }) : null;
}

// Gives back what the model really said that day, at the pace it said it. All the checks run again for real.
export function playBack({ said, case_id: then }: Recording, now: number): Ask {
  let turn = 0;
  return async ({ job, signal }) => {
    // A letter that was already read is not read again.
    while (said[turn]?.job === 'read' && job !== 'read') turn++;
    const next = said[turn++];
    if (!next) throw new ModelFailed('the recording has ended');
    await pause(next.seconds, signal);
    const calls = next.calls.map((c) => ({ ...c, args: (c.args as { case_id?: number } | null)?.case_id === then ? { ...(c.args as object), case_id: now } : c.args }));
    return { ...next, calls, cost: 0 };
  };
}

export function startDigs(o: DigsOptions) {
  const { db, dataDir, ask } = o;
  const limits = () => o.limits ?? usualLimits();
  const day = o.day ?? config.spend_per_day_public;
  const atOnce = o.at_once ?? config.digs_at_once;
  const digs = new Map<number, Dig>();
  let dryUntil = 0;
  const running = () => [...digs.values()].filter((d) => d.running);
  const queue = () => [...digs.values()].filter((d) => !d.running);

  const letterOf = (case_id: number) => db.prepare('SELECT l.id AS letter_id, p.* FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = ? ORDER BY l.id DESC LIMIT 1').get(case_id) as (PaperRow & { letter_id: number }) | undefined;
  const sampleOf = (case_id: number): Ours | null => {
    const paper = letterOf(case_id);
    return (paper?.folder === 'letters' && SAMPLES.find((s) => paper.name === `${s}.jpg`)) || (pairOf(db, paper) && PAIR);
  };
  const recordingOf = (sample: Ours | null): Recording | undefined => {
    const row = sample && (db.prepare('SELECT * FROM recordings WHERE sample = ?').get(sample) as { run_at: number; case_id: number; said: string } | undefined);
    return row ? { ...row, said: JSON.parse(row.said) } : undefined;
  };

  // Letters being worked on count as if they will cost the most they may.
  function resting(own: boolean, but?: Dig): boolean {
    const most = limits().spend;
    if (!ask || most <= 0 || Date.now() < dryUntil) return true;
    const held = running().filter((d) => d !== but && !d.recorded && (!own || !sampleOf(d.case_id))).length * most;
    const over = (spent: number, cap: number) => spent + held + most > cap + 1e-9;
    return over(spentToday(db), day) || (own && over(spentToday(db, true), day * (1 - config.sample_share_of_day)));
  }

  const canStart = (sample: Ours | null) => !resting(!sample) || !!recordingOf(sample);

  function send(dig: Dig) {
    for (const res of dig.watchers) flush(dig.case_id, res);
  }

  const lastSeen = new WeakMap<ServerResponse, number>();
  function flush(case_id: number, res: ServerResponse) {
    const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(case_id) as CaseRow | undefined;
    for (const s of stepsSince(db, case_id, lastSeen.get(res) ?? 0)) {
      res.write(`id: ${s.seq}\nevent: ${s.event}\ndata: ${JSON.stringify({ seq: s.seq, case_id, ...stepShown(db, row, s) })}\n\n`);
      lastSeen.set(res, s.seq);
    }
  }

  function end(dig: Dig) {
    send(dig);
    clearTimeout(dig.leave);
    if (digs.get(dig.case_id) === dig) digs.delete(dig.case_id);
    for (const res of dig.watchers) res.end();
    dig.watchers.clear();
    dig.over?.();
    next();
  }

  function next() {
    for (const dig of queue()) {
      if (running().length >= atOnce) break;
      dig.running = true;
      dig.done = work(dig).catch((e) => console.error(e)).finally(() => end(dig));
    }
    queue().forEach((dig, i) => {
      const told = stepsSince(db, dig.case_id, latestTry(db, dig.case_id)).at(-1);
      if (told?.event !== 'queued' || told.data.place !== i + 1) tell(db, dig.case_id, 'queued', { place: i + 1 });
      send(dig);
    });
  }

  async function work(dig: Dig) {
    const { case_id, visit_id } = dig;
    const paper = letterOf(case_id)!;
    const sample = sampleOf(case_id);
    const pair = pairOf(db, paper);
    const played = (r: Recording) => playBack(pair ? { ...r, said: renumbered(r.said, KEPT_AS, pair) } : r, case_id);
    if (resting(!sample, dig)) {
      dig.recorded = recordingOf(sample);
      if (!dig.recorded) {
        tell(db, case_id, 'stuck', { words: "I've done all I can for today. I'm resting until tomorrow. Nothing was sent." });
        return;
      }
      tell(db, case_id, 'recorded', { run_at: dig.recorded.run_at });
    }
    const said: Turn[] = [];
    let from = 0;
    let real = dig.recorded ? played(dig.recorded) : ask!;
    const kept: Ask = async (q) => {
      const one = await real(q).catch((e) => {
        if (!(e instanceof NoCredit)) throw e;
        dryUntil = Date.now() + config.no_credit_minutes * 60_000;
        dig.recorded = said.length ? undefined : recordingOf(sample);
        if (!dig.recorded) throw e;
        tell(db, case_id, 'recorded', { run_at: dig.recorded.run_at });
        real = played(dig.recorded);
        return real(q);
      });
      said.push({ ...one, job: q.job });
      helpedWith(db, case_id, q.job);
      return one;
    };
    const ticking = setInterval(() => send(dig), 150);
    const beat = setInterval(() => dig.watchers.forEach((res) => res.write(': still here\n\n')), 15_000);
    try {
      const out = await runLetter({
        by_post: o.by_post,
        // For our own letters only, and only while someone is watching.
        ...(sample && !dig.alone && { beside: (p: PaperRow) => { try { o.beside?.(case_id, p); } catch (e) { console.error(e); } } }),
        again: () => { from = said.length; },
        db, ask: kept, case_id, visit_id, meaning: o.meaning, signal: dig.hand.signal,
        limits: dig.recorded ? { ...limits(), spend: Infinity } : limits(),
        picture: letterPicture(dataDir, paper),
        unchanged: (p) => unchanged(dataDir, p),
      });
      if (!dig.recorded) {
        noteSpent(db, out.cost, !sample);
        // Only a run that began with the letter itself is whole enough to play back.
        // What was thrown away is not kept, and neither is a run whose proof was never copied exactly.
        const counted = said.filter((t, i) => t.job === 'read' || i >= from);
        if (sample && out.state === 'judged' && !out.inexact && said[0]?.job === 'read') db.prepare('INSERT OR REPLACE INTO recordings(sample, run_at, case_id, said) VALUES (?,?,?,?)').run(sample, Date.now(), case_id, JSON.stringify(pair ? renumbered(counted, pair, KEPT_AS) : counted));
      }
    } finally {
      clearInterval(ticking);
      clearInterval(beat);
    }
  }

  // Lets go of a dig. The case goes back to where it can be started again.
  function letGo(dig: Dig, why: 'stop' | 'cut_short') {
    const digging = getCase(db, dig.case_id, dig.visit_id)?.state === 'digging';
    if (digging) moveCase(db, dig.case_id, dig.visit_id, why, why === 'stop' ? 'her' : 'code');
    if (dig.running) dig.hand.abort(why === 'stop' ? undefined : CUT_SHORT);
    else {
      if (why === 'stop') tell(db, dig.case_id, 'stopped');
      end(dig);
    }
  }

  return {
    canStart,
    resting: () => resting(false),

    // Starts a dig, joins the one going on, or shows what already happened.
    async watch(case_id: number, visit_id: string, mine: boolean, after: number, res: ServerResponse) {
      const row = mine ? getCase(db, case_id, visit_id) : undefined;
      let dig = mine ? digs.get(case_id) : undefined;
      if (dig?.hand.signal.aborted) {
        await dig.done;
        dig = undefined;
      }
      const from = latestTry(db, case_id);
      const letter = letterOf(case_id);
      const read = letter && db.prepare('SELECT 1 FROM proposals WHERE letter_id = ?').get(letter.letter_id);
      const ready = row && (['new', 'stuck'].includes(row.state) || (['judged', 'closed', 'needs_you'].includes(row.state) && !read));
      // A browser that lost the line comes back by itself. It must not start again what had already ended.
      const ended = after > from && stepsSince(db, case_id, from).some((s) => LAST.includes(s.event));
      const start = !dig && ready && !ended;
      if (start && !canStart(sampleOf(case_id))) return false;

      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      if (start) {
        startSteps(db, case_id);
        dig = { case_id, visit_id, hand: new AbortController(), watchers: new Set(), running: false };
        digs.set(case_id, dig);
      }
      lastSeen.set(res, Math.max(after, latestTry(db, case_id)));
      if (!dig) {
        flush(case_id, res);
        res.end();
        return true;
      }
      const joined = dig;
      clearTimeout(joined.leave);
      joined.watchers.add(res);
      res.on('close', () => {
        joined.watchers.delete(res);
        if (!joined.watchers.size && !joined.alone && digs.get(case_id) === joined) joined.leave = setTimeout(() => letGo(joined, 'cut_short'), (o.page_wait ?? config.dig_waits_for_page_seconds) * 1000);
      });
      if (start) next();
      flush(case_id, res);
      return true;
    },

    // Works on a letter that came by another way, with nobody watching. False when there is no money left for it today.
    async alone(case_id: number, visit_id: string): Promise<boolean> {
      if (digs.has(case_id)) return true;
      if (resting(!sampleOf(case_id))) return false;
      startSteps(db, case_id);
      const dig: Dig = { case_id, visit_id, hand: new AbortController(), watchers: new Set(), running: false, alone: true };
      const over = new Promise<void>((ok) => { dig.over = ok; });
      digs.set(case_id, dig);
      next();
      await over;
      return true;
    },

    stop(case_id: number) {
      const dig = digs.get(case_id);
      if (!dig || dig.hand.signal.aborted) throw new WrongState('nothing to stop');
      letGo(dig, 'stop');
    },

    dropVisit(visit_id: string) {
      for (const dig of [...digs.values()]) if (dig.visit_id === visit_id) letGo(dig, 'cut_short');
    },
  };
}
