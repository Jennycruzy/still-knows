import { renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import type { Ask } from '../connectors/model.ts';
import { getCase, WrongState, type CaseRow } from './cases.ts';
import { chaseIfDue } from './chase.ts';
import { FAMILY, inOneGo, logLine, openDb, type Db } from './db.ts';
import { modelFromStart } from './digs.ts';
import { boxFromStart, startFamilyCopy } from './familycopy.ts';
import { mailFromStart, startMailroom, type Mailroom } from './mail.ts';
import { withinTheDay } from './money.ts';
import { startPost, type Post } from './send.ts';
import { clearOldVisits } from './visits.ts';

// The job that wakes the machine each day. It reads the mail and writes again where nobody answered. It never sends anything new.

export type Day = { db: Db; dataDir: string; ask: Ask; post: Post; room: Mailroom; copy?: () => Promise<unknown>; during?: <T>(job: () => Promise<T>) => Promise<T> };
export type Ran = { job: number; exit_code: number; early: boolean };

export class Busy extends WrongState {}

// With `only` it is the same job, run early by a visitor for one case, with that case's clock moved on.
export const runDay = (o: Day, only?: Only, now?: number): Promise<Ran> => (o.during ?? ((job) => job()))(() => theDay(o, only, now));

type Only = { case_id: number; visit_id: string };

async function theDay(o: Day, only?: Only, now = Date.now()): Promise<Ran> {
  const { db, dataDir, ask, post, room, copy } = o;
  const started = Date.now();
  const job = inOneGo(db, () => {
    const oldest = started - config.job_timeout_seconds * 1000;
    if (db.prepare('SELECT 1 FROM jobs WHERE ended IS NULL AND started > ? AND case_id IS ?').get(oldest, only?.case_id ?? null)) throw new Busy('it is already running');
    if (only) {
      if (getCase(db, only.case_id, only.visit_id)?.state !== 'waiting') throw new WrongState('nothing is waiting');
      db.prepare('UPDATE cases SET clock_shift_days = clock_shift_days + ? WHERE id = ? AND visit_id = ?').run(config.two_weeks_days, only.case_id, only.visit_id);
    }
    return Number(db.prepare("INSERT INTO jobs(kind, state, started, trigger, case_id) VALUES ('daily', 'running', ?, ?, ?)").run(started, only ? 'early' : 'cron', only?.case_id ?? null).lastInsertRowid);
  });

  let exit_code = 0;
  const step = async (name: string, work: () => unknown) => {
    try {
      await work();
    } catch (e) {
      exit_code = 1;
      console.error(`${name}:`, e instanceof Error ? e.message : e);
      logLine(db, { kind: 'late', text: `the daily job could not ${name}`, public: false });
    }
  };

  if (!only) await step('settle the sent mail', () => post.settle(now));
  await step('look for replies', () => room.poll(only?.case_id ?? null, 'daily'));
  const waiting = db.prepare("SELECT * FROM cases WHERE state = 'waiting' AND (:id IS NULL OR (id = :id AND visit_id = :visit)) ORDER BY id").all({ id: only?.case_id ?? null, visit: only?.visit_id ?? null }) as CaseRow[];
  for (const row of waiting) {
    // What does not fit in today's time is done tomorrow.
    if (Date.now() - started > (config.job_timeout_seconds * 1000) / 2) break;
    // The lasting pile on the public page is a live test, so it waits a day and says so.
    const short = post.inbox && row.visit_id === FAMILY ? config.chase_days_in_live_test : undefined;
    await step('write again', () => chaseIfDue(db, ask, row, now, short));
  }
  if (!only) {
    await step('clear old visits', () => clearOldVisits(db, dataDir));
    await step('copy the papers list', () => copyWithoutVisits(db, dataDir));
    if (copy) await step('write in the family folder', copy);
  }

  db.prepare('UPDATE jobs SET ended = ?, state = ?, exit_code = ? WHERE id = ?').run(Date.now(), exit_code ? 'failed' : 'done', exit_code, job);
  logLine(db, { case_id: only?.case_id ?? null, kind: 'wake', text: only ? `the daily job, run early by a visitor, exit code ${exit_code}` : `the daily job ran by its own clock, exit code ${exit_code}`, public: true });
  return { job, exit_code, early: !!only };
}

// One copy, made beside the old one and then put in its place. Nothing of any visitor is in it.
export function copyWithoutVisits(db: Db, dataDir: string): string {
  const copy = join(dataDir, 'copy.sqlite');
  const part = `${copy}.part`;
  rmSync(part, { force: true });
  db.prepare('VACUUM INTO ?').run(part);
  const other = new DatabaseSync(part);
  try {
    other.exec("PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; DELETE FROM archives WHERE kind = 'visit'; INSERT INTO chunks_fts(chunks_fts) VALUES ('optimize'); VACUUM;");
  } finally {
    other.close();
  }
  renameSync(part, copy);
  return copy;
}

if (import.meta.main) {
  const { DATA_DIR, FAMILY_MODE, COMPANY_INBOX } = process.env;
  const dataDir = DATA_DIR ?? join(import.meta.dirname, '../../data');
  const db = openDb(dataDir);
  const mailer = mailFromStart(process.env);
  const ask = withinTheDay(db, modelFromStart(process.env));
  const box = boxFromStart(process.env);
  const ran = await runDay({
    db, dataDir, ask,
    post: startPost({ db, dataDir, mailer, family: FAMILY_MODE !== undefined, company: COMPANY_INBOX }),
    room: startMailroom({ db, dataDir, mailer, ask }),
    copy: box ? startFamilyCopy({ db, dataDir, box }).copyAll : undefined,
  });
  console.log(JSON.stringify(ran));
  process.exit(ran.exit_code);
}
