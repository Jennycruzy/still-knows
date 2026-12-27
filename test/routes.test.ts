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

const dataDir = mkdtempSync(join(tmpdir(), 'routes-'));
const db = openDb(dataDir);
const server = serve({ db, dataDir, digs: startDigs({ db, dataDir, ask: null }), pageDir: join(import.meta.dirname, '../page') });
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => server.close());
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

type Reply = { code: number; body: any; cookie: string };
function call(method: string, path: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((ok, no) => {
    const req = request(`http://${host}${path}`, { method, headers }, async (res) => {
      const text = Buffer.concat(await res.toArray()).toString();
      const isJson = res.headers['content-type'] === 'application/json';
      ok({ code: res.statusCode!, body: isJson ? JSON.parse(text) : text, cookie: String(res.headers['set-cookie'] ?? '') });
    });
    req.on('error', no).end();
  });
}

let caller = 0;
async function browser() {
  const { cookie } = await call('GET', '/', { 'x-forwarded-for': `10.0.0.${++caller}` });
  const pair = cookie.split(';')[0];
  return { cookie, id: pair.split('=')[1], ask: (method: string, path: string, more = {}) => call(method, path, { cookie: pair, origin: `http://${host}`, ...more }) };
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
