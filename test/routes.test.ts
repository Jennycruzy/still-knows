import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { openCase } from '../src/home/cases.ts';
import { FAMILY, logLine, openDb } from '../src/home/db.ts';
import { soundOf } from '../src/home/intake.ts';
import { tidyAfterSleep } from '../src/home/main.ts';
import { startDigs } from '../src/home/digs.ts';
import { serve } from '../src/home/routes.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import { startPost, COMPANY_BOX } from '../src/home/send.ts';
import { speechFrom } from '../src/home/sound.ts';
import { shelve } from './shelf.ts';
import { companyModel, judgedLetter, localMail } from './desk.ts';
import { tempDir } from './tmp.ts';

const dataDir = tempDir('routes-');
const db = openDb(dataDir);
const mail = localMail();
const spoken: string[] = [];
let heardNow = { words: [] as { text: string; ms_start: number; ms_end: number }[], seconds: 1 };
const listened: Buffer[] = [];
const voice = { listen: async (sound: Buffer) => (listened.push(sound), heardNow), speak: async (text: string) => (spoken.push(text), Buffer.from(`sound of ${text}`)) };
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask: companyModel });
const company = startCompany({ db, mailer: { ...mail.mailer, send: async (m) => (mail.write(m.to, m.body), { id: 'played' }) }, inbox: COMPANY_BOX });
const site = { db, dataDir, post, company, day: { db, dataDir, ask: companyModel, post, room }, speech: speechFrom(db, dataDir, voice, 120, 4), blackOut: null, digs: startDigs({ db, dataDir, ask: null }), pageDir: join(import.meta.dirname, '../page') };
const server = serve(site);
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
    req.on('error', no).end(body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body));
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

