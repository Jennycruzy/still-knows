import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';
import { startAwake } from './awake.ts';
import { moveCase } from './cases.ts';
import type { Day } from './daily.ts';
import { FAMILY, logLine, openDb, type Db } from './db.ts';
import { modelFromStart, startDigs } from './digs.ts';
import { startDoor } from './door.ts';
import { mailDoor } from './hook.ts';
import { withinTheDay } from './money.ts';
import { asleepFor, startNap } from './nap.ts';
import { mailFromStart, startMailroom } from './mail.ts';
import { boxFromStart, startFamilyCopy } from './familycopy.ts';
import { askBeside, comingClean, openBeside, readWaiting, shelveFamily } from './intake.ts';
import { startForwarded } from './forwarded.ts';
import { clearSpaces, MeaningAway, meaningFromStart, placeLetters, placeNew } from './meaning.ts';
import { startCompany } from './play_company.ts';
import { blackOutAt, readerAt, unzipAt, wakerOf } from './reader_client.ts';
import { serve, type Home } from './routes.ts';
import { inWordsFrom } from './inwords.ts';
import { tonguesAt } from './speakin.ts';
import { speechFrom } from './sound.ts';
import { startPost } from './send.ts';
import { clearOldVisits } from './visits.ts';
import { hearWaiting, voiceFromStart } from './voice.ts';

// Whatever was half done when the machine went to sleep goes back to where it can start again.
export function tidyAfterSleep(db: Db, now = Date.now()) {
  db.prepare("UPDATE papers SET state = 'waiting' WHERE state = 'reading'").run();
  for (const { id, visit_id } of db.prepare("SELECT id, visit_id FROM cases WHERE state = 'digging'").all() as { id: number; visit_id: string }[]) moveCase(db, id, visit_id, 'cut_short', 'code');
  db.prepare("UPDATE jobs SET ended = ?, state = 'cut_short' WHERE ended IS NULL").run(now);
}

