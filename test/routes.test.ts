import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { openCase } from '../src/home/cases.ts';
import { FAMILY, logLine, openDb } from '../src/home/db.ts';
import { tidyAfterSleep } from '../src/home/main.ts';
import { startDigs } from '../src/home/digs.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { judgedLetter, madeUpMail } from './desk.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'routes-'));
const db = openDb(dataDir);
const mail = madeUpMail();
const server = serve({ db, dataDir, post: startPost({ db, dataDir, mailer: mail.mailer }), blackOut: null, digs: startDigs({ db, dataDir, ask: null }), pageDir: join(import.meta.dirname, '../page') });
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => server.close());
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

type Reply = { code: number; body: any; cookie: string };
function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Reply> {
  return new Promise((ok, no) => {
    const req = request(`http://${host}${path}`, { method, headers }, async (res) => {
      const text = Buffer.concat(await res.toArray()).toString();
      const isJson = res.headers['content-type'] === 'application/json';
      ok({ code: res.statusCode!, body: isJson ? JSON.parse(text) : text, cookie: String(res.headers['set-cookie'] ?? '') });
    });
    req.on('error', no).end(body === undefined ? undefined : JSON.stringify(body));
  });
}

let caller = 0;
async function browser() {
  const { cookie } = await call('GET', '/', { 'x-forwarded-for': `10.0.0.${++caller}` });
  const pair = cookie.split(';')[0];
  return { cookie, id: pair.split('=')[1], ask: (method: string, path: string, more = {}, body?: unknown) => call(method, path, { cookie: pair, origin: `http://${host}`, ...more }, body) };
}

test('two browsers never see each other, and both can read the lasting pile', async () => {
  const [a, b] = [await browser(), await browser()];
  const mine = openCase(db, FAMILY, a.id);
  const lasting = openCase(db, FAMILY, FAMILY);

  assert.equal((await a.ask('GET', `/api/cases/${mine}`)).body.mine, true);
  assert.equal((await b.ask('GET', `/api/cases/${mine}`)).code, 404);
  assert.deepEqual((await b.ask('GET', '/api/cases')).body.cases, []);
  assert.equal((await b.ask('GET', '/api/cases')).body.lasting[0].id, lasting);
  assert.equal((await b.ask('GET', `/api/cases/${lasting}`)).body.mine, false);

  assert.equal((await b.ask('DELETE', '/api/visit')).body, 'deleted');
  assert.equal((await b.ask('GET', '/api/cases')).code, 404);
  assert.equal((await a.ask('GET', `/api/cases/${mine}`)).code, 200);
});

test('the visit cookie is out of reach of page script and is not made twice', async () => {
  const a = await browser();
  assert.match(a.cookie, /HttpOnly/);
  assert.match(a.cookie, /SameSite=Lax/);
  assert.equal((await a.ask('GET', '/')).cookie, '');
});

test('another site cannot make her browser change anything', async () => {
  const a = await browser();
  assert.equal((await a.ask('DELETE', '/api/visit', { origin: 'https://elsewhere.example' })).code, 400);
  assert.equal((await call('DELETE', '/api/visit', { cookie: a.cookie.split(';')[0] })).code, 400);
  assert.equal((await a.ask('GET', '/api/cases')).code, 200);
});

test('one address can only start so many visits an hour, and cannot fake its address', async () => {
  for (let i = 0; i < config.visits_per_address_per_hour; i++) assert.equal((await call('GET', '/', { 'x-forwarded-for': `9.9.9.${i}, 10.9.9.9` })).code, 200);
  assert.equal((await call('GET', '/', { 'x-forwarded-for': '1.1.1.1, 10.9.9.9' })).code, 429);
});

test('only page files are served', async () => {
  for (const path of ['/page/../package.json', '/page/%2e%2e/package.json', '/package.json', '/page/', '/data/home.sqlite', '/api/nothing']) assert.equal((await call('GET', path)).code, 404, path);
});

test('the public log shows public lines only', async () => {
  const a = await browser();
  logLine(db, { kind: 'check', text: 'The account matches', public: true });
  logLine(db, { kind: 'wake', text: 'Woke up', public: true });
  logLine(db, { kind: 'search', text: 'private words', public: false });
  assert.deepEqual((await a.ask('GET', '/api/log')).body.lines.map((l: { text: string }) => l.text), ['Woke up', 'The account matches']);
  assert.equal((await a.ask('GET', '/api/log?checks=1')).body.lines.length, 1);
});