test('the lasting pile is looked after from its own seat, and a visitor can change nothing in it', async () => {
  const seat = serve({ ...site, seat: FAMILY });
  await new Promise<void>((ok) => seat.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(seat.address() as AddressInfo).port}`;
  const there = (method: string, path: string, body?: unknown) => fetch(at + path, { method, headers: { origin: at }, body: body && JSON.stringify(body) });
  const id = openCase(db, FAMILY, FAMILY);
  db.prepare("UPDATE cases SET state = 'waiting' WHERE id = ?").run(id);
  const visitor = await browser();
  for (const path of ['later', 'dealt', 'company']) assert.equal((await visitor.ask('POST', `/api/cases/${id}/${path}`, {}, { what: 'ignore' })).code, 404);

  const { cases, lasting } = await (await there('GET', '/api/cases')).json();
  assert.ok(cases.some((c: { id: number }) => c.id === id) && !lasting.length);
  const seen = await (await there('GET', `/api/cases/${id}`)).json();
  assert.deepEqual([seen.mine, seen.later], [true, false]);
  assert.equal((await there('POST', `/api/cases/${id}/later`)).status, 409, 'only the real clock moves it on');
  assert.equal((await there('DELETE', '/api/visit')).status, 409);
  assert.equal((await there('GET', '/')).headers.get('set-cookie'), null);
  seat.close();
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

test('one address can only start so many visits an hour, and cannot lie about its address', async () => {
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

function voiceNote(visit_id: string) {
  const id = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, how, pages, role, added, doc_date) VALUES (?, ?, 'note', 'note.wav', 1, 'done', 'speech', 1, 'paper', 0, '2009-11-03')").run(visit_id, visit_id).lastInsertRowid);
  const says = ['So it is.', 'I have told Pinefield I am finished with it.'];
  let at = 0;
  for (const [i, text] of says.entries()) {
    db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, ms_start, ms_end, text) VALUES (?,1,?,?,?,?,?)').run(id, at, at + text.length, i * 1500, i * 1500 + 1000, text);
    at += text.length + 1;
  }
  db.prepare("INSERT INTO pages(paper_id, page, lines, picture) VALUES (?, 1, '[]', 0)").run(id);
  const path = soundOf(dataDir, { visit_id, sha256: 'note' });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '0123456789');
  return id;
}

test('an old voice note plays only for the visit that may hear it, from any point', async () => {
  const [a, b] = [await browser(), await browser()];
  const id = voiceNote(a.id);
  const sound = (range?: string, who = a) => who.ask('GET', `/api/papers/${id}/sound`, range ? { range } : {});
  assert.deepEqual([(await sound()).code, (await sound()).body], [200, '0123456789']);
  for (const [range, part] of [['bytes=0-3', '0123'], ['bytes=7-', '789'], ['bytes=-2', '89'], ['bytes=4-99', '456789']]) assert.deepEqual([(await sound(range)).code, (await sound(range)).body], [206, part]);
  assert.equal((await sound('bytes=10-')).code, 416);
  assert.equal((await sound(undefined, b)).code, 404);
});

test('a clue he spoke is shown with the moment he says it', async () => {
  const a = await browser();
  const { case_id } = judgedLetter(db, a.id);
  const id = voiceNote(a.id);
  const quote = 'told Pinefield I am finished with it.';
  db.prepare("INSERT INTO proposals(letter_id, answer, clues) SELECT id, 'cant_tell', ? FROM letters WHERE case_id = ?").run(JSON.stringify([{ paper_id: id, pointer: {}, quote }, { paper_id: id, pointer: {}, quote: 'words he never said' }]), case_id);
  db.prepare("INSERT INTO checks(proposal_id, check_id, passed, detail, at) SELECT max(id), 'letter_read', 1, '', 0 FROM proposals").run();
  const { heard } = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual(heard.map((n: any) => [n.paper_id, n.says, n.ms_start, n.sample]), [[id, quote, 1500, false]]);
});

test('only our own answer or reply is read out, and only so much in a day', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id, reply: reply_id } = judgedLetter(db, a.id);
  const say = (what: unknown, who = a) => who.ask('POST', '/api/speech', {}, what);
  assert.deepEqual([(await say({ reply_id })).code, (await say({ reply_id })).body], [200, 'sound of Nothing is owed on account PF-20417.']);
  assert.equal(db.prepare("SELECT count(*) AS n FROM log WHERE case_id = ? AND kind = 'helped' AND text = 'aloud'").get(case_id)!.n, 1, 'so the page may name the voice');
  assert.match((await say({ case_id })).body, /^sound of Not owed\./);
  assert.equal(spoken.length, 2, 'the same words are bought once');
  assert.equal((await say({ reply_id }, b)).code, 404);
  for (const bad of [{ text: 'Say this.' }, { reply_id, text: 'Say this.' }, { reply_id: 'x' }, {}]) assert.equal((await say(bad)).code, 400);
  const other = judgedLetter(db, b.id);
  const long = 'Nothing is owed. '.repeat(8);
  assert.equal((await b.ask('PUT', `/api/replies/${other.reply}`, {}, { body: long })).code, 200);
  assert.equal((await say({ reply_id: other.reply }, b)).code, 503);
  assert.equal(spoken.length, 2);
});

test('the answer is read out in the language she chose, from the same words the page shows, whole or not at all', async () => {
  const a = await browser();
  const { case_id, reply: reply_id } = judgedLetter(db, a.id);
  const say = (what: unknown) => a.ask('POST', '/api/speech', {}, what);
  const told: string[] = [];
  let theirs: Record<string, string> = {};
  const own = serve({ ...site, inWords: async () => theirs, speech: speechFrom(db, tempDir('aloud-'), voice, 200, 4, async (text, lang) => (told.push(`${lang} ${text}`), Buffer.from(`${lang} ${text}`))) });
  await new Promise<void>((ok) => own.listen(0, '127.0.0.1', ok));
  const at = (own.address() as AddressInfo).port;
  const sayThere = async (what: unknown) => { const r = await fetch(`http://127.0.0.1:${at}/api/speech`, { method: 'POST', headers: { cookie: a.cookie.split(';')[0], origin: `http://127.0.0.1:${at}` }, body: JSON.stringify(what) }); return { code: r.status, body: await r.text() }; };
  try {
    const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(case_id);
    db.prepare("UPDATE replies SET body = 'Please confirm in writing that nothing is owed.' WHERE id = ?").run(reply_id);
    assert.deepEqual(await sayThere({ reply_id, in: 'es' }), { code: 200, body: 'es Por favor, confirmen por escrito que no se debe nada.' });
    assert.equal((await sayThere({ reply_id, in: 'es' })).code, 200);
    assert.equal(told.length, 1, 'the same words are bought once');
    db.prepare("UPDATE replies SET body = 'Kindly leave him be.' WHERE id = ?").run(reply_id);
    assert.equal((await sayThere({ reply_id, in: 'de' })).code, 409);
    theirs = { 'Kindly leave him be.': 'Bitte lassen Sie ihn in Ruhe.' };
    assert.equal((await sayThere({ reply_id, in: 'de' })).body, 'de Bitte lassen Sie ihn in Ruhe.');
    for (const bad of ['en', 'pt', 'ES', '', 7, ['es']]) assert.equal((await sayThere({ reply_id, in: bad })).code, 400);
    assert.equal(told.length, 2);
    theirs = { 'Kindly leave him be.': 'x'.repeat(200) };
    assert.equal((await sayThere({ reply_id, in: 'fr' })).code, 503, 'and no more in a day than in English');
    assert.deepEqual(db.prepare('SELECT * FROM cases WHERE id = ?').get(case_id), row);
  } finally {
    own.close();
  }
  assert.equal((await say({ reply_id, in: 'es' })).code, 409);
  // Another visitor's letter stays out of reach in every language.
  const b = await browser();
  assert.equal((await a.ask('GET', `/api/cases/${case_id}/in/es`)).code, 200);
  assert.equal((await b.ask('GET', `/api/cases/${case_id}/in/es`)).code, 404);
  assert.equal((await a.ask('GET', `/api/cases/${case_id}/in/pt`)).code, 404);
});

