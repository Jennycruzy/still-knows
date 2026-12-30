import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { startDigs, type Digs } from '../src/home/digs.ts';
import { NoCredit } from '../src/connectors/model.ts';
import { FAMILY } from '../src/home/db.ts';
import { pictureOf, shelveFamily, unchanged } from '../src/home/intake.ts';
import { readerAt, ReaderAway } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { createServer } from 'node:http';
import type { PaperRow } from '../src/home/search.ts';
import { wholeHouse } from './desk.ts';
import { says } from './letters.ts';
import { spentToday } from '../src/home/money.ts';

// The page's side of a dig: letters, live steps, stopping, waiting in line and running out of money.

const house = await wholeHouse();
const { db, dataDir } = house;
const LIMITS = { steps: 25, spend: 0.2, seconds: 30 };

let digs: Digs;
const fresh = (more = {}) => { digs = startDigs({ db, dataDir, ask: house.ask, limits: LIMITS, day: 100, page_wait: 0.1, ...more }); };
fresh();
const server = serve({ post: startPost({ db, dataDir, mailer: null }), speech: null, blackOut: null, db, dataDir, pageDir: join(import.meta.dirname, '../page'), get digs() { return digs; } });
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.close(); server.closeAllConnections(); });
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

type Step = { id: number; event: string; data: any };
function open(method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const steps: Step[] = [];
  let code = 0;
  let text = '';
  const req = request(`http://${host}${path}`, { method, headers });
  const opened = new Promise<void>((ok, no) => { req.on('response', () => ok()); req.on('error', no); });
  const ended = new Promise<void>((ok) => {
    req.on('error', () => ok());
    req.on('response', (res) => {
      code = res.statusCode!;
      res.on('data', (part) => {
        text += part;
        for (let at; res.headers['content-type'] === 'text/event-stream' && (at = text.indexOf('\n\n')) >= 0; text = text.slice(at + 2)) {
          const m = /^id: (\d+)\nevent: (\w+)\ndata: (.*)$/.exec(text.slice(0, at));
          if (m) steps.push({ id: Number(m[1]), event: m[2], data: JSON.parse(m[3]) });
        }
      });
      res.on('close', ok);
    });
  });
  req.end(body === undefined ? undefined : JSON.stringify(body));
  return { steps, opened, ended, leave: () => req.destroy(), code: () => code, body: () => JSON.parse(text) };
}

let caller = 0;
async function browser() {
  const from = `10.1.${++caller}.1`;
  const cookie = await new Promise<string>((ok) => request(`http://${host}/`, { headers: { 'x-forwarded-for': from } }, (res) => { res.resume(); ok(String(res.headers['set-cookie']).split(';')[0]); }).end());
  const headers = { cookie, origin: `http://${host}` };
  const ask = async (method: string, path: string, body?: unknown) => {
    const r = open(method, path, headers, body);
    await r.ended;
    return { code: r.code(), body: r.body() };
  };
  return { ask, headers, letter: async (sample: string) => (await ask('POST', '/api/letters', { sample })).body.case_id as number, watch: (id: number, more = {}) => open('GET', `/api/cases/${id}/events`, { ...headers, ...more }) };
}
const until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.ok(what()); };
const names = (steps: Step[]) => steps.map((s) => s.event);