test('half-done work goes back to the start after a sleep', async () => {
  const id = openCase(db, FAMILY, FAMILY);
  db.prepare("UPDATE cases SET state = 'digging' WHERE id = ?").run(id);
  db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, added) VALUES ('family', 'family', 'x', 'x', 1, 'reading', 'paper', 0)").run();
  db.prepare("INSERT INTO jobs(kind, state, started, trigger) VALUES ('daily', 'running', 0, 'cron')").run();
  tidyAfterSleep(db);
  assert.equal(db.prepare('SELECT state FROM cases WHERE id = ?').get(id)!.state, 'new');
  assert.equal(db.prepare('SELECT state FROM papers').get()!.state, 'waiting');
  assert.equal(db.prepare('SELECT state FROM jobs').get()!.state, 'cut_short');
});

const tokenOf = async (b: Awaited<ReturnType<typeof browser>>, case_id: number) => (await b.ask('GET', `/api/cases/${case_id}`)).body.token as string;

test('changing the words: a new token each time, and the other tab must read it again', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id, reply: id } = judgedLetter(db, a.id);
  const old = await tokenOf(a, case_id);
  const changed = await a.ask('PUT', `/api/replies/${id}`, {}, { body: 'Nothing is owed. Please confirm.' });
  assert.equal(changed.code, 200);
  assert.notEqual(changed.body.token, old);
  assert.equal((await a.ask('POST', `/api/replies/${id}/approve`, {}, { token: old })).code, 409);
  assert.equal((await a.ask('PUT', `/api/replies/${id}`, {}, { body: 'Other words.', token: old })).code, 409);
  assert.equal((await b.ask('PUT', `/api/replies/${id}`, {}, { body: 'Mine now.' })).code, 404);
  for (const bad of [{ body: ' ' }, { body: 'x'.repeat(config.reply_max_chars + 1) }, { boxes: [[0, 0, 1, 1]] }]) assert.equal((await a.ask('PUT', `/api/replies/${id}`, {}, bad)).code, 400);
  assert.equal(mail.box.length, 0);
});

test('saying yes: once is enough, and only her own reply', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id, reply: id } = judgedLetter(db, a.id);
  const token = await tokenOf(a, case_id);
  assert.equal((await b.ask('POST', `/api/replies/${id}/approve`, {}, { token })).code, 404);
  assert.equal((await a.ask('POST', `/api/replies/${id}/approve`, {}, {})).code, 409);
  const taps = await Promise.all(Array.from({ length: 20 }, () => a.ask('POST', `/api/replies/${id}/approve`, {}, { token })));
  for (const t of taps) assert.deepEqual([t.code, t.body], [200, { state: 'waiting' }]);
  assert.equal(mail.box.length, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM approvals WHERE reply_id = ?').get(id)!.n, 1);
  const card = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.equal(card.inbox[0].body, 'Nothing is owed on account PF-20417.');
  assert.equal(card.token, null);
  assert.equal((await a.ask('PUT', `/api/replies/${id}`, {}, { body: 'Too late.' })).code, 409);
});

test('posting it herself: printed first, then posted, and only her own', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id, reply: id } = judgedLetter(db, a.id, null);
  assert.equal((await a.ask('POST', `/api/replies/${id}/posted`)).code, 409);
  assert.equal((await a.ask('POST', `/api/replies/${id}/approve`, {}, { token: await tokenOf(a, case_id) })).body.state, 'to_print');
  assert.equal((await b.ask('POST', `/api/replies/${id}/posted`)).code, 404);
  assert.equal((await b.ask('GET', `/api/replies/${id}/picture`)).code, 404);
  assert.equal((await a.ask('POST', `/api/replies/${id}/posted`)).body.state, 'waiting');
  assert.equal((await a.ask('POST', `/api/replies/${id}/posted`)).code, 409);
});

test('no answer holds a token except the one for her own yes', async () => {
  const a = await browser();
  const { case_id } = judgedLetter(db, a.id);
  const token = await tokenOf(a, case_id);
  for (const path of ['/', '/api/cases', '/api/log', '/api/papers']) assert.ok(!JSON.stringify((await a.ask('GET', path)).body).includes(token), path);
  const { token: _, ...rest } = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.doesNotMatch(JSON.stringify(rest), /token|full_hash/);
});
