import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { config } from '../src/config.ts';
import { mailerAt } from '../src/connectors/agentmail.ts';
import { boxAt } from '../src/connectors/box.ts';
import { voiceAt, type Voice } from '../src/connectors/deepgram.ts';
import { modelAt, NoCredit, type Ask } from '../src/connectors/model.ts';
import { meaningAt, type Meaning } from '../src/connectors/pinecone.ts';
import { getCase } from '../src/home/cases.ts';
import { chaseIfDue } from '../src/home/chase.ts';
import { runDay } from '../src/home/daily.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { shortAccount, shortNumbers } from '../src/home/events.ts';
import { isSigned, mailDoor } from '../src/home/hook.ts';
import { handSample, keepFile, letterPicture, readWaiting } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { placeNew } from '../src/home/meaning.ts';
import { noteSpent, withinTheDay } from '../src/home/money.ts';
import { startNap } from '../src/home/nap.ts';
import { startCompany } from '../src/home/play_company.ts';
import { askPapers } from '../src/home/question.ts';
import { blackOutAt, readerAt, unzipAt, type ReadFile } from '../src/home/reader_client.ts';
import { keepsakeFor, putKeepsakeAway } from '../src/home/keepsake.ts';
import { openLetter } from '../src/home/repeats.ts';
import { serve } from '../src/home/routes.ts';
import { runLetter, usualLimits } from '../src/home/run.ts';
import { searchPapers, type PaperRow } from '../src/home/search.ts';
import { startPost, COMPANY_BOX } from '../src/home/send.ts';
import { speechFrom } from '../src/home/sound.ts';
import { caseView } from '../src/home/view.ts';
import { clearOldVisits, startVisit } from '../src/home/visits.ts';
import { askAloud, readAloud, sentences } from '../src/home/voice.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';
import { emptyHanded, letterText, localMail, plainBlackOut, PLAN, sampleModel, takesWords, wholeHouse, type Id } from './desk.ts';
import { says } from './letters.ts';
import { makeZip, sound } from './make.ts';
import { freshDb, shelve, visitArchive } from './shelf.ts';
import { tempDir } from './tmp.ts';

// Every limit in the list has a row here: what it guards, and a way to see that going past it is stopped.
// A limit is moved for a moment and what the program does must move with it, so a number nothing reads cannot pass.

type Limits = typeof config;
const DAY = 86_400_000;
// What is started along the way is stopped when the whole file is done, so one row can leave something for the next.
const started: (() => void)[] = [];
after(() => started.forEach((stop) => stop()));
const untouched = structuredClone(config);
async function withLimits<T>(change: Partial<Limits>, run: () => T | Promise<T>): Promise<T> {
  Object.assign(config, change);
  try {
    return await run();
  } finally {
    Object.assign(config, structuredClone(untouched));
  }
}

// The house, with the sample family's papers on the shelf and a page in front of it.
const house = await wholeHouse();
const { db, dataDir, proofId } = house;
let model: Ask | null = null;
const ask: Ask = (q) => (model ?? house.ask)(q);
const opened: { name: string; pages: number; sound?: number; wipe?: boolean }[] = [];
const pictures = new Map<string, Buffer>();
const reads: ReadFile = async (bytes, name, pages, more) => {
  opened.push({ name, pages, sound: more?.sound_seconds, wipe: more?.wipe });
  const read = await takesWords(bytes, name, pages);
  const png = pictures.get(name);
  return png && read.how === 'ocr' ? { ...read, pages: read.pages.map((p) => ({ ...p, png: png.toString('base64') })) } : read;
};
let reading: Promise<unknown> = Promise.resolve();
const read = () => (reading = reading.then(() => readWaiting(db, dataDir, reads)));
const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
const company = startCompany({ db, mailer: mail.mailer, inbox: COMPANY_BOX });
const day = { db, dataDir, ask, post, room };
const page = serve({ db, dataDir, post, digs, company, speech: null, blackOut: plainBlackOut, day, pageDir: join(import.meta.dirname, '../page'), read, unzip: async () => ({ refused: 'no reader here' }) });
await new Promise<void>((ok) => page.listen(0, '127.0.0.1', ok));
after(() => { page.close(); page.closeAllConnections(); });
const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;

let callers = 0;
async function browser(from = `10.3.${callers >> 4}.${++callers}`) {
  const first = await fetch(url, { headers: { 'x-forwarded-for': from } });
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0];
  const go = async (method: string, path: string, body?: Buffer | string | object, name?: string) => {
    const sent = body === undefined ? undefined : Buffer.isBuffer(body) || typeof body === 'string' ? new Uint8Array(Buffer.from(body)) : JSON.stringify(body);
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url, ...(name ? { 'x-file-name': encodeURIComponent(name) } : {}) }, body: sent });
    const text = await res.text();
    return { code: res.status, body: res.headers.get('content-type') === 'application/json' ? JSON.parse(text) : text };
  };
  return {
    id: cookie.split('=')[1] as string | undefined, go,
    paper: (bytes: Buffer | string, name: string) => go('PUT', `/api/papers/${createHash('sha256').update(bytes).digest('hex')}`, Buffer.from(bytes), name),
    letter: (bytes: Buffer | string, name = 'IMG_0001.jpg') => go('POST', '/api/letters', Buffer.from(bytes), name),
  };
}