test('a spoken question comes back as words to mend, and the sound is not kept', async () => {
  const a = await browser();
  const say = (sound: Buffer) => a.ask('POST', '/api/speech/ask', {}, sound);
  heardNow = { words: ['Did', 'he', 'cancel?'].map((text, i) => ({ text, ms_start: i, ms_end: i + 1 })), seconds: 2 };
  assert.deepEqual([(await say(Buffer.from('her voice'))).body, String(listened.at(-1))], [{ words: 'Did he cancel?' }, 'her voice']);
  assert.equal((await say(Buffer.alloc(0))).code, 400);
  assert.equal((await say(Buffer.alloc(2_000_001))).code, 413);
  assert.equal(listened.length, 1);
  heardNow = { words: [], seconds: 2 };
  assert.equal((await say(Buffer.from('a cough'))).code, 400);
  heardNow = { words: [{ text: 'On', ms_start: 0, ms_end: 1 }], seconds: 61 };
  assert.equal((await say(Buffer.from('a long story'))).code, 400);
  heardNow = { words: [{ text: 'Yes.', ms_start: 0, ms_end: 1 }], seconds: 1 };
  assert.equal((await say(Buffer.from('fourth'))).code, 200);
  const last = await say(Buffer.from('one too many today'));
  assert.deepEqual([last.code, last.body.error, listened.length], [503, 'resting', 4]);
});

test('a question finds his own words and nobody else\'s, and is never answered with a stamp', async () => {
  const [a, b] = [await browser(), await browser()];
  const put = (who: string, name: string, text: string, role = 'paper') => shelve(db, { name, text, role, archive: who === FAMILY ? FAMILY : who, visit: who });
  const letter = put(FAMILY, 'rowing club.doc', 'Dear Secretary:\nPlease end my rowing club membership.\nWalter Pruett');
  put(FAMILY, 'rowing demand.jpg', 'You owe the rowing club $40.', 'demand');
  put(b.id, 'secret rowing.txt', 'My own rowing club papers.');
  db.prepare('INSERT INTO pages(paper_id, page, lines, picture) VALUES (?, 1, ?, 0)').run(letter, JSON.stringify([{ start: 0, end: 15, box: [0.1, 0.1, 0.5, 0.12] }, { start: 16, end: 53, box: [0.1, 0.2, 0.9, 0.22] }, { start: 54, end: 67, box: [0.1, 0.3, 0.5, 0.32] }]));
  const ask = (words: unknown, more = {}) => a.ask('POST', '/api/questions', {}, { words, ...more });
  const { body } = await ask('Did he end the rowing club?');
  assert.deepEqual(body.papers.map((p: any) => [p.paper_id, p.says, p.voice, p.marks.length]), [[letter, 'Please end my rowing club membership.', false, 1]]);
  assert.deepEqual(Object.keys(body), ['papers', 'only_bill']);
  for (const year of [2008, 2012, 2010]) {
    const text = `The roof cover costs $${year - 1600}.50, 1 May ${year} to 30 April ${year + 1}.`;
    const id = shelve(db, { name: `roof ${year}.txt`, text, date: `${year}-04-20` });
    db.prepare('INSERT INTO pages(paper_id, page, lines, picture) VALUES (?, 1, ?, 0)').run(id, JSON.stringify([{ start: 0, end: text.length, box: [0.1, 0.1, 0.9, 0.12] }]));
  }
  assert.deepEqual((await ask('Who does the roof cover?')).body.papers.map((p: any) => p.says), ['The roof cover costs $412.50, 1 May 2012 to 30 April 2013.'], 'the same bill year after year is shown once, the newest');
  assert.deepEqual((await ask('zeppelin')).body.papers, []);
  for (const bad of ['', '  ', 7, 'x'.repeat(401)]) assert.equal((await ask(bad)).code, 400);
  assert.equal((await ask('rowing', { archive_id: b.id })).code, 400);
});

