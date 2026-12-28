import { config } from '../config.ts';
import { FAMILY, logLine, type Db } from './db.ts';
import type { Digs } from './digs.ts';
import { shortAccount } from './events.ts';
import { BoxAway, type FamilyCopy } from './familycopy.ts';
import type { Forwarded } from './forwarded.ts';
import { openLetter } from './repeats.ts';

// Letters and papers that come in through the family's folder, and letters they send on by mail. They get the same dig, the same checks and the same wait
// for her yes as a letter on the page. What is left to do is read from the database, so nothing is lost by a sleep.

export type DoorOptions = { db: Db; copy: FamilyCopy | null; forwarded?: Forwarded | null; digs: Pick<Digs, 'alone'>; read: () => Promise<void> };
export type Door = ReturnType<typeof startDoor>;

type Left = { id: number; state: string; account: string | null; tried: number; noted: number; tries: number; at: number | null; read: number };

export function startDoor({ db, copy, forwarded, digs, read }: DoorOptions) {
  let looking: Promise<void> | null = null;
  let last = 0;

  // New letters, letters that got stuck, and answers she has written something about since.
  function leftToDo(now: number): Left[] {
    const rows = db.prepare(`SELECT c.id, c.state, c.account,
        ifnull((SELECT max(id) FROM log WHERE case_id = c.id AND kind = 'dig'), 0) AS tried,
        ifnull((SELECT max(id) FROM log WHERE case_id = c.id AND kind = 'note' AND public = 0 AND text LIKE 'you changed:%'), 0) AS noted,
        (SELECT count(*) FROM log WHERE case_id = c.id AND kind = 'dig' AND id > ifnull((SELECT max(id) FROM log WHERE case_id = c.id AND kind = 'verdict'), 0)) AS tries,
        (SELECT max(at) FROM log WHERE case_id = c.id AND kind = 'dig') AS at,
        EXISTS (SELECT 1 FROM proposals WHERE letter_id = (SELECT max(id) FROM letters WHERE case_id = c.id)) AS read
      FROM cases c WHERE c.archive_id = ? AND c.visit_id = ? AND c.state IN ('new','stuck','judged','closed','needs_you') AND EXISTS (SELECT 1 FROM letters l WHERE l.case_id = c.id) ORDER BY c.id`).all(FAMILY, FAMILY) as Left[];
    const restedEnough = (c: Left) => c.tries < config.door_tries && now - (c.at ?? 0) >= config.door_try_again_hours * 3_600_000;
    return rows.filter((c) => c.state === 'new' || (c.state !== 'stuck' && !c.read) || (c.state !== 'closed' && c.noted > c.tried) || (c.state === 'stuck' && restedEnough(c)));
  }

  async function copied(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (e) {
      // The answer stands without the copy. The next look makes it.
      console.error(e instanceof BoxAway ? 'the family folder cannot be reached; the copy waits' : e);
    }
  }

  async function sentOn() {
    try {
      return (await forwarded?.takeIn())?.letters ?? [];
    } catch (e) {
      console.error(forwarded!.isAway(e) ? 'the mail cannot be reached; a letter sent on waits there' : e);
      return [];
    }
  }

  async function takeIn() {
    let away: unknown;
    const dropped = (await copy?.takeIn().catch((e) => void (away = e)))?.letters ?? [];
    const mailed = await sentOn();
    if (away && !mailed.length) throw away;
    await read();
    for (const { id } of [...dropped, ...mailed]) {
      const { state } = db.prepare('SELECT state FROM papers WHERE id = ?').get(id) as { state: string };
      if (state === 'done') openLetter(db, id, FAMILY);
      else if (['locked', 'unopened'].includes(state) && !db.prepare("SELECT 1 FROM log WHERE kind = 'shut' AND text = ?").get(String(id))) {
        logLine(db, { kind: 'shut', text: String(id), public: false });
        const byMail = mailed.some((m) => m.id === id);
        logLine(db, { kind: byMail ? 'mail' : 'box', text: byMail ? 'a letter that was sent on by mail could not be opened' : 'a letter from the family folder could not be opened', public: true });
      }
    }
    if (away) throw away;
  }

  async function lookNow() {
    await copied(takeIn);
    if (copy) await copied(copy.copyAll);
    for (const { id, account, state, noted, tried } of leftToDo(Date.now())) {
      if (state === 'judged' && noted > tried) logLine(db, { case_id: id, kind: 'note', text: `looking again, because you wrote in the case note, account ${shortAccount(account)}`, public: true });
      // Out of money for today. It is still on the list tomorrow.
      if (!(await digs.alone(id, FAMILY))) break;
      if (copy) await copied(() => copy.copyCase(id));
    }
  }

  return {
    // One look at a time. Someone who asks while one is going gets that one.
    look(): Promise<void> {
      last = Date.now();
      return (looking ??= lookNow().catch((e) => console.error(e)).finally(() => { looking = null; }));
    },
    lookedAt: () => last,
  };
}