// A stand-in for a service outside: it writes down what it was asked, and answers as told or not at all.
type Asked = { path: string; body: string };
async function standIn(answer: (asked: Asked, n: number) => { code?: number; json?: unknown } | 'silence') {
  const seen: Asked[] = [];
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const asked = { path: req.url ?? '', body: Buffer.concat(parts).toString() };
    seen.push(asked);
    const say = answer(asked, seen.length);
    if (say !== 'silence') res.writeHead(say.code ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(say.json ?? {}));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  started.push(() => { server.close(); server.closeAllConnections(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}
const silent = await standIn(() => 'silence');

const ourModel = (url: string) => modelAt(url, { read: 'm', propose: 'm', doubt: 'm', small: 'm' });
const ASKED = { job: 'small', messages: [{ role: 'user', text: 'well?' }], max_tokens: 5 } as const;
// The most calls that were ever out at the same moment.
async function outTogether(change: Partial<Limits>, go: (url: string) => Promise<unknown>): Promise<number> {
  let [inside, most] = [0, 0];
  const server = createServer((req, res) => {
    req.resume();
    most = Math.max(most, ++inside);
    setTimeout(() => { inside--; res.end(JSON.stringify({ choices: [{ message: { content: 'yes' } }], namespaces: {} })); }, 30);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  started.push(() => { server.close(); server.closeAllConnections(); });
  await withLimits(change, () => go(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  return most;
}

// It must give up about when it says it will: not at once, and not much later.
async function givesUpAfter(seconds: number, call: () => Promise<unknown>) {
  const started = Date.now();
  await assert.rejects(call());
  const took = (Date.now() - started) / 1000;
  assert.ok(took > seconds * 0.8 && took < seconds + 2, `gave up after ${took} seconds, not ${seconds}`);
}

// The reader as its own program, with some limits moved before it starts.
async function startReader(change: Partial<Limits>) {
  const first = join(tempDir('limits-'), 'first.mjs');
  writeFileSync(first, `import { config } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/config.ts')).href)};\nObject.assign(config, ${JSON.stringify(change)});\n`);
  const { port } = await new Promise<AddressInfo>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const at = s.address() as AddressInfo; s.close(() => ok(at)); }); });
  const child = spawn(process.execPath, ['--import', pathToFileURL(first).href, join(import.meta.dirname, '../src/reader/main.ts')], { env: { ...process.env, PORT: String(port), WIPE_COMMAND: '' }, stdio: ['ignore', 'pipe', 'ignore'] });
  started.push(() => void child.kill());
  await new Promise<void>((ok, no) => {
    child.stdout.on('data', (d) => String(d).includes('reader ready') && ok());
    child.on('exit', () => no(new Error('the reader did not start')));
  });
  const at = `http://127.0.0.1:${port}`;
  const send = async (path: string, bytes: Buffer) => {
    const res = await fetch(`${at}${path}`, { method: 'POST', headers: { connection: 'close' }, body: new Uint8Array(bytes) });
    return [res.status, (await res.json()) as any] as const;
  };
  return { at, send };
}
const has = (tool: string) => spawnSync('which', [tool]).status === 0;
// One reader with small limits serves every row that needs one.
let small: ReturnType<typeof startReader> | undefined;
const smallReader = () => (small ??= startReader({ file_mb: { family: 0.5, visit: 0.5 }, sound_minutes: { family: 1 / 60, visit: 1 / 60 }, zip_files: 3, zip_unpacked_mb: 1, reader_seconds_per_file: 1 }));

// One letter, worked on the way the page does it, with a model of our choosing.
let visits = 0;
const newVisit = () => visitArchive(db, `limits${String(++visits).padStart(4, '0')}`.padEnd(43, 'l'));
async function oneLetter(id: Id, modelFor: (case_id: number) => Ask) {
  const visit = newVisit();
  const { case_id } = openLetter(db, handSample(db, dataDir, id, visit)!.id, visit);
  const asked: Parameters<Ask>[0][] = [];
  const given = modelFor(case_id);
  const out = await runLetter({ db, ask: (q) => (asked.push(q), given(q)), case_id, visit_id: visit, unchanged: () => true, limits: usualLimits() });
  return { out, case_id, visit, asked, of: (job: string) => asked.filter((q) => q.job === job), row: getCase(db, case_id, visit)! };
}
const good = (id: Id, cost = 0) => (case_id: number) => sampleModel(db, proofId, id, case_id, cost).ask;
// Reads the letter well, and then only ever searches.
const looksForEver = (id: Id, cost = 0, wait = 0) => (case_id: number): Ask => {
  const well = sampleModel(db, proofId, id, case_id, cost).ask;
  let looks = 0;
  return async (q) => {
    if (wait) await new Promise((ok) => setTimeout(ok, wait));
    if (q.job !== 'propose') return well(q);
    // Far past every limit here. If nothing has stopped it by now nothing will, and the test must end to say so.
    if (++looks > 80) throw new Error('nothing stopped it');
    return says('', [{ id: 'look', name: 'search_papers', args: { words: 'water' } }], cost);
  };
};
// Reads the letter well, and then only ever proposes an answer there is no such thing as.
const proposesBadly = (case_id: number): Ask => {
  const well = sampleModel(db, proofId, 'water', case_id, 0).ask;
  return async (q) => (q.job === 'propose' ? says('', [{ id: 'put', name: 'propose', args: { answer: 'perhaps' } }], 0) : well(q));
};
// Answers like the good one, except for what is changed here.
const except = (id: Id, change: { doubt?: () => string; propose?: Record<string, unknown> }) => (case_id: number): Ask => {
  const well = sampleModel(db, proofId, id, case_id, 0).ask;
  return async (q) => {
    if (q.job === 'doubt' && change.doubt) return says(change.doubt(), [], 0);
    const said = await well(q);
    const call = said.calls.find((c) => c.name === 'propose');
    if (call && change.propose) Object.assign(call.args as object, change.propose);
    return said;
  };
};

// A case that her reply has gone out on.
async function waitingCase() {
  const visit = newVisit();
  const { case_id } = openLetter(db, handSample(db, dataDir, 'pinefield', visit)!.id, visit);
  await digs.alone(case_id, visit);
  const row = () => getCase(db, case_id, visit)!;
  const yes = async () => {
    const { id } = caseView(db, row()).reply as { id: number };
    sayYes(db, id, visit, giveToken(db, id, visit));
    return post.send(id, visit);
  };
  assert.equal(await yes(), 'waiting');
  const posted = () => (db.prepare('SELECT max(posted_at) AS at FROM replies WHERE case_id = ?').get(case_id) as { at: number }).at;
  return { visit, case_id, row, yes, posted, later: () => runDay(day, { case_id, visit_id: visit }) };
}

// The same, where a visitor can ask about them.
async function heronsToAsk(count: number, text = (i: number) => `Walter Pruett\n${i + 1} May 2011\nThe heron came back to the pond this morning and stood there for an hour.`) {
  const visit = newVisit();
  for (let i = 0; i < count; i++) keepFile(db, dataDir, { archive_id: FAMILY, visit_id: visit, folder: 'Garden', name: `pond ${visit.slice(0, 10)} ${i}.txt`, bytes: Buffer.from(text(i)), role: 'paper' });
  await read();
  return { archive_id: FAMILY, visit_id: visit };
}

// Fifteen papers that all say the same rare word.
function herons(count = 15) {
  const own = freshDb();
  for (let i = 0; i < count; i++) shelve(own, { name: `pond ${i}.txt`, text: `Walter Pruett\n${i + 1} May 2011\nThe heron came back to the pond this morning and stood there for an hour.` });
  return { own, scope: { archive_id: FAMILY, visit_id: FAMILY } };
}

type Row = { guards: 'money' | 'size' | 'count' | 'time'; holds?: () => unknown; read_by?: string };

const ROWS: Record<keyof Limits, Row> = {
  // the agent
  steps_per_letter: { guards: 'count', async holds() {
    for (const most of [4, 7]) {
      const { out, of } = await withLimits({ steps_per_letter: most }, () => oneLetter('water', looksForEver('water')));
      assert.deepEqual([out.state, of('propose').length], ['stuck', most + 1], 'the step past the last is asked for and not taken');
    }
  } },
  spend_per_letter: { guards: 'money', async holds() {
    // Two cents a call. Nothing more is asked once the letter's money is used up.
    for (const [most, calls] of [[untouched.spend_per_letter, 2], [0.05, 3]]) {
      const { out, asked, row } = await withLimits({ spend_per_letter: most }, () => oneLetter('water', looksForEver('water', 0.02)));
      assert.deepEqual([out.state, asked.length, row.state], ['stuck', calls, 'stuck']);
      assert.ok(out.cost < most + 0.02);
    }
  } },
  spend_per_day_public: { guards: 'money', async holds() {
    const own = freshDb();
    const open = () => startDigs({ db: own, dataDir, ask });
    noteSpent(own, untouched.spend_per_day_public - untouched.spend_per_letter, false);
    assert.deepEqual([open().resting(), open().canStart('water')], [false, true], 'there is room for one more letter');
    noteSpent(own, 0.01, false);
    assert.deepEqual([open().resting(), open().canStart('water')], [true, false]);
    assert.equal(await withLimits({ spend_per_day_public: 1 }, () => open().resting()), false);
    // The small questions outside a letter stop on the same day's money.
    noteSpent(own, 0.011, false);
    await assert.rejects(withinTheDay(own, async () => says('yes'))({ job: 'small', messages: [], max_tokens: 1 }), /resting/);
  } },
  no_credit_minutes: { guards: 'money', async holds() {
    // Once the models' account has said it is empty, no new letter is started for a while.
    const own = await wholeHouse();
    let tries = 0;
    const empty: Ask = async () => { tries++; throw new NoCredit('empty'); };
    await withLimits({ no_credit_minutes: 0.005 }, async () => {
      const digs = startDigs({ db: own.db, dataDir: own.dataDir, ask: empty, day: 1000 });
      const visit = visitArchive(own.db);
      const { case_id } = openLetter(own.db, handSample(own.db, own.dataDir, 'water', visit)!.id, visit);
      assert.equal(digs.canStart(null), true);
      await digs.alone(case_id, visit);
      assert.deepEqual([tries > 0, digs.canStart(null)], [true, false]);
      await new Promise((ok) => setTimeout(ok, 350));
      assert.equal(digs.canStart(null), true);
    });
  } },
  sample_share_of_day: { guards: 'money', async holds() {
    // A visitor's own letters may use up half the day, and the sample letters keep the rest.
    const own = freshDb();
    const open = () => startDigs({ db: own, dataDir, ask });
    noteSpent(own, untouched.spend_per_day_public * untouched.sample_share_of_day - 0.02, true);
    assert.deepEqual([open().canStart(null), open().canStart('water')], [false, true]);
    assert.equal(await withLimits({ sample_share_of_day: 0.2 }, () => open().canStart(null)), true);
  } },
  seconds_per_letter: { guards: 'time', async holds() {
    const started = Date.now();
    const { out, asked } = await withLimits({ seconds_per_letter: 0.4 }, () => oneLetter('water', looksForEver('water', 0, 100)));
    assert.deepEqual([out.state, asked.length <= 6, Date.now() - started < 3000], ['stuck', true, true]);
  } },
  model_seconds_per_call: { guards: 'time', holds: () => withLimits({ model_seconds_per_call: 0.4 }, () =>
    givesUpAfter(0.4, () => modelAt(silent.url, NAMED)({ job: 'small', messages: [{ role: 'user', text: 'hello' }], max_tokens: 10 }))) },
  model_tokens_per_step: { guards: 'size', async holds() {
    for (const most of [untouched.model_tokens_per_step, 200]) {
      const { of } = await withLimits({ model_tokens_per_step: most }, () => oneLetter('water', good('water')));
      assert.deepEqual([...new Set(of('propose').map((q) => q.max_tokens))], [most]);
    }
  } },
  model_tokens_to_think: { guards: 'size', async holds() {
    const there = await standIn(() => ({ json: { choices: [{ message: { content: 'yes' } }], usage: { cost: 0.001 } } }));
    const put = async (name: string) => {
      await modelAt(there.url, { ...NAMED, small: name })({ job: 'small', messages: [{ role: 'user', text: 'hello' }], max_tokens: 100 });
      return JSON.parse(there.seen.at(-1)!.body).max_tokens;
    };
    assert.deepEqual([await put('maker/name low'), await put('maker/name none')], [100 + untouched.model_tokens_to_think, 100]);
    assert.equal(await withLimits({ model_tokens_to_think: 50 }, () => put('maker/name low')), 150);
  } },
  cost_when_not_told: { guards: 'money', async holds() {
    const quiet = await standIn(() => ({ json: { choices: [{ message: { content: 'yes' } }] } }));
    const said = await modelAt(quiet.url, NAMED)({ job: 'small', messages: [{ role: 'user', text: 'hello' }], max_tokens: 10 });
    assert.equal(said.cost, untouched.cost_when_not_told);
    assert.ok(said.cost >= untouched.spend_per_letter, 'one call that will not say its price uses up a letter');
    // And a letter whose model never says what it cost stops after that one call.
    const { out, asked } = await oneLetter('water', looksForEver('water', said.cost));
    assert.deepEqual([out.state, asked.length], ['stuck', 1]);
  } },
  retries_on_failure: { guards: 'count', async holds() {
    const dropped = () => async () => { throw new Error('the line dropped'); };
    const tries = async (most: number) => (await withLimits({ retries_on_failure: most }, () => oneLetter('water', dropped))).asked.length;
    assert.deepEqual([await tries(0), await tries(1), await tries(2)], [1, 2, 3]);
    // The reader is tried the same number of times before it is called away.
    const gone = await standIn(() => ({ code: 500 }));
    await assert.rejects(readerAt(gone.url, 0)(Buffer.from('a'), 'a.txt', 1));
    assert.equal(gone.seen.length, untouched.retries_on_failure + 1);
  } },
  gateway_at_once: { guards: 'count', async holds() {
    for (const most of [untouched.gateway_at_once, 3]) assert.equal(await outTogether({ gateway_at_once: most }, (url) => Promise.all(Array.from({ length: 30 }, () => ourModel(url)(ASKED)))), most);
  } },
  meaning_at_once: { guards: 'count', async holds() {
    for (const most of [untouched.meaning_at_once, 2]) assert.equal(await outTogether({ meaning_at_once: most }, (url) => Promise.all(Array.from({ length: 20 }, () => meaningAt(url, 'papers').spaces()))), most);
  } },
  gateway_tries: { guards: 'count', async holds() {
    for (const most of [0, 2]) {
      const full = await standIn(() => ({ code: 429 }));
      await withLimits({ gateway_tries: most, gateway_wait_ms: 1 }, () => assert.rejects(ourModel(full.url)(ASKED)));
      assert.equal(full.seen.length, most + 1);
    }
  } },
  gateway_wait_ms: { guards: 'time', async holds() {
    const took = async (ms: number) => {
      const full = await standIn((_, n) => (n < 3 ? { code: 503 } : { json: { choices: [{ message: { content: 'yes' } }] } }));
      const started = Date.now();
      await withLimits({ gateway_wait_ms: ms }, () => ourModel(full.url)(ASKED));
      return Date.now() - started;
    };
    assert.ok((await took(1)) < 150);
    const slow = await took(200);
    assert.ok(slow >= 440 && slow < 1500, `waited ${slow} ms`);
  } },
  tries_to_propose: { guards: 'count', async holds() {
    for (const most of [untouched.tries_to_propose, 2]) {
      const { out, of } = await withLimits({ tries_to_propose: most }, () => oneLetter('water', proposesBadly));
      assert.deepEqual([out.state, of('propose').length], ['stuck', most], 'so many proposals in the wrong form and no more');
    }
  } },
  search_hits_max: { guards: 'count', async holds() {
    const { own, scope } = herons();
    assert.equal(searchPapers(own, scope, { words: 'heron' }).length, untouched.search_hits_max);
    assert.equal(await withLimits({ search_hits_max: 4 }, () => searchPapers(own, scope, { words: 'heron' }).length), 4);
  } },
  question_max_chars: { guards: 'size', async holds() {
    const a = await browser();
    const put = async (chars: number) => (await a.go('POST', '/api/questions', { words: 'heron '.repeat(100).slice(0, chars) })).code;
    assert.deepEqual([await put(untouched.question_max_chars), await put(untouched.question_max_chars + 1)], [200, 400]);
    assert.equal(await withLimits({ question_max_chars: 20 }, () => put(21)), 400);
  } },
  question_papers_shown: { guards: 'count', async holds() {
    const scope = await heronsToAsk(8);
    const shown = async () => (await askPapers(db, scope, null as never, 'when did the heron come back?')).papers.length;
    assert.equal(await shown(), untouched.question_papers_shown);
    assert.equal(await withLimits({ question_papers_shown: 2 }, shown), 2);
  } },
  question_fits: { guards: 'count', async holds() {
    const { own, scope } = herons(3);
    const shown = async () => (await askPapers(own, scope, null as never, 'did the heron bring a zeppelin?')).papers.length;
    assert.equal(await shown(), 0, 'half of what she asks about is in none of his papers');
    assert.ok(await withLimits({ question_fits: 0.01 }, shown) > 0);
  } },
  question_says_chars: { guards: 'size', async holds() {
    const scope = await heronsToAsk(1, () => Array.from({ length: 40 }, (_, i) => `and then the heron took fish number ${i} from the pond`).join('\n'));
    const says = async () => (await askPapers(db, scope, null as never, 'heron fish')).papers[0].says.length;
    const usual = await says();
    assert.ok(usual > 100 && usual <= untouched.question_says_chars, `${usual}`);
    assert.ok((await withLimits({ question_says_chars: 60 }, says)) <= 60);
  } },
  questions_by_meaning_per_day: { guards: 'count', async holds() {
    const { own, scope } = herons(3);
    let looked = 0;
    const meaning = { near: async (_: string, texts: string[]) => (looked++, texts.map(() => [])) } as unknown as Meaning;
    await withLimits({ questions_by_meaning_per_day: 2 }, async () => {
      for (let i = 0; i < 4; i++) await askPapers(own, scope, meaning, 'when did the heron come back?');
    });
    assert.equal(looked, 2, 'after that the plain search answers alone');
  } },
  search_words_max: { guards: 'count', async holds() {
    const { own, scope } = herons(1);
    const filler = Array.from({ length: untouched.search_words_max }, (_, i) => `nothing${i}`);
    assert.equal(searchPapers(own, scope, { words: [...filler.slice(1), 'heron'].join(' ') }).length, 1);
    assert.equal(searchPapers(own, scope, { words: [...filler, 'heron'].join(' ') }).length, 0, 'the word past the last is not looked for');
  } },
  papers_to_start: { guards: 'count', async holds() {
    const laid = async (change: Partial<Limits>) => {
      const { of } = await withLimits(change, () => oneLetter('pinefield', good('pinefield')));
      const first = of('propose')[0].messages[0];
      return ('text' in first ? first.text : '').split('"parts"').length - 1;
    };
    const usual = await laid({});
    assert.ok(usual >= 1 && usual <= untouched.papers_to_start, `${usual} papers laid out whole`);
    assert.deepEqual([await laid({ papers_to_start: 1 }), await laid({ papers_to_start: 0 })], [1, 0]);
    ROWS.papers_to_start_chars.holds = async () => assert.equal(await laid({ papers_to_start_chars: 20 }), 0);
  } },
  papers_to_start_chars: { guards: 'size' },
  meaning_seconds_per_call: { guards: 'time', holds: () => withLimits({ meaning_seconds_per_call: 0.4 }, () =>
    givesUpAfter(0.4, () => meaningAt(silent.url, 'papers').put('family', [{ sha256: 'a', page: 1, char_start: 0, char_end: 5, text: 'heron' }]))) },
  meaning_seconds_to_look: { guards: 'time', holds: () => withLimits({ meaning_seconds_to_look: 0.4 }, () =>
    givesUpAfter(0.8, () => meaningAt(silent.url, 'papers').near('family', ['heron']))) }, // asked twice
  meaning_seconds_in_all: { guards: 'time', holds: () => withLimits({ meaning_seconds_in_all: 0.4 }, () =>
    givesUpAfter(0.4, () => meaningAt(silent.url, 'papers').near('family', ['heron']))) },
  meaning_pieces_at_once: { guards: 'count', async holds() {
    const there = await standIn(({ path, body }) => ({ json: path === '/embed' ? { data: JSON.parse(body).inputs.map(() => ({ values: [0.5] })) } : { matches: [] } }));
    const pieces = Array.from({ length: 200 }, (_, i) => ({ sha256: 'a', page: 1, char_start: i, char_end: i + 1, text: `piece ${i}` }));
    await meaningAt(there.url, 'papers').put('family', pieces);
    assert.deepEqual(there.seen.filter((s) => s.path === '/embed').map((s) => JSON.parse(s.body).inputs.length), [90, 90, 20]);
    // What we ask for when looking is bounded as well.
    await meaningAt(there.url, 'papers').near('family', ['heron']);
    ROWS.meaning_hits.holds = () => assert.equal(JSON.parse(there.seen.at(-1)!.body).topK, untouched.meaning_hits);
  } },
  meaning_piece_chars: { guards: 'size', async holds() {
    const own = freshDb();
    shelve(own, { name: 'long.txt', text: Array.from({ length: 80 }, (_, i) => `Line ${i} is about the heron and the pond and what the weather did that day.`).join('\n') });
    const sizes = async () => {
      const put: number[] = [];
      own.prepare('DELETE FROM placed').run();
      await placeNew(own, { put: async (_: string, pieces: { text: string }[]) => void put.push(...pieces.map((p) => p.text.length)) } as unknown as Meaning);
      return put;
    };
    const longest = Math.max(...(own.prepare('SELECT length(text) AS n FROM chunks').all() as { n: number }[]).map((c) => c.n));
    const usual = await sizes();
    assert.ok(Math.max(...usual) <= Math.max(untouched.meaning_piece_chars, longest) && Math.max(...usual) > longest);
    const small = await withLimits({ meaning_piece_chars: 10 }, sizes);
    assert.ok(Math.max(...small) <= longest && small.length > usual.length);
  } },
  meaning_hits: { guards: 'count' },

  // the checks
  quote_min_words: { guards: 'count', async holds() {
    const words = PLAN.pinefield.quote.split(/\s+/).length;
    const answer = async (least: number) => (await withLimits({ quote_min_words: least }, () => oneLetter('pinefield', good('pinefield')))).out.decision;
    assert.deepEqual([(await answer(words))?.answer, (await answer(words))?.failed_check], ['not_owed', null]);
    const short = await answer(words + 1);
    assert.deepEqual([short?.answer, short?.failed_check], ['cant_tell', 'quote_real']);
  } },
  owed_lookback_months: { guards: 'time', async holds() {
    const answer = async (change: Partial<Limits>) => (await withLimits(change, () => oneLetter('water', good('water')))).out.decision?.answer;
    assert.deepEqual([await answer({}), await answer({ owed_lookback_months: 0 })], ['owed', 'cant_tell']);
    ROWS.owed_amount_tolerance.holds = async () => assert.deepEqual([await answer({ owed_amount_tolerance: 0 }), await answer({ owed_amount_tolerance: 5 })], ['cant_tell', 'owed']);
  } },
  owed_amount_tolerance: { guards: 'money' },
  owed_bill_max_age_months: { guards: 'time', async holds() {
    const answer = async (change: Partial<Limits>) => (await withLimits(change, () => oneLetter('water', good('water')))).out.decision;
    const old = await answer({ owed_bill_max_age_months: 0 });
    assert.deepEqual([(await answer({}))?.answer, old?.answer, old?.failed_check], ['owed', 'cant_tell', 'bill_fits']);
  } },
  steps_kept_to_answer: { guards: 'count', async holds() {
    const told = async (left: number) => (await withLimits({ steps_kept_to_answer: left, steps_per_letter: 7 }, () => oneLetter('water', looksForEver('water')))).of('propose').at(-1)!.messages.filter((m) => m.role === 'user' && m.text.startsWith(`You have ${left} steps left.`)).length;
    assert.deepEqual([await told(3), await told(2)], [1, 1]);
  } },
  cancel_max_gap_months: { guards: 'time', async holds() {
    const answer = async (change: Partial<Limits>) => (await withLimits(change, () => oneLetter('pinefield', good('pinefield')))).out.decision;
    const late = await answer({ cancel_max_gap_months: 0 });
    assert.deepEqual([(await answer({}))?.answer, late?.answer, late?.failed_check], ['not_owed', 'cant_tell', 'dates_fit']);
  } },
  not_his_max_gap_months: { guards: 'time', read_by: 'home/decide.ts' },
  cancel_quiet_after_months: { guards: 'time', read_by: 'home/decide.ts' },
  cancel_quiet_max_months: { guards: 'time', read_by: 'home/decide.ts' },
  cancel_no_end_min_days: { guards: 'time', read_by: 'home/decide.ts' },
  coverage_gap_years: { guards: 'time', read_by: 'home/decide.ts' },
  second_reader_papers_max: { guards: 'count', async holds() {
    const { out, of } = await withLimits({ second_reader_papers_max: 0 }, () => oneLetter('pinefield', good('pinefield')));
    assert.deepEqual([out.decision?.answer, of('doubt').length], ['cant_tell', 0], 'too much to be sure of is not sent to be read');
  } },
  second_reader_near_papers: { guards: 'count', read_by: 'home/run.ts' },
  second_reader_retries: { guards: 'count', async holds() {
    for (const most of [untouched.second_reader_retries, 0, 3]) {
      const { out, of } = await withLimits({ second_reader_retries: most }, () => oneLetter('pinefield', except('pinefield', { doubt: () => 'I would rather not say.' })));
      assert.deepEqual([out.decision?.answer, of('doubt').length], ['cant_tell', most + 1]);
    }
  } },
  second_reader_chars_max: { guards: 'size', async holds() {
    const { out, of } = await withLimits({ second_reader_chars_max: 50 }, () => oneLetter('pinefield', good('pinefield')));
    assert.deepEqual([out.decision?.answer, of('doubt').length], ['cant_tell', 0]);
    const sent = (await oneLetter('pinefield', good('pinefield'))).of('doubt')[0].messages[0];
    assert.ok(('text' in sent ? sent.text : '').length <= untouched.second_reader_chars_max + 20_000);
  } },
  second_reader_tokens: { guards: 'size', async holds() {
    for (const most of [untouched.second_reader_tokens, 90]) {
      const { of } = await withLimits({ second_reader_tokens: most }, () => oneLetter('pinefield', good('pinefield')));
      assert.deepEqual([...new Set([...of('read'), ...of('doubt')].map((q) => q.max_tokens))], [most]);
    }
  } },
  why_max_chars: { guards: 'size', async holds() {
    const long = 'This is not his paper at all. '.repeat(40);
    const doubt = () => JSON.stringify({ author: 'him', author2: null, period: null, end: '2009-11-30', doubt: 'yes', paper: null, why: long });
    const { case_id } = await oneLetter('pinefield', except('pinefield', { doubt }));
    const { why } = db.prepare('SELECT d.why FROM doubts d JOIN proposals p ON p.id = d.proposal_id JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ?').get(case_id) as { why: string };
    assert.ok(why.length === untouched.why_max_chars && long.startsWith(why.slice(0, 100)));
  } },

  // writing again
  chase_first_days: { guards: 'time', async holds() {
    const c = await waitingCase();
    const at = (days: number) => chaseIfDue(db, ask, c.row(), c.posted() + days * DAY);
    assert.equal(await at(untouched.chase_first_days - 0.01), 'not_due');
    assert.equal(await withLimits({ chase_first_days: 30 }, () => at(29.9)), 'not_due');
    assert.equal(await at(untouched.chase_first_days), 'chase_ready');
  } },
  chase_second_days: { guards: 'time', async holds() {
    const c = await waitingCase();
    const state = async (change: Partial<Limits> = {}) => (await withLimits(change, c.later), c.row().state);
    assert.equal(await state(), 'chase_ready');
    assert.equal(await c.yes(), 'waiting');
    // Two weeks on, the second is still not due when it asks for longer.
    assert.equal(await state({ chase_second_days: untouched.two_weeks_days + 1 }), 'waiting');
    assert.equal(await state({ chase_second_days: untouched.two_weeks_days + 1 }), 'chase_ready');
    assert.equal(await c.yes(), 'waiting');
    ROWS.chases_max.holds = async () => {
      assert.equal(untouched.chases_max, 2);
      assert.equal(await state(), 'needs_you', 'after two, nothing more is written');
      const once = await waitingCase();
      await once.later();
      await once.yes();
      await withLimits({ chases_max: 1 }, once.later);
      assert.equal(once.row().state, 'needs_you');
    };
    ROWS.two_weeks_days.holds = async () => {
      const two = await waitingCase();
      await two.later();
      assert.equal(two.row().clock_shift_days, untouched.two_weeks_days);
      // Half the time moves nothing on.
      const half = await waitingCase();
      await withLimits({ two_weeks_days: untouched.chase_first_days - 1 }, half.later);
      assert.deepEqual([half.row().clock_shift_days, half.row().state], [untouched.chase_first_days - 1, 'waiting']);
    };
  } },
  chases_max: { guards: 'count' },
  chase_days_in_live_test: { guards: 'time', read_by: 'home/daily.ts' },
  two_weeks_days: { guards: 'time' },
  job_timeout_seconds: { guards: 'time', async holds() {
    const dir = tempDir('jobs-');
    const own = openDb(dir);
    const quiet = { db: own, dataDir: dir, ask, post: startPost({ db: own, dataDir: dir, mailer: null }), room: startMailroom({ db: own, dataDir: dir, mailer: null, ask }) };
    const began = (seconds: number) => own.prepare("INSERT INTO jobs(kind, state, started, trigger, case_id) VALUES ('daily', 'running', ?, 'cron', NULL)").run(Date.now() - seconds * 1000);
    began(untouched.job_timeout_seconds - 5);
    await assert.rejects(runDay(quiet), /already running/);
    own.prepare('DELETE FROM jobs').run();
    began(untouched.job_timeout_seconds + 5);
    await runDay(quiet);
  } },

  // files
  file_mb: { guards: 'size', async holds() {
    await withLimits({ file_mb: { family: 50, visit: 0.001 } }, async () => {
      const a = await browser();
      assert.deepEqual([(await a.paper('a'.repeat(1000), 'fits.txt')).code, (await a.paper('b'.repeat(1001), 'too big.txt')).code], [200, 413]);
    });
    // The reader takes no more than the larger of the two, whoever asks.
    const reader = await smallReader();
    assert.deepEqual([(await reader.send('/open?name=a.bin', Buffer.alloc(524_288)))[0], (await reader.send('/open?name=a.bin', Buffer.alloc(524_289)))[0]], [200, 413]);
  } },
  files_per_intake: { guards: 'count', async holds() {
    await withLimits({ files_per_intake: { family: Infinity, visit: 3 } }, async () => {
      const a = await browser();
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await a.paper(`paper number ${i}`, `${i}.txt`)).code);
      assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    });
    const b = await browser();
    const codes = [];
    for (let i = 0; i <= untouched.files_per_intake.visit; i++) codes.push((await b.paper(`paper number ${i}`, `${i}.txt`)).code);
    assert.deepEqual([codes.filter((c) => c === 200).length, codes.at(-1)], [untouched.files_per_intake.visit, 429]);
    await reading;
  } },
  ocr_pages_per_file: { guards: 'count', async holds() {
    const a = await browser();
    await a.paper('A page from a visitor.', 'from a visitor.txt');
    keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: 'Letters', name: 'from the family.txt', bytes: Buffer.from('A page from the family.'), role: 'paper' });
    await read();
    const asked = (name: string) => opened.find((o) => o.name === name)!;
    assert.deepEqual([asked('from a visitor.txt').pages, asked('from the family.txt').pages], [untouched.ocr_pages_per_file.visit, untouched.ocr_pages_per_file.family]);
    ROWS.sound_minutes.holds = async () => {
      assert.deepEqual([asked('from a visitor.txt').sound, asked('from the family.txt').sound], [untouched.sound_minutes.visit * 60, untouched.sound_minutes.family * 60]);
      if (!has('ffprobe') || !has('ffmpeg')) return;
      // The reader itself will not listen for longer than the longer of the two, whatever it is asked.
      const reader = await smallReader();
      const tone = sound(3);
      assert.deepEqual((await reader.send('/open?name=note.wav&sound_seconds=600', tone))[1], { how: 'unopened', why: 'too long' });
    };
  } },
  sound_minutes: { guards: 'time' },
  voice_seconds_per_call: { guards: 'time', holds: () => withLimits({ voice_seconds_per_call: 0.4 }, () => givesUpAfter(0.4, () => voiceAt(silent.url).listen(Buffer.from('RIFF')))) },
  voice_pause_ms: { guards: 'time', holds() {
    const two = (gap: number) => sentences([{ text: 'I', ms_start: 0, ms_end: 100 }, { text: 'cancelled', ms_start: 100 + gap, ms_end: 300 + gap }]).length;
    assert.deepEqual([two(untouched.voice_pause_ms), two(untouched.voice_pause_ms + 1)], [1, 2]);
  } },
  spoken_question_seconds: { guards: 'time', async holds() {
    const heard = (seconds: number) => askAloud({ listen: async () => ({ words: [{ text: 'water', ms_start: 0, ms_end: 1 }], seconds }) } as unknown as Voice, Buffer.from('a'));
    assert.equal(await heard(untouched.spoken_question_seconds), 'water');
    await assert.rejects(heard(untouched.spoken_question_seconds + 0.1), /too long/);
  } },
  spoken_question_mb: { guards: 'size', async holds() {
    const a = await browser();
    const put = async (bytes: number) => (await a.go('POST', '/api/speech/ask', Buffer.alloc(bytes, 1))).code;
    // No voice is plugged in here, so a sound that fits is turned away for that reason and a bigger one for its size.
    assert.deepEqual([await put(untouched.spoken_question_mb * 1e6), await put(untouched.spoken_question_mb * 1e6 + 1)], [503, 413]);
    assert.equal(await withLimits({ spoken_question_mb: 0.001 }, () => put(1001)), 413);
  } },
  spoken_questions_per_day: { guards: 'count', async holds() {
    const own = freshDb();
    const voice = { listen: async () => ({ words: [{ text: 'water', ms_start: 0, ms_end: 1 }], seconds: 1 }) } as unknown as Voice;
    await withLimits({ spoken_questions_per_day: 3 }, async () => {
      const speech = speechFrom(own, dataDir, voice);
      for (let i = 0; i < 3; i++) assert.equal(await speech.ask(Buffer.from('a')), 'water');
      await assert.rejects(speech.ask(Buffer.from('a')));
    });
    // Several at once cannot slip past it together, and a call the service never answered uses nothing up.
    const other = freshDb();
    await withLimits({ spoken_questions_per_day: 3 }, async () => {
      const cut = speechFrom(other, dataDir, { listen: async () => { throw new Error('away'); } } as unknown as Voice);
      for (let i = 0; i < 5; i++) await assert.rejects(cut.ask(Buffer.from('a')), /away/);
      const speech = speechFrom(other, dataDir, voice);
      const all = await Promise.allSettled(Array.from({ length: 5 }, () => speech.ask(Buffer.from('a'))));
      assert.equal(all.filter((a) => a.status === 'fulfilled').length, 3);
    });
    assert.equal(await speechFrom(own, dataDir, voice).ask(Buffer.from('a')), 'water', 'with the usual limit there is room again');
  } },
  read_aloud_chars: { guards: 'size', async holds() {
    const said: string[] = [];
    const voice = { speak: async (text: string) => (said.push(text), Buffer.from('mp3')) } as unknown as Voice;
    await readAloud(voice, dataDir, newVisit(), 'word '.repeat(1000));
    await withLimits({ read_aloud_chars: 40 }, () => readAloud(voice, dataDir, newVisit(), 'word '.repeat(1000)));
    assert.deepEqual(said.map((s) => s.length), [untouched.read_aloud_chars, 40]);
  } },
  spoken_chars_per_day: { guards: 'money', async holds() {
    const own = freshDb();
    let paid = 0;
    const voice = { speak: async (text: string) => ((paid += text.length), Buffer.from('mp3')) } as unknown as Voice;
    await withLimits({ spoken_chars_per_day: 100 }, async () => {
      const speech = speechFrom(own, dataDir, voice);
      const visit = visitArchive(own, 'v'.repeat(43));
      await speech.say(visit, 'a'.repeat(60));
      await speech.say(visit, 'a'.repeat(60));
      await assert.rejects(speech.say(visit, 'b'.repeat(60)));
    });
    assert.equal(paid, 60, 'the same words are paid for once, and words past the day are not paid for at all');
  } },
  zip_files: { guards: 'count', async holds() {
    const reader = await smallReader();
    const zip = (count: number, each = 10) => makeZip(Array.from({ length: count }, (_, i) => ({ name: `${i}.txt`, bytes: Buffer.alloc(each, 97) })));
    assert.deepEqual([(await reader.send('/unzip', zip(3)))[0], await reader.send('/unzip', zip(4))], [200, [413, { error: 'too many files' }]]);
    ROWS.zip_unpacked_mb.holds = async () => {
      assert.deepEqual([(await reader.send('/unzip', zip(1, 1024 * 1024)))[0], await reader.send('/unzip', zip(1, 1024 * 1024 + 1))], [200, [413, { error: 'too big when unpacked' }]]);
      assert.equal((await unzipAt(reader.at, 0)(zip(2, 600_000)) as { refused: string }).refused, 'too big when unpacked');
      // The page takes no bigger zip in the first place.
      const a = await browser();
      assert.equal(await withLimits({ zip_unpacked_mb: 0.001 }, async () => (await a.go('POST', '/api/zips', Buffer.alloc(1001, 1), 'old.zip')).code), 413);
    };
  } },
  zip_unpacked_mb: { guards: 'size' },
  reader_seconds_per_file: { guards: 'time', async holds() {
    if (!has('soffice')) return;
    // A long word processor file takes a good while to open. The reader stops at its own limit whatever it is asked for.
    const reader = await smallReader();
    const started = Date.now();
    const [code] = await reader.send('/open?name=letter.rtf&seconds=90', Buffer.from(`{\\rtf1\\ansi ${'Dear Walter, this is about your water. \\par '.repeat(9000)}}`));
    assert.deepEqual([code, Date.now() - started < 8000], [504, true]);
  } },
  beside_seconds: { guards: 'time', holds: () => withLimits({ beside_seconds: 0.4 }, () => givesUpAfter(0.4, () => readerAt(silent.url)(Buffer.from('x'), 'old.doc', 1, { wipe: true, within: 0.4 }))), read_by: 'home/intake.ts' },
  beside_waits_seconds: { guards: 'time', read_by: 'home/intake.ts' },
  reader_stay_seconds: { guards: 'time', read_by: 'reader/main.ts' },
  reader_away_minutes: { guards: 'time', read_by: 'home/main.ts' },
  reader_busy_tries: { guards: 'count', async holds() {
    const busy = await standIn(() => ({ code: 429, json: { error: 'busy' } }));
    await withLimits({ reader_busy_tries: 4, reader_busy_wait_seconds: 0.1 }, async () => {
      const started = Date.now();
      await assert.rejects(readerAt(busy.url)(Buffer.from('a'), 'a.txt', 1));
      assert.equal(busy.seen.length, 4);
      ROWS.reader_busy_wait_seconds.holds = () => assert.ok(Date.now() - started >= 290, 'it waits between tries');
    });
  } },
  reader_busy_wait_seconds: { guards: 'time' },
  reader_wake_seconds: { guards: 'time', async holds() {
    const busy = await standIn(() => ({ code: 429, json: {} }));
    await withLimits({ reader_wake_seconds: 0.5 }, () => givesUpAfter(0.5, async () => { if ((await readerAt(busy.url).clean!()) === null) throw new Error('it was never clean'); }));
  } },
  reader_was_asleep_ms: { guards: 'time', read_by: 'home/reader_client.ts' },
  reader_way_out_ms: { guards: 'time', read_by: 'reader/main.ts' },
  reader_text_max_chars: { guards: 'size', read_by: 'reader/convert.ts' },
  salvage_min_words: { guards: 'count', read_by: 'reader/convert.ts' },
  chunk_chars: { guards: 'size', holds() {
    const text = Array.from({ length: 200 }, (_, i) => `Line ${i} of a long paper about the pond.`).join('\n');
    const sizes = () => chunksOf(layOut(text).map((s) => s.page)).map((c) => c.text.length);
    assert.ok(Math.max(...sizes()) <= untouched.chunk_chars + 45);
    return withLimits({ chunk_chars: 100 }, () => assert.ok(Math.max(...sizes()) <= 145));
  } },
  box_seconds_per_call: { guards: 'time', holds: () => withLimits({ box_seconds_per_call: 0.4 }, () => givesUpAfter(0.4, () => boxAt(silent.url, 'Family').list())) },
  box_items_per_page: { guards: 'count', async holds() {
    // A folder that never ends: every page says there is another.
    const endless = await standIn(({ path }) => ({ json: path.includes('/items') ? { entries: [{ type: 'file', id: '8', name: 'a.txt', etag: '1' }], next_marker: 'more' } : { type: 'folder', id: '7', name: 'Family', etag: '1' } }));
    await assert.rejects(boxAt(endless.url, 'Family').list(), /more in that folder than we look through/);
    const pages = endless.seen.filter((s) => s.path.includes('/items'));
    assert.ok(pages.every((s) => new URL(s.path, endless.url).searchParams.get('limit') === String(untouched.box_items_per_page)));
    ROWS.box_pages_per_folder.holds = () => assert.equal(pages.length, untouched.box_pages_per_folder);
  } },
  box_pages_per_folder: { guards: 'count' },
  box_files_per_look: { guards: 'count', read_by: 'home/familycopy.ts' },
  box_name_chars: { guards: 'size', read_by: 'home/familycopy.ts' },
  note_max_kb: { guards: 'size', read_by: 'home/familycopy.ts' },
  note_lines_logged: { guards: 'count', read_by: 'home/familycopy.ts' },
  door_look_minutes: { guards: 'time', read_by: 'home/main.ts' },
  door_look_again_seconds: { guards: 'time', read_by: 'home/main.ts' },
  door_tries: { guards: 'count', read_by: 'home/door.ts' },
  door_try_again_hours: { guards: 'time', read_by: 'home/door.ts' },
  awake_minutes: { guards: 'time', read_by: 'home/awake.ts' },
  visits_per_address_per_hour: { guards: 'count', async holds() {
    const from = '10.77.0.1';
    const got = [];
    for (let i = 0; i <= untouched.visits_per_address_per_hour; i++) got.push(!!(await browser(from)).id);
    assert.deepEqual([got.filter(Boolean).length, got.at(-1)], [untouched.visits_per_address_per_hour, false]);
    assert.ok((await browser('10.77.0.2')).id, 'another address is not held up by it');
    // An hour on, the same address may come in again.
    const again = { headers: { 'x-forwarded-for': from }, socket: {} } as unknown as IncomingMessage;
    const out = { setHeader() {} } as unknown as ServerResponse;
    assert.deepEqual([startVisit(db, again, out, Date.now() + 59 * 60_000), !!startVisit(db, again, out, Date.now() + 61 * 60_000)], [null, true]);
  } },
  own_letters_per_visit: { guards: 'count', async holds() {
    const codes = async (count: number) => {
      const a = await browser();
      const got = [];
      for (let i = 0; i < count; i++) {
        const sent = await a.letter(`Letter ${i}\n${letterText('pinefield')}`, `IMG_000${i}.jpg`);
        got.push(sent.code);
        await reading;
        if (sent.code === 202) assert.ok((await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body.case_id);
      }
      return got;
    };
    assert.deepEqual(await codes(untouched.own_letters_per_visit + 1), [...Array(untouched.own_letters_per_visit).fill(202), 429]);
    assert.deepEqual(await withLimits({ own_letters_per_visit: 1 }, () => codes(2)), [202, 429]);
    // Photos opened side by side are no way round it: the one too many is never looked into, and never becomes a case.
    const a = await browser();
    const sent = [];
    for (let i = 0; i < untouched.own_letters_per_visit + 1; i++) sent.push(await a.letter(`Photo ${i}\n${letterText('pinefield')}`, `IMG_010${i}.jpg`));
    await reading;
    const looked = [];
    for (const { body } of sent) looked.push((await a.go('GET', `/api/letters/${body.paper_id}`)).code);
    assert.deepEqual(looked, [...Array(untouched.own_letters_per_visit).fill(200), 429]);
    assert.equal((db.prepare('SELECT count(*) AS n FROM cases WHERE visit_id = ?').get(a.id!) as { n: number }).n, untouched.own_letters_per_visit);
    assert.equal((await a.go('GET', `/api/letters/${sent[0].body.paper_id}`)).code, 200, 'the ones she has are still hers to look at');
  } },
  letter_photos_per_visit: { guards: 'count', async holds() {
    const codes = async (count: number) => {
      const a = await browser();
      const got = [];
      for (let i = 0; i < count; i++) got.push((await a.letter(`Photo ${i}\n${letterText('pinefield')}`, `IMG_020${i}.jpg`)).code);
      await reading;
      return got;
    };
    assert.deepEqual(await codes(untouched.letter_photos_per_visit + 1), [...Array(untouched.letter_photos_per_visit).fill(202), 429]);
    assert.deepEqual(await withLimits({ letter_photos_per_visit: 1 }, () => codes(2)), [202, 429]);
  } },
  looks_again_per_letter: { guards: 'count', async holds() {
    const looks = async (most: number) => withLimits({ looks_again_per_letter: most }, async () => {
      const a = await browser();
      const sent = await a.letter(letterText('pinefield'));
      await reading;
      const { case_id } = (await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body;
      const codes = [];
      for (let i = 0; i < most + 2; i++) {
        model = emptyHanded(letterText('pinefield'), case_id);
        await digs.alone(case_id, a.id!);
        await a.paper(`Walter Pruett\n${i + 1} June 2011\nBeans, row ${i}.`, `beans ${i}.txt`);
        await reading;
        codes.push((await a.go('POST', `/api/cases/${case_id}/again`)).code);
      }
      model = null;
      return codes;
    });
    assert.deepEqual(await looks(untouched.looks_again_per_letter), [200, 200, 409, 409]);
    assert.deepEqual(await looks(1), [200, 409, 409]);
  } },
  visit_total_mb: { guards: 'size', async holds() {
    await withLimits({ visit_total_mb: 0.002 }, async () => {
      const a = await browser();
      const codes = [];
      for (const [i, size] of [1500, 600, 400].entries()) codes.push((await a.paper(String(i).repeat(size), `${i}.txt`)).code);
      assert.deepEqual(codes, [200, 413, 200], 'what would go over is turned away, and what still fits is taken');
      assert.equal((await a.letter('c'.repeat(200))).code, 413, 'a letter counts toward it too');
    });
    await reading;
  } },
  letter_photo_mb: { guards: 'size', async holds() {
    const a = await browser();
    assert.equal((await a.letter(Buffer.alloc(untouched.letter_photo_mb * 1e6 + 1, 97))).code, 413);
    assert.deepEqual(await withLimits({ letter_photo_mb: 0.001 }, async () => [(await a.letter('b'.repeat(1001))).code, (await a.letter('c'.repeat(1000))).code]), [413, 202]);
    await reading;
  } },
  model_picture_mb: { guards: 'size', async holds() {
    // The reader's upright picture of her letter is 300 bytes here, and her photo 120.
    const photo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(letterText('pinefield').slice(0, 116))]);
    pictures.set('IMG_0042.png', Buffer.alloc(300, 7));
    const a = await browser();
    const sent = await a.letter(photo, 'IMG_0042.png');
    await reading;
    const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(sent.body.paper_id) as PaperRow;
    assert.equal(letterPicture(dataDir, paper)!.length, 300);
    assert.equal(await withLimits({ model_picture_mb: 0.0002 }, () => letterPicture(dataDir, paper)!.length), 120, 'too heavy, so the lighter photo goes');
  } },
  digs_at_once: { guards: 'count', async holds() {
    for (const most of [untouched.digs_at_once, 1]) {
      await withLimits({ digs_at_once: most }, async () => {
        let going = 0;
        let most_seen = 0;
        // It reads each letter and then says nothing, so every one of them ends without an answer.
        const well = sampleModel(db, proofId, 'water', 0, 0).ask;
        const slow: Ask = async (q) => {
          most_seen = Math.max(most_seen, ++going);
          await new Promise((ok) => setTimeout(ok, 15));
          going--;
          return q.job === 'read' ? well(q) : says('', [], 0);
        };
        const own = startDigs({ db, dataDir, ask: slow, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
        const all = Array.from({ length: most + 2 }, () => {
          const visit = newVisit();
          return [openLetter(db, handSample(db, dataDir, 'water', visit)!.id, visit).case_id, visit] as const;
        });
        await Promise.all(all.map(([case_id, visit]) => own.alone(case_id, visit)));
        assert.equal(most_seen, most);
        assert.deepEqual(all.map(([case_id, visit]) => getCase(db, case_id, visit)!.state), all.map(() => 'stuck'), 'the ones that waited had their turn after');
      });
    }
  } },
  dig_waits_for_page_seconds: { guards: 'time', read_by: 'home/digs.ts' },
  visit_kept_minutes: { guards: 'time', async holds() {
    const dir = tempDir('kept-');
    const own = openDb(dir);
    const now = Date.now();
    const { id } = startVisit(own, { headers: { 'x-forwarded-for': '10.78.0.1' }, socket: {} } as unknown as IncomingMessage, { setHeader() {} } as unknown as ServerResponse, now)!;
    const there = () => !!own.prepare('SELECT 1 FROM archives WHERE id = ?').get(id);
    clearOldVisits(own, dir, now + untouched.visit_kept_minutes * 60_000 - 1000);
    assert.equal(there(), true);
    clearOldVisits(own, dir, now + untouched.visit_kept_minutes * 60_000 + 1000);
    assert.equal(there(), false);
  } },
  clear_out_minutes: { guards: 'time', read_by: 'home/main.ts' },
  log_account_digits_shown: { guards: 'size', holds() {
    assert.deepEqual([shortAccount('PF-20417'), shortNumbers('account 5501234567')], ['…17', 'account …67']);
    return withLimits({ log_account_digits_shown: 1 }, () => assert.equal(shortAccount('PF-20417'), '…7'));
  } },
  keepsakes_per_closed_case: { guards: 'count', holds() {
    const own = freshDb();
    const visit = visitArchive(own, 'k'.repeat(43));
    for (const day of ['one', 'two', 'three']) shelve(own, { name: `${day}.wav`, text: `Good morning, day ${day}.`, archive: visit, how: 'speech' });
    const id = Number(own.prepare("INSERT INTO cases(archive_id, visit_id, state, opened) VALUES (?, ?, 'closed', 1)").run(visit, visit).lastInsertRowid);
    const row = getCase(own, id, visit)!;
    const comes = () => !!keepsakeFor(own, row).keepsake;
    for (let i = 0; i < untouched.keepsakes_per_closed_case; i++) {
      assert.equal(comes(), true);
      putKeepsakeAway(own, row);
    }
    assert.equal(comes(), false);
    return withLimits({ keepsakes_per_closed_case: untouched.keepsakes_per_closed_case + 1 }, () => assert.equal(comes(), true));
  } },
  mail_poll_seconds_open_page: { guards: 'time', async holds() {
    let looked = 0;
    const counting = { ...mail.mailer, came: async () => (looked++, []) };
    const own = startMailroom({ db, dataDir, mailer: counting, ask });
    const c = await waitingCase();
    const t = Date.now();
    const after_ = async (seconds: number) => (await own.pageOpen(c.case_id, t + seconds * 1000), looked);
    assert.deepEqual([await after_(0), await after_(untouched.mail_poll_seconds_open_page - 1), await after_(untouched.mail_poll_seconds_open_page)], [1, 1, 2]);
    ROWS.mail_poll_seconds_expecting.holds = async () => {
      const from = t + 1000 * untouched.mail_poll_seconds_open_page;
      own.expect(c.case_id, from);
      assert.deepEqual([await after_(untouched.mail_poll_seconds_open_page + untouched.mail_poll_seconds_expecting - 1), await after_(untouched.mail_poll_seconds_open_page + untouched.mail_poll_seconds_expecting)], [2, 3]);
      ROWS.mail_expecting_seconds.holds = async () => {
        // Just inside the minute it still looks often. Just past it, a few seconds are not enough again.
        const last = untouched.mail_poll_seconds_open_page + untouched.mail_expecting_seconds - 1;
        assert.deepEqual([await after_(last), await after_(last + untouched.mail_poll_seconds_expecting + 1)], [4, 4]);
      };
    };
  } },
  mail_poll_seconds_expecting: { guards: 'time' },
  mail_expecting_seconds: { guards: 'time' },
  mail_page_wait_seconds: { guards: 'time', read_by: 'home/routes.ts' },
  company_plays_per_case: { guards: 'count', async holds() {
    const c = await waitingCase();
    for (let i = 0; i < untouched.company_plays_per_case; i++) await company.play(c.case_id, c.visit, 'ignore');
    await assert.rejects(company.play(c.case_id, c.visit, 'ignore'), /played enough/);
    await withLimits({ company_plays_per_case: untouched.company_plays_per_case + 1 }, () => company.play(c.case_id, c.visit, 'ignore'));
  } },
  small_call_dollars: { guards: 'money', async holds() {
    const own = freshDb();
    const small = () => withinTheDay(own, async () => says('yes'))({ job: 'small', messages: [], max_tokens: 1 });
    noteSpent(own, untouched.spend_per_day_public - untouched.small_call_dollars - 0.001, false);
    assert.equal((await small()).text, 'yes');
    await assert.rejects(withLimits({ small_call_dollars: untouched.small_call_dollars + 0.01 }, small), /resting/);
  } },
  // These three are tried in inwords.test.ts.
  turned_chars: { guards: 'money', read_by: 'home/inwords.ts' },
  turned_tokens: { guards: 'money', read_by: 'home/inwords.ts' },
  turned_calls: { guards: 'money', read_by: 'home/inwords.ts' },
  mail_unsure_seconds: { guards: 'time', read_by: 'home/send.ts' },
  // Both are tried in send.test.ts, with a short wait.
  mail_again_seconds: { guards: 'time', read_by: 'home/send.ts' },
  mail_again_tries: { guards: 'count', read_by: 'home/send.ts' },
  mail_seconds_per_call: { guards: 'time', holds: () => withLimits({ mail_seconds_per_call: 0.4 }, () => givesUpAfter(0.4, () => mailerAt(silent.url, 'walter@still-knows.example').came(0))) },
  mail_per_page: { guards: 'count', async holds() {
    // Mail without end: every page says there is another.
    const endless = await standIn(() => ({ json: { messages: [], next_page_token: 'more' } }));
    await assert.rejects(mailerAt(endless.url, 'walter@still-knows.example').came(0), /more mail than we look through/);
    assert.ok(endless.seen.every((s) => new URL(s.path, endless.url).searchParams.get('limit') === String(untouched.mail_per_page)));
    ROWS.mail_pages.holds = () => assert.equal(endless.seen.length, untouched.mail_pages);
  } },
  mail_pages: { guards: 'count' },
  mail_kept_in_mind: { guards: 'count', read_by: 'connectors/agentmail.ts' },
  knock_minutes_old: { guards: 'time', holds() {
    const secret = Buffer.from('a secret between us').toString('base64');
    const body = Buffer.from('{"event":"message.received"}');
    const now = Date.now();
    const knock = (seconds_old: number) => {
      const at = String(Math.floor(now / 1000) - seconds_old);
      const code = createHmac('sha256', Buffer.from(secret, 'base64')).update(`one.${at}.`).update(body).digest('base64');
      return isSigned(secret, { 'svix-id': 'one', 'svix-timestamp': at, 'svix-signature': `v1,${code}` }, body, now);
    };
    assert.deepEqual([knock(0), knock(untouched.knock_minutes_old * 60 - 2), knock(untouched.knock_minutes_old * 60 + 2), knock(-untouched.knock_minutes_old * 60 - 2)], [true, true, false, false]);
  } },
  knock_first_seconds: { guards: 'time', read_by: 'home/main.ts' },
  tick_seconds: { guards: 'time', read_by: 'home/nap.ts' },
  meaning_letters_alike: { guards: 'count', read_by: 'home/meaning.ts' },
  keepsake_after_seconds: { guards: 'time', read_by: 'home/keepsake.ts' },
  keepsake_max_chars: { guards: 'size', read_by: 'home/keepsake.ts' },
  mail_looks_back_days: { guards: 'time', read_by: 'home/forwarded.ts' },
  mail_letters_each: { guards: 'count', read_by: 'home/forwarded.ts' },
  mail_logo_kb: { guards: 'size', read_by: 'home/forwarded.ts' },
  nap_seconds: { guards: 'time', holds() {
    let now = 1_000_000;
    const nap = startNap(() => now, 3_600_000);
    now += untouched.nap_seconds * 1000;
    assert.equal(nap.justWoke(), null, 'a short gap is no nap');
    now += untouched.nap_seconds * 1000 + 1000;
    assert.equal(nap.justWoke(), untouched.nap_seconds + 1);
    nap.stop();
  } },
  knock_mb: { guards: 'size', async holds() {
    let knocked = 0;
    const door = mailDoor(() => 'whsec_YQ==', () => void knocked++);
    await new Promise<void>((ok) => door.listen(0, '127.0.0.1', ok));
    after(() => { door.close(); door.closeAllConnections(); });
    const put = async (bytes: number) => (await fetch(`http://127.0.0.1:${(door.address() as AddressInfo).port}/webhook/agentmail`, { method: 'POST', body: new Uint8Array(bytes) }).catch(() => ({ status: 413 }))).status;
    assert.deepEqual([await put(1000), await put(untouched.knock_mb * 1024 * 1024 + 1), knocked], [401, 413, 0]);
  } },
  message_max_chars: { guards: 'size', async holds() {
    const c = await waitingCase();
    const cleared = `Sorry, our mistake. Nothing is owed for November 2026. ${'Regards. '.repeat(20)}`;
    mail.write(c.row().case_address!, cleared);
    await withLimits({ message_max_chars: 100 }, () => room.poll(c.case_id));
    assert.equal(c.row().state, 'waiting', 'a message too long to read is not taken for an answer');
    // The same words within the limit are read, and they close it.
    assert.ok(cleared.length < untouched.message_max_chars);
    mail.write(c.row().case_address!, cleared);
    await room.poll(c.case_id);
    assert.equal(c.row().state, 'closed');
  } },
  reply_max_chars: { guards: 'size', async holds() {
    const a = await browser();
    const sent = await a.letter(letterText('pinefield'));
    await reading;
    const { case_id } = (await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body;
    model = emptyHanded(letterText('pinefield'), case_id);
    await digs.alone(case_id, a.id!);
    model = null;
    const { reply } = (await a.go('GET', `/api/cases/${case_id}`)).body;
    const put = async (chars: number) => (await a.go('PUT', `/api/replies/${reply.id}`, { body: 'Please send a copy. '.repeat(400).slice(0, chars) })).code;
    assert.deepEqual([await put(untouched.reply_max_chars), await put(untouched.reply_max_chars + 1)], [200, 400]);
    assert.equal(await withLimits({ reply_max_chars: 30 }, () => put(31)), 400);
  } },
  black_out_boxes: { guards: 'count', async holds() {
    // A reply that goes with a picture of his own paper, where she may cover lines.
    const a = await browser();
    const { case_id } = openLetter(db, handSample(db, dataDir, 'pinefield', a.id!)!.id, a.id!);
    await digs.alone(case_id, a.id!);
    const { reply } = (await a.go('GET', `/api/cases/${case_id}`)).body;
    const boxes = async (count: number) => (await a.go('PUT', `/api/replies/${reply.id}`, { boxes: Array.from({ length: count }, () => [0.1, 0.1, 0.2, 0.2]) })).code;
    assert.deepEqual([await boxes(untouched.black_out_boxes), await boxes(untouched.black_out_boxes + 1)], [200, 400]);
    assert.equal(await withLimits({ black_out_boxes: 2 }, () => boxes(3)), 400);
  } },
  black_out_seconds: { guards: 'time', holds: () => withLimits({ black_out_seconds: 0.4 }, () => givesUpAfter(0.4, () => blackOutAt(silent.url)(Buffer.from('png'), [[0, 0, 1, 1]]))) },
};
const NAMED = { read: 'maker/name', propose: 'maker/name', doubt: 'maker/name', small: 'maker/name' };

const sources = (readdirSync(join(import.meta.dirname, '../src'), { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('config.ts'));
const readers = (key: string) => sources.filter((f) => new RegExp(`\\bconfig\\.${key}\\b`).test(readFileSync(join(import.meta.dirname, '../src', f), 'utf8')));

// The list is long, so it is gone through in two halves, each in a file of its own: what bounds the work on a letter, and what bounds files, visits and mail.
export function holdLimits(half: 'a letter' | 'files, visits and mail') {
  const keys = Object.keys(ROWS) as (keyof Limits)[];
  const cut = keys.indexOf('file_mb');
  for (const key of half === 'a letter' ? keys.slice(0, cut) : keys.slice(cut)) {
    const row = ROWS[key];
    if (row.read_by) {
      // No way to see these hold from here without the whole program running for minutes. The least we can say is where they are read.
      test(`${key} (${row.guards}) is read by ${row.read_by}`, () => assert.ok(readers(key).includes(row.read_by!), `read by ${readers(key).join(', ') || 'nothing'}`));
    } else {
      test(`${key} (${row.guards}) holds`, async () => {
        assert.ok(ROWS[key].holds, 'the row before this one shows how');
        await ROWS[key].holds!();
        assert.deepEqual(config, untouched, 'and the limits are as they were');
        assert.notDeepEqual(readers(key), []);
      });
    }
  }
}

export function everyLimitHasARow() {
  test('every limit has a row here, and every row is a limit', () => {
    assert.deepEqual(Object.keys(ROWS).sort(), Object.keys(config).sort());
    for (const [key, value] of Object.entries(config)) assert.ok(typeof value === 'number' || Object.values(value).every((v) => typeof v === 'number'), key);
  });
}

export function whatIsNeverAllowed() {
  test('a zip inside a zip and a second job at once are always refused, with no number to change', async () => {
    const reader = await smallReader();
    const inner = makeZip([{ name: 'a.txt', bytes: Buffer.from('a') }]);
    assert.deepEqual(await reader.send('/unzip', makeZip([{ name: 'in.zip', bytes: inner }])), [413, { error: 'a zip inside a zip' }]);
    const slow = fetch(`${reader.at}/unzip`, { method: 'POST', duplex: 'half', body: new ReadableStream({ start(c) { c.enqueue(inner.subarray(0, 10)); setTimeout(() => { c.enqueue(inner.subarray(10)); c.close(); }, 300); } }) } as RequestInit);
    await new Promise((ok) => setTimeout(ok, 100));
    assert.equal((await reader.send('/unzip', inner))[0], 429);
    assert.equal((await slow).status, 200);
  });
}