test('a visitor can play the company and run the daily job early, for a letter of theirs that is waiting, and nothing else', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id } = judgedLetter(db, a.id);
  db.prepare("UPDATE letters SET account = 'PF-20417', period_start = '2010-01-01', period_end = '2010-03-31' WHERE case_id = ?").run(case_id);
  const at = `/api/cases/${case_id}`;
  assert.deepEqual([(await a.ask('GET', at)).body.plays, (await a.ask('GET', at)).body.later], [[], false]);
  assert.equal((await a.ask('POST', `${at}/company`, {}, { what: 'mistake' })).code, 409);
  assert.equal((await a.ask('POST', `${at}/later`)).code, 409);

  const ready = (await a.ask('GET', at)).body;
  assert.equal((await a.ask('POST', `/api/replies/${ready.reply.id}/approve`, {}, { token: ready.token })).body.state, 'waiting');
  const card = (await a.ask('GET', at)).body;
  assert.deepEqual([card.plays, card.later], [['ignore', 'looking', 'mistake'], true]);

  for (const body of [{}, { what: 'pay' }, { what: 'mistake', body: 'my own words' }]) assert.equal((await a.ask('POST', `${at}/company`, {}, body)).code, 400);
  for (const path of ['company', 'later']) assert.equal((await b.ask('POST', `${at}/${path}`, {}, { what: 'ignore' })).code, 404);
  assert.equal((await a.ask('POST', `${at}/later`, { origin: 'https://elsewhere.example' })).code, 400);

  assert.deepEqual((await a.ask('POST', `${at}/company`, {}, { what: 'ignore' })).body, { state: 'waiting', played: 'ignore' });
  assert.equal((await a.ask('POST', `${at}/later`)).body.state, 'chase_ready');
  const chase = (await a.ask('GET', at)).body;
  assert.deepEqual([chase.reply.kind, chase.plays, chase.later], ['chase', [], false]);
  assert.equal((await a.ask('POST', `${at}/later`)).code, 409);
  assert.equal((await a.ask('POST', `/api/replies/${chase.reply.id}/approve`, {}, { token: chase.token })).body.state, 'waiting');
  assert.equal((await a.ask('POST', `${at}/company`, {}, { what: 'mistake' })).code, 200);
  await room.poll();
  const done = (await a.ask('GET', at)).body;
  assert.deepEqual([done.state, done.messages.at(-1).class], ['closed', 'answered']);
});

test('two letters can be put together by the one they came to, and only then', async () => {
  const [a, b] = [await browser(), await browser()];
  const [one, two, theirs] = [judgedLetter(db, a.id), judgedLetter(db, a.id), judgedLetter(db, b.id)];
  const card = (await a.ask('GET', `/api/cases/${two.case_id}`)).body;
  assert.equal(card.might_belong.case_id, one.case_id);
  const join = (who: typeof a, body: unknown) => who.ask('POST', `/api/cases/${two.case_id}/join`, {}, body);
  assert.equal((await join(b, { case_id: theirs.case_id })).code, 404);
  assert.equal((await join(a, { case_id: theirs.case_id })).code, 404);
  assert.equal((await join(a, { case_id: 'one' })).code, 400);
  assert.equal((await join(a, { case_id: two.case_id })).code, 409);
  assert.equal((await join(a, { case_id: one.case_id })).body.case_id, two.case_id);
  assert.deepEqual((await a.ask('GET', `/api/cases/${two.case_id}`)).body.earlier.map((l: { case_id: number }) => l.case_id), [one.case_id]);
  const pile = (await a.ask('GET', '/api/cases')).body.cases as { id: number; matter: number }[];
  assert.deepEqual(pile.map((c) => [c.id, c.matter]), [[two.case_id, one.case_id], [one.case_id, one.case_id]]);
});