test('his whole computer is put away once, and every proof keeps its own bytes', () => {
  assert.equal(house.count, 444, 'copies of the same file count once');
  assert.equal(shelveFamily(db, dataDir, join(import.meta.dirname, '../fixtures')), 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM papers WHERE state NOT IN ('done','locked','unopened')").get()!.n, 0);
  const paper = db.prepare("SELECT * FROM papers WHERE name = 'cancel pinefield.doc'").get() as PaperRow;
  assert.ok(paper.folder.length > 0);
  assert.equal(unchanged(dataDir, paper), true);
  assert.equal(unchanged(dataDir, { ...paper, sha256: 'f'.repeat(64) }), false);
});

test('a sample letter goes from the mat to a reply, one step at a time', async () => {
  const a = await browser();
  const first = await a.ask('POST', '/api/letters', { sample: 'pinefield' });
  assert.deepEqual([first.code, first.body.again, first.body.state], [200, false, 'new']);
  const s = a.watch(first.body.case_id);
  await s.ended;
  const seen = names(s.steps);
  assert.equal(seen[0], 'letter_read');
  assert.ok(seen.indexOf('paper_found') > 0 && seen.indexOf('paper_found') < seen.indexOf('check'));
  assert.ok(seen.lastIndexOf('check') < seen.indexOf('verdict'));
  assert.equal(seen.at(-1), 'reply_ready');
  assert.ok(s.steps.every((x) => x.data.seq === x.id && x.data.case_id === first.body.case_id));

  const { body } = await a.ask('GET', `/api/cases/${first.body.case_id}`);
  assert.deepEqual([body.answer, body.reason, body.mine], ['not_owed', 'cancelled', true]);
  assert.equal(body.proof.name, 'cancel pinefield.doc');
  assert.equal(body.proof.date, '2009-11-03');
  assert.equal(body.proof.marks.length, 1);
  assert.ok(body.letter.marks.length >= 3, 'the money, the account and the months');
  assert.match(body.letter.says, /PF-20417/);
  assert.ok(body.checks.length >= 7 && body.checks.every((c: { passed: boolean }) => c.passed), JSON.stringify(body.checks));
  assert.match(body.reply.body, /cancelled this membership in writing/);
  assert.equal(body.said_no_before, false);

  const again = await a.ask('POST', '/api/letters', { sample: 'pinefield' });
  assert.deepEqual([again.body.case_id, again.body.again], [first.body.case_id, true]);
  const before = house.calls();
  const seenAgain = a.watch(first.body.case_id);
  await seenAgain.ended;
  assert.deepEqual(names(seenAgain.steps), seen, 'looking again shows the same steps');
  assert.equal(house.calls(), before, 'and asks nothing');
  const rest = a.watch(first.body.case_id, { 'last-event-id': String(s.steps[3].id) });
  await rest.ended;
  assert.deepEqual(names(rest.steps), seen.slice(4));
});

test('another browser cannot see, start, stop or finish her letter', async () => {
  const [a, b] = [await browser(), await browser()];
  const id = await a.letter('water');
  for (const [method, path] of [['GET', `/api/cases/${id}`], ['GET', `/api/cases/${id}/events`], ['POST', `/api/cases/${id}/stop`], ['POST', `/api/cases/${id}/dealt`]]) assert.equal((await b.ask(method, path)).code, 404, path);
  const letterPaper = (db.prepare('SELECT paper_id FROM letters WHERE case_id = ?').get(id) as { paper_id: number }).paper_id;
  assert.equal((await a.ask('GET', `/api/papers/${letterPaper}/pages/1`)).code, 200);
  assert.equal((await b.ask('GET', `/api/papers/${letterPaper}/pages/1`)).code, 404);
});

test('a real bill ends with the answer and can be put away', async () => {
  const a = await browser();
  const id = await a.letter('water');
  assert.equal((await a.ask('POST', `/api/cases/${id}/dealt`)).code, 409, 'not before it is judged');
  const s = a.watch(id);
  await s.ended;
  assert.equal(s.steps.at(-1)!.event, 'verdict');
  const { body } = await a.ask('GET', `/api/cases/${id}`);
  assert.deepEqual([body.answer, body.reply], ['owed', null]);
  assert.deepEqual((await a.ask('POST', `/api/cases/${id}/dealt`)).body, { state: 'closed' });
  assert.equal((await a.ask('POST', `/api/cases/${id}/dealt`)).code, 409);
});

test('only the sample letters come in, and nothing odd', async () => {
  const a = await browser();
  for (const body of [{ sample: 'other' }, {}, [], null, { sample: ['water'] }]) assert.equal((await a.ask('POST', '/api/letters', body)).code, 400);
  assert.equal((await a.ask('POST', '/api/letters', { sample: 'x'.repeat(20_000) })).code, 413);
  assert.equal((await a.ask('GET', '/api/cases/1/events?x')).code, 404);
  assert.equal((await a.watch(await a.letter('water'), { 'last-event-id': 'x' }).ended, 0), 0);
});

test('a page of a paper: its words, its lines and its picture', async () => {
  const a = await browser();
  const id = house.proofId('cancel pinefield.doc');
  const { body } = await a.ask('GET', `/api/papers/${id}/pages/1`);
  assert.match(body.text, /Please cancel my membership/);
  assert.equal(body.picture, true);
  assert.ok(body.lines.length > 3);
  for (const path of [`/api/papers/${id}/pages/9`, `/api/papers/${id}/pages/0`, '/api/papers/999999/pages/1']) assert.equal((await a.ask('GET', path)).code, 404);
  const locked = db.prepare("SELECT id FROM papers WHERE state = 'locked' LIMIT 1").get() as { id: number };
  assert.equal((await a.ask('GET', `/api/papers/${locked.id}/pages/1`)).code, 404);
});

test('two tabs share one dig', async () => {
  const a = await browser();
  const id = await a.letter('evergreen');
  house.setPace(20);
  const before = house.calls();
  const one = a.watch(id);
  await until(() => one.steps.length > 0);
  const two = a.watch(id);
  await Promise.all([one.ended, two.ended]);
  house.setPace(0);
  assert.deepEqual(two.steps, one.steps);
  assert.ok(house.calls() - before <= 6, 'the model was asked once, not twice');
});

test('"Stop" stops it, and it can be started again', async () => {
  const a = await browser();
  const id = await a.letter('pinefield');
  assert.equal((await a.ask('POST', `/api/cases/${id}/stop`)).code, 409, 'nothing is going on yet');
  house.setPace(40);
  const s = a.watch(id);
  await until(() => s.steps.length > 0);
  assert.deepEqual((await a.ask('POST', `/api/cases/${id}/stop`)).body, { state: 'new' });
  await s.ended;
  assert.equal(s.steps.at(-1)!.event, 'stopped');
  const lost = a.watch(id, { 'last-event-id': String(s.steps.at(-1)!.id) });
  await lost.ended;
  assert.deepEqual(lost.steps, [], 'a browser coming back by itself does not start it again');
  assert.equal((await a.ask('GET', `/api/cases/${id}`)).body.state, 'new');
  house.setPace(0);
  const second = a.watch(id);
  await second.ended;
  assert.equal(second.steps[0].event, 'letter_read');
  assert.equal(second.steps.at(-1)!.event, 'reply_ready');
});

test('when every page has gone the dig is let go, but a quick reload keeps it', async () => {
  const a = await browser();
  const id = await a.letter('pinefield');
  house.setPace(60);
  const s = a.watch(id);
  await until(() => s.steps.length > 0);
  s.leave();
  const back = a.watch(id, { 'last-event-id': String(s.steps[0].id) });
  await until(() => back.steps.length > 0);
  assert.equal((db.prepare('SELECT state FROM cases WHERE id = ?').get(id) as { state: string }).state, 'digging');
  back.leave();
  await until(() => (db.prepare('SELECT state FROM cases WHERE id = ?').get(id) as { state: string }).state === 'new');
  house.setPace(0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM log WHERE case_id = ? AND kind = 'stopped'").get(id)!.n, 0);
});

test('past the limit letters wait in line and are told their place', async () => {
  fresh({ at_once: 1 });
  house.setPace(50);
  const people = [await browser(), await browser(), await browser()];
  const watched = [];
  for (const [i, sample] of ['pinefield', 'water', 'evergreen'].entries()) {
    const s = people[i].watch(await people[i].letter(sample));
    await s.opened;
    watched.push(s);
  }
  await Promise.all(watched.map((s) => s.ended));
  house.setPace(0);
  assert.equal(watched[0].steps[0].event, 'letter_read');
  assert.deepEqual(watched[1].steps[0].data.place, 1);
  assert.deepEqual(watched[2].steps.filter((s) => s.event === 'queued').map((s) => s.data.place), [2, 1]);
  assert.deepEqual(watched.map((s) => s.steps.at(-1)!.event), ['reply_ready', 'verdict', 'reply_ready']);
  fresh();
});

test('out of money for today: the samples play back a real run, and say so', async () => {
  const a = await browser();
  const id = await a.letter('pinefield');
  await a.watch(id).ended;
  const real = await a.ask('GET', `/api/cases/${id}`);
  fresh({ day: 0.1 });
  const b = await browser();
  const again = await b.letter('pinefield');
  const before = house.calls();
  const s = b.watch(again);
  await s.ended;
  assert.equal(house.calls(), before, 'nothing was asked of the model');
  assert.equal(s.steps[0].event, 'recorded');
  assert.ok(s.steps[0].data.run_at > 0);
  const { body } = await b.ask('GET', `/api/cases/${again}`);
  assert.deepEqual([body.answer, body.reply.body], [real.body.answer, real.body.reply.body]);

  db.prepare('DELETE FROM recordings').run();
  const c = await browser();
  const none = await c.ask('POST', '/api/letters', { sample: 'pinefield' });
  assert.deepEqual([none.code, none.body.error], [503, 'resting']);
  fresh();
});

test('a letter read twice plays back as it went, and a letter misread twice never becomes the record', async () => {
  const slips = (times: number) => {
    let reads = 0;
    return async (q: Parameters<typeof house.ask>[0]) => {
      const said = await house.ask(q);
      return q.job === 'read' && reads++ < times ? { ...said, text: said.text.replace('Brindlemoth Accounts', 'Brindlemooth Accounts') } : said;
    };
  };
  const watch = async () => {
    const a = await browser();
    const id = await a.letter('pinefield');
    const s = a.watch(id);
    await s.ended;
    return { s, card: (await a.ask('GET', `/api/cases/${id}`)).body };
  };
  const recorded = () => db.prepare("SELECT run_at, said FROM recordings WHERE sample = 'pinefield'").get() as { run_at: number; said: string };
  fresh({ ask: slips(1) });
  assert.equal((await watch()).card.answer, 'not_owed');
  const good = recorded();
  assert.deepEqual((JSON.parse(good.said) as { job: string }[]).slice(0, 3).map((t) => t.job), ['read', 'read', 'propose']);
  fresh({ ask: slips(Infinity) });
  assert.equal((await watch()).card.answer, 'cant_tell');
  assert.deepEqual(recorded(), good);
  fresh({ day: 0 });
  const played = await watch();
  assert.deepEqual([played.s.steps[0].event, played.card.answer, names(played.s.steps).filter((e) => e === 'letter_read').length], ['recorded', 'not_owed', 1]);
  fresh();
});

test('a second look: both are paid for today, only the one that counted is kept to play back, and a bad ending never takes its place', async () => {
  const badly = (times: number, cost: number) => {
    let put = 0;
    return async (q: Parameters<typeof house.ask>[0]) => (q.job === 'propose' && put++ < times
      ? says('', [{ id: 'put', name: 'propose', args: { answer: 'owed', reason: null, proof_paper_id: 10056, pointer: { paper_id: 10056 }, quote: 'x', clues: [], what_to_check: '' } }], cost) : { ...await house.ask(q), cost });
  };
  const watch = async () => {
    const a = await browser();
    const id = await a.letter('water');
    const s = a.watch(id);
    await s.ended;
    return { s, card: (await a.ask('GET', `/api/cases/${id}`)).body };
  };
  const recorded = () => db.prepare("SELECT run_at, said FROM recordings WHERE sample = 'water'").get() as { run_at: number; said: string };
  db.prepare("DELETE FROM recordings WHERE sample = 'water'").run();
  const before = spentToday(db);
  fresh({ ask: badly(3, 0.001) });
  const one = await watch();
  assert.equal(one.card.answer, 'owed');
  assert.equal(names(one.s.steps).filter((e) => e === 'verdict').length, 1);
  const jobs = (JSON.parse(recorded().said) as { job: string; calls: { args: { proof_paper_id?: number } }[] }[]);
  assert.deepEqual([jobs[0].job, jobs.some((t) => t.calls.some((c) => c.args.proof_paper_id === 10056))], ['read', false]);
  assert.ok(Math.abs(spentToday(db) - before - 0.001 * (jobs.length + 3)) < 1e-9, 'the three bad tries are paid for too');

  const good = recorded();
  fresh({ ask: badly(Infinity, 0.001) });
  const two = await watch();
  assert.deepEqual([two.card.answer, two.card.words], ['cant_tell', 'I could not copy the proof exactly. Look through his papers yourself.']);
  assert.deepEqual(recorded(), good);

  fresh({ day: 0.0001 });
  const three = await watch();
  assert.deepEqual([three.s.steps[0].event, three.card.answer], ['recorded', 'owed']);
  fresh();
});

test("the models' account is empty: a sample letter plays back at once, and nothing more is asked", async () => {
  fresh();
  const a = await browser();
  await a.watch(await a.letter('pinefield')).ended;
  let asked = 0;
  fresh({ ask: async () => { asked++; throw new NoCredit('the model answered 402'); } });
  for (let i = 0; i < 2; i++) {
    const b = await browser();
    const id = await b.letter('pinefield');
    const s = b.watch(id);
    await s.ended;
    assert.ok(s.steps.some((x) => x.event === 'recorded'));
    assert.equal(s.steps.at(-1)!.event, 'reply_ready');
    assert.equal((await b.ask('GET', `/api/cases/${id}`)).body.answer, 'not_owed');
  }
  assert.equal(asked, 1);
  assert.equal(digs.canStart(null), false, 'her own letters wait');
  fresh();
});

test('a run that was stopped after the letter was read is not kept to play back, and one that was can still be', async () => {
  fresh();
  db.prepare('DELETE FROM recordings').run();
  const halfway = async () => {
    const a = await browser();
    const id = await a.letter('pinefield');
    house.setPace(60);
    const s = a.watch(id);
    while (!s.steps.some((x) => x.event === 'letter_read')) await new Promise((ok) => setTimeout(ok, 20));
    await a.ask('POST', `/api/cases/${id}/stop`);
    await s.ended;
    house.setPace(0);
    return { a, id };
  };
  const one = await halfway();
  await one.a.watch(one.id).ended;
  assert.equal((await one.a.ask('GET', `/api/cases/${one.id}`)).body.answer, 'not_owed');
  assert.equal(db.prepare('SELECT count(*) AS n FROM recordings').get()!.n, 0);

  const two = await halfway();
  const whole = await browser();
  await whole.watch(await whole.letter('pinefield')).ended;
  fresh({ day: 0.1 });
  const s = two.a.watch(two.id);
  await s.ended;
  assert.deepEqual([s.steps[0].event, s.steps.at(-1)!.event], ['recorded', 'reply_ready']);
  fresh();
});

test('the day keeps its count when a visit is cleared away', async () => {
  const spent = () => (db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'spent'").get() as { n: number }).n;
  const a = await browser();
  const before = spent();
  await a.watch(await a.letter('water')).ended;
  assert.equal(spent(), before + 1);
  await a.ask('DELETE', '/api/visit').catch(() => {});
  assert.equal(spent(), before + 1);
  assert.ok(existsSync(pictureOf(dataDir, db.prepare("SELECT * FROM papers WHERE name = 'water.jpg' AND visit_id = ?").get(FAMILY) as PaperRow, 1)), 'the lasting copy stays');
});

test('no model means resting, never an answer', async () => {
  fresh({ ask: null });
  db.prepare('DELETE FROM recordings').run();
  const a = await browser();
  assert.equal((await a.ask('POST', '/api/letters', { sample: 'water' })).body.error, 'resting');
  fresh();
});

test('the reader is waited for when busy, tried twice when away, and a bad file is only a bad file', async () => {
  const codes = [429, 429, 200, 504, 500, 500];
  const door = createServer((req, res) => { req.resume(); const code = codes.shift()!; res.writeHead(code); res.end(code === 200 ? '{"how":"locked"}' : ''); });
  await new Promise<void>((ok) => door.listen(0, '127.0.0.1', ok));
  const read = readerAt(`http://127.0.0.1:${(door.address() as AddressInfo).port}`, 0.01);
  assert.equal((await read(Buffer.from('x'), 'a.doc', 1)).how, 'locked');
  assert.equal((await read(Buffer.from('x'), 'a.doc', 1)).how, 'unopened');
  await assert.rejects(read(Buffer.from('x'), 'a.doc', 1), ReaderAway);
  door.close();
  door.closeAllConnections();
  await assert.rejects(read(Buffer.from('x'), 'a.doc', 1), ReaderAway);
  assert.ok(config.reader_busy_tries > 1);
});