if (import.meta.main) {
  const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '../../data');
  const db = openDb(dataDir);
  tidyAfterSleep(db);
  clearOldVisits(db, dataDir);
  const { READER_URL, FAMILY_MODE } = process.env;
  // A family's own copy starts empty. Walter's papers are only for the public page.
  const theirs = FAMILY_MODE !== undefined;
  if (!theirs) shelveFamily(db, dataDir, join(import.meta.dirname, '../../fixtures'));
  const awake = startAwake();
  const voice = voiceFromStart(process.env);
  const meaning = meaningFromStart(process.env);
  const placeAll = async () => {
    if (!meaning) return;
    try {
      const count = await placeNew(db, meaning);
      if (count) console.log(`placed ${count} papers by meaning`);
      await placeLetters(db, meaning);
      await clearSpaces(db, meaning);
    } catch (e) {
      if (!(e instanceof MeaningAway)) throw e;
      console.error(`${e.message}; his words are still searched, and it is asked again later`);
      setTimeout(() => placeAll().catch((e) => console.error(e)), config.reader_away_minutes * 60_000).unref();
    }
  };
  // A visit that is gone is gone from the meaning search too. If that is away, the next look clears it.
  const cleared = () => void (meaning && awake(() => clearSpaces(db, meaning)).catch(() => console.error('the meaning search cannot be reached; an old visit is cleared there later')));
  setInterval(() => {
    clearOldVisits(db, dataDir);
    cleared();
  }, config.clear_out_minutes * 60_000).unref();
  const hearAll = async () => {
    const count = voice ? await hearWaiting(db, dataDir, voice) : 0;
    if (count) console.log(`listened to ${count} voice notes`);
  };
  let reading: Promise<void> = Promise.resolve();
  let placing: Promise<void> = Promise.resolve();
  let later: NodeJS.Timeout | undefined;
  // One reading at a time, however many ask for it.
  const readAll = () => (reading = reading.then(() => awake(readOnce)).catch((e) => console.error(e)));
  const readOnce = async () => {
    try {
      const count = await readWaiting(db, dataDir, readerAt(READER_URL!));
      if (count) console.log(`read ${count} papers`);
    } catch {
      console.error('the reader cannot be reached; the papers wait');
      clearTimeout(later);
      later = setTimeout(readAll, config.reader_away_minutes * 60_000).unref();
    }
    await hearAll().catch(() => console.error('the voice service cannot be reached; the notes wait'));
    // The next file does not wait for this one to be placed by meaning.
    placing = placing.then(() => awake(placeAll)).catch((e) => console.error(e));
  };
  // His own old file, opened there again while a letter of ours is looked into. It takes its turn like any other.
  const again = () => void (reading = reading.then(() => awake(() => openBeside(db, dataDir, readerAt(READER_URL!)))).then((more) => { if (more) again(); }).catch((e) => console.error(e)));
  const readAndPlaced = () => readAll().then(() => placing);
  if (READER_URL) readAll();

  const ask = modelFromStart(process.env);
  const mailer = mailFromStart(process.env);
  const digs = startDigs({ db, dataDir, ask, meaning, by_post: theirs && !mailer, beside: READER_URL && !theirs ? (case_id, paper) => { if (askBeside(db, case_id, paper)) again(); } : undefined });
  const post = startPost({ db, dataDir, mailer, family: theirs, company: process.env.COMPANY_INBOX });
  const forwarded = mailer && process.env.LETTERS_FROM ? startForwarded({ db, dataDir, mailer, from: process.env.LETTERS_FROM.split(',') }) : null;
  const small = withinTheDay(db, ask);
  const room = mailer && ask && startMailroom({ db, dataDir, mailer, ask: small });
  const day: Day | null = room && { db, dataDir, ask: small, post, room, during: awake };
  const company = mailer && startCompany({ db, mailer, inbox: post.inbox && process.env.COMPANY_INBOX ? post.inbox : null });
  // Mail that came while the machine slept is read as soon as it is up, whether or not anyone knocked.
  const readMail = () => void awake(async () => {
    await post.settle();
    const count = await room?.poll();
    if (count) console.log(`read ${count} mails`);
    if (count || forwarded) look(); // an answer goes in the family folder too, and the mail may be a letter sent on
  }).catch((e) => console.error('the mail cannot be looked at now:', (e as Error).message));
  if (mailer) readMail();
  const { MAIL_SECRET_FILE, MAIL_DOOR_PORT, PAGE_OPEN_FILE } = process.env;
  const knocked = () => {
    const slept = nap.justWoke();
    logLine(db, { kind: 'mail', text: slept === null ? 'mail came' : `mail came and woke me after ${asleepFor(slept)} asleep`, public: true });
    readMail();
  };
  // Woken by the clock or by someone at the door. A knock says so itself, so it is given a moment to speak first.
  const nap = startNap(Date.now, undefined, () => void setTimeout(() => {
    const slept = nap.justWoke();
    if (slept !== null) logLine(db, { kind: 'wake', text: `woke after ${asleepFor(slept)} asleep`, public: true });
    look();
  }, config.knock_first_seconds * 1000));

  const box = boxFromStart(process.env);
  const door = (box || forwarded) && READER_URL ? startDoor({ db, copy: box && startFamilyCopy({ db, dataDir, box }), forwarded, digs, read: readAndPlaced }) : null;
  const look = () => door && void awake(door.look);
  look();
  setInterval(look, config.door_look_minutes * 60_000).unref();
  const cameIn = () => door && Date.now() - door.lookedAt() >= config.door_look_again_seconds * 1000 && look();

  const site: Home = {
    db, dataDir, digs, post, cameIn, woke: () => nap.justWoke(), day, company, meaning, cleared, ...(theirs ? { seat: FAMILY, theirs } : {}),
    read: READER_URL ? readAll : null, wake: READER_URL ? wakerOf(READER_URL) : undefined, unzip: READER_URL ? unzipAt(READER_URL) : null,
    speech: voice && speechFrom(db, dataDir, voice, undefined, undefined, tonguesAt(process.env.VOICE_URL!)), inWords: inWordsFrom(db, small), blackOut: READER_URL ? blackOutAt(READER_URL, comingClean) : null,
    pageDir: join(import.meta.dirname, '../../page'),
  };
  const page = serve(site);
  page.listen(Number(process.env.PORT ?? 8080));
  // The page is open to anyone for as long as this file is there, and never on a family's own copy.
  const open = () => (PAGE_OPEN_FILE && !theirs && existsSync(PAGE_OPEN_FILE) ? page : null);
  const secret = () => (mailer && MAIL_SECRET_FILE && existsSync(MAIL_SECRET_FILE) ? readFileSync(MAIL_SECRET_FILE, 'utf8').trim() : null);
  if (MAIL_DOOR_PORT) mailDoor(secret, knocked, open).listen(Number(MAIL_DOOR_PORT));
  // The same page with the lasting pile as its own. Only this machine can reach it, so nobody from outside can say yes there.
  if (process.env.PILE_PORT) serve({ ...site, woke: undefined, seat: FAMILY }).listen(Number(process.env.PILE_PORT), '127.0.0.1');
}
