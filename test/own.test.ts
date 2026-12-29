import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import type { Ask } from '../src/connectors/model.ts';
import type { Meaning, Near } from '../src/connectors/pinecone.ts';
import { openCase } from '../src/home/cases.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting, shelveFamily } from '../src/home/intake.ts';
import { tidyAfterSleep } from '../src/home/main.ts';
import { startMailroom } from '../src/home/mail.ts';
import { clearSpaces, placeNew, spaceOf } from '../src/home/meaning.ts';
import { startCompany } from '../src/home/play_company.ts';
import { unzipAt, type ReadFile } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { startPost, COMPANY_BOX } from '../src/home/send.ts';
import { unzip, ZipRefused } from '../src/reader/zip.ts';
import { companyModel, emptyHanded, letterText, localMail, plainBlackOut, plainReader, sampleModel, takesWords } from './desk.ts';
import { pointAt, readAs, says } from './letters.ts';
import { makeZip } from './make.ts';
import { tempDir } from './tmp.ts';

// A visitor's own letter and own files, from the browser's side of the door.

const dataDir = tempDir('own-');
const db = openDb(dataDir);
shelveFamily(db, dataDir, join(import.meta.dirname, '../fixtures'));
await readWaiting(db, dataDir, plainReader);

// The plain reader takes the bytes as the words of a photo. Walter's own papers it knows by name.
const opened: { name: string; wipe?: boolean; sound?: number }[] = [];
let readerIs: 'there' | 'slow' = 'there';
const reads: ReadFile = async (bytes, name, pages, more) => {
  opened.push({ name, wipe: more?.wipe || !!more?.stay, sound: more?.sound_seconds });
  if (readerIs === 'slow') await new Promise((ok) => setTimeout(ok, 60));
  return takesWords(bytes, name, pages);
};
let reading: Promise<unknown> = Promise.resolve();
const read = () => (reading = reading.then(() => readWaiting(db, dataDir, reads)));

const spaces = new Map<string, string[]>();
const meaning: Meaning = {
  async put(space, pieces) { spaces.set(space, [...(spaces.get(space) ?? []), ...pieces.map((p) => p.text)]); },
  async near(_, texts) { return texts.map((): Near[] => []); },
  async spaces() { return [...spaces.keys()]; },
  async empty(space) { spaces.delete(space); },
};

let model: Ask = async () => { throw new Error('nobody asked for this'); };
const ask: Ask = (q) => (q.job === 'small' ? companyModel(q) : model(q));
// A zip whose names come back from the other machine just as they were.
const TURNED = Buffer.from('names left as they were');
const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
const company = startCompany({ db, mailer: mail.mailer, inbox: COMPANY_BOX });
const server = serve({
  db, dataDir, post, digs, company, speech: null, blackOut: plainBlackOut, meaning, day: { db, dataDir, ask, post, room }, pageDir: join(import.meta.dirname, '../page'),
  read, cleared: () => void clearSpaces(db, meaning),
  unzip: async (bytes) => {
    if (bytes.equals(TURNED)) return { files: [{ name: 'bill\u202egpj.exe', bytes: Buffer.from('a name that reads backwards') }] };
    try {
      return { files: unzip(bytes, { files: config.zip_files, bytes: config.zip_unpacked_mb * 1e6 }) };
    } catch (e) {
      if (e instanceof ZipRefused) return { refused: e.message };
      throw e;
    }
  },
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => server.close());
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

function call(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ code: number; body: any; cookie: string }> {
  return new Promise((ok, no) => {
    const req = request(`http://${host}${path}`, { method, headers }, async (res) => {
      const text = Buffer.concat(await res.toArray()).toString();
      ok({ code: res.statusCode!, body: res.headers['content-type'] === 'application/json' ? JSON.parse(text) : text, cookie: String(res.headers['set-cookie'] ?? '') });
    });
    req.on('error', no).end(body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
}
let caller = 0;
async function browser() {
  const pair = (await call('GET', '/', { 'x-forwarded-for': `10.1.0.${++caller}` })).cookie.split(';')[0];
  const ask = (method: string, path: string, body?: unknown, more = {}) => call(method, path, { cookie: pair, origin: `http://${host}`, ...more }, body);
  const named = (name: string) => ({ 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' });
  return {
    id: pair.split('=')[1], ask,
    letter: (words: string, name = 'IMG_0001.jpg') => ask('POST', '/api/letters', Buffer.from(words), named(name)),
    paper: (words: string | Buffer, name: string, sha = createHash('sha256').update(words).digest('hex')) => ask('PUT', `/api/papers/${sha}`, Buffer.from(words), named(name)),
    zip: (bytes: Buffer, name = 'old computer.zip') => ask('POST', '/api/zips', bytes, named(name)),
  };
}
type Browser = Awaited<ReturnType<typeof browser>>;
const caseOf = async (who: Browser, sent: { body: any }) => (await reading, (await who.ask('GET', `/api/letters/${sent.body.paper_id}`)).body);
const publicLog = () => (db.prepare('SELECT text FROM log WHERE public = 1').all() as { text: string }[]).map((l) => l.text).join('\n');

const CANCEL = 'Pinefield Health Club\nPlease cancel my membership, account PF-20417, from 30 November 2009.\nWalter Pruett\n3 November 2009';
const LATER = 'Walter Pruett\n12 May 2011\nThe gate is mended and the seeds are in.';

test('two-browsers: his own files prove his own letter, and no other visit or sample ever meets them', async () => {
  const [a, b] = [await browser(), await browser()];
  assert.equal((await a.paper(CANCEL, 'old papers/cancel pinefield.doc')).body.state, 'stored');
  assert.equal((await a.paper(LATER, 'old papers/garden.txt')).body.state, 'stored');
  const sent = await a.letter(letterText('pinefield'));
  assert.equal(sent.code, 202);
  const { case_id } = await caseOf(a, sent);
  assert.equal((await b.ask('GET', `/api/letters/${sent.body.paper_id}`)).code, 404);
  assert.equal((await b.ask('GET', `/api/cases/${case_id}`)).code, 404);
  assert.equal((await b.ask('GET', '/api/papers')).body.mine, 0);
  assert.deepEqual([(await a.ask('GET', '/api/papers')).body.mine, (await a.ask('GET', '/api/papers')).body.waiting], [2, 0]);

  const mine = (name: string) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(a.id, name) as { id: number }).id;
  const his = sampleModel(db, mine, 'pinefield', case_id);
  const looked: string[] = [];
  model = async (q) => (looked.push(JSON.stringify(q.messages)), his.ask(q));
  await digs.alone(case_id, a.id);
  const card = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([card.failed_check, card.answer, card.reason, card.proof.name], [null, 'not_owed', 'cancelled', 'cancel pinefield.doc']);
  assert.match(card.reply.body, /The family, helping Walter Pruett with the post\.$/);
  // Walter's shelf holds the very same cancellation. This visit's search never went there.
  const walters = db.prepare("SELECT id FROM papers WHERE visit_id = 'family' AND name = 'cancel pinefield.doc'").get() as { id: number };
  assert.ok(!looked.some((m) => m.includes(`"paper_id":${walters.id},`) || m.includes(`paper_id\\":${walters.id},`)));

  // The sample letter of the same matter is a case of its own, on Walter's shelf.
  const sample = await a.ask('POST', '/api/letters', { sample: 'pinefield' }, { 'content-type': 'application/json' });
  assert.notEqual(sample.body.case_id, case_id);
  // The same photo again is the same letter.
  assert.equal((await caseOf(a, await a.letter(letterText('pinefield')))).case_id, case_id);
});

test('marker-string-gone: his files, his letter, the reply and their answer all go when she says so', async () => {
  const a = await browser();
  const marker = 'Zanthripple';
  assert.equal((await a.paper(CANCEL.replace('Walter Pruett', `Walter ${marker}`), `${marker} cancel pinefield.doc`)).code, 200);
  await a.zip(makeZip([{ name: `x/${marker}.txt`, bytes: Buffer.from(LATER.replace('Pruett', marker)) }]), `${marker}.zip`);
  const words = letterText('pinefield').replaceAll('Pruett', marker);
  const { case_id } = await caseOf(a, await a.letter(words, `${marker}.jpg`));
  await placeNew(db, meaning);
  assert.ok(spaces.has(spaceOf(a.id)));
  const his = sampleModel(db, () => (db.prepare("SELECT id FROM papers WHERE visit_id = ? AND name LIKE '%cancel%'").get(a.id) as { id: number }).id, 'pinefield', case_id);
  model = async (q) => {
    const said = await his.ask(q);
    return q.job === 'read' ? { ...said, text: said.text.replace('Pruett', marker) } : said;
  };
  await digs.alone(case_id, a.id);
  let card = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([card.failed_check, card.answer], [null, 'not_owed']);
  assert.match(card.reply.body, new RegExp(marker));

  // Her yes, and what the sample company says, all stay in the visit.
  const before = mail.box.length;
  const put = await a.ask('PUT', `/api/replies/${card.reply.id}`, {});
  assert.equal((await a.ask('POST', `/api/replies/${card.reply.id}/approve`, { token: put.body.token })).code, 200);
  model = companyModel;
  assert.equal((await a.ask('POST', `/api/cases/${case_id}/company`, { what: 'mistake' })).code, 200);
  await room.poll(case_id);
  card = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.equal(card.state, 'closed');
  assert.deepEqual([mail.box.length, mail.letters.length], [before, 0]);

  const log = publicLog();
  assert.ok(log.includes(`Visitor letter ${case_id}: not owed`));
  assert.ok(!log.includes(marker));
  for (const line of log.split('\n').filter((l) => l.startsWith(`Visitor letter ${case_id}:`))) assert.doesNotMatch(line, /PF|0417|Pinefield/);

  assert.equal((await a.ask('DELETE', '/api/visit')).body, 'deleted');
  await new Promise((ok) => setTimeout(ok, 10));
  assert.ok(!spaces.has(spaceOf(a.id)));
  for (const e of readdirSync(dataDir, { recursive: true, withFileTypes: true })) {
    assert.ok(!e.name.includes(marker) && !e.name.includes(a.id));
    if (e.isFile()) assert.ok(!readFileSync(join(e.parentPath, e.name)).toString('latin1').toLowerCase().includes(marker.toLowerCase()), e.name);
  }
  assert.equal(opened.findLast((o) => o.name === `${marker}.jpg`)?.wipe, true);
});

test('empty-first-letter-cant-tell, and company-cleared-second-letter: what they wrote is his next proof', async () => {
  const a = await browser();
  const first = letterText('pinefield');
  const { case_id } = await caseOf(a, await a.letter(first));
  model = emptyHanded(first, case_id);
  await digs.alone(case_id, a.id);
  let card = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([card.answer, card.first_ever, card.proof], ['cant_tell', true, null]);
  const next = openCase(db, a.id, a.id);
  assert.equal((await a.ask('GET', `/api/cases/${next}`)).body.first_ever, false, 'the second letter is not called the first');
  db.prepare('DELETE FROM cases WHERE id = ?').run(next);
  const put = await a.ask('PUT', `/api/replies/${card.reply.id}`, {});
  await a.ask('POST', `/api/replies/${card.reply.id}/approve`, { token: put.body.token });
  model = companyModel;
  await a.ask('POST', `/api/cases/${case_id}/company`, { what: 'mistake' });
  await room.poll(case_id);
  assert.equal((await a.ask('GET', `/api/cases/${case_id}`)).body.state, 'closed');

  const again = await caseOf(a, await a.letter(`${first}\nFINAL REMINDER`, 'IMG_0002.jpg'));
  assert.notEqual(again.case_id, case_id);
  const message = db.prepare("SELECT id FROM papers WHERE visit_id = ? AND role = 'company_message'").get(a.id) as { id: number };
  const text = (db.prepare('SELECT text FROM chunks WHERE paper_id = ? ORDER BY id').all(message.id) as { text: string }[]).map((c) => c.text).join('\n');
  const quote = /Nothing is owed for [^.]+\./.exec(text)![0];
  const l = readAs(first, 'Brindlemoth Accounts', 'Pinefield Health Club');
  const plain = emptyHanded(first, again.case_id);
  let told = false;
  model = async (q) => {
    if (q.job === 'read') return plain(q);
    if (q.job === 'doubt') return says(JSON.stringify({ author: 'company', author2: null, period: [l.period_start, l.period_end], end: null, doubt: 'no', paper: null, why: '' }));
    if (told) return says('', [{ id: 'd', name: 'draft_reply', args: { case_id: again.case_id, body: 'You told us in writing that nothing is owed for these months. Your message is attached. Please confirm in writing.' } }]);
    told = true;
    return says('', [{ id: 'p', name: 'propose', args: { answer: 'not_owed', reason: 'company_cleared', proof_paper_id: message.id, pointer: pointAt(db, message.id, quote), quote, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: null, clues: [], what_to_check: '' } }]);
  };
  await digs.alone(again.case_id, a.id);
  card = (await a.ask('GET', `/api/cases/${again.case_id}`)).body;
  assert.deepEqual([card.answer, card.reason, card.failed_check], ['not_owed', 'company_cleared', null]);
});

test('resume-upload-no-dupes: a folder chosen again goes on where it stopped', async () => {
  const a = await browser();
  const files = Array.from({ length: 6 }, (_, i) => [`paper number ${i}`, `Letters/2009/paper ${i}.txt`] as const);
  for (const [words, name] of files.slice(0, 3)) assert.equal((await a.paper(words, name)).body.state, 'stored');
  const states = [];
  for (const [words, name] of files) states.push((await a.paper(words, name)).body.state);
  assert.deepEqual(states, ['skipped', 'skipped', 'skipped', 'stored', 'stored', 'stored']);
  const inZip = await a.zip(makeZip([...files.slice(4).map(([words, name]) => ({ name, bytes: Buffer.from(words) })), { name: 'New/new.txt', bytes: Buffer.from('new one') }, { name: 'Thumbs.db', bytes: Buffer.from('x') }]));
  assert.deepEqual(inZip.body.files.map((f: { state: string }) => f.state), ['skipped', 'skipped', 'stored']);
  await reading;
  const rows = db.prepare('SELECT folder, name, state FROM papers WHERE visit_id = ? ORDER BY id').all(a.id) as { folder: string; name: string; state: string }[];
  assert.deepEqual([rows.length, new Set(rows.map((r) => r.state)).size], [7, 1]);
  assert.deepEqual({ ...rows[0] }, { folder: 'brought in/Letters/2009', name: 'paper 0.txt', state: 'done' });
});

test('sleep-mid-intake: what was half read is read again, and nothing is counted twice', async () => {
  const a = await browser();
  for (let i = 0; i < 5; i++) await a.paper(`sleepy paper ${i}`, `s${i}.txt`);
  await reading;
  // The machine stopped in the middle of two of them, and is started again.
  db.prepare("UPDATE papers SET state = 'reading' WHERE visit_id = ? AND name IN ('s3.txt','s4.txt')").run(a.id);
  db.prepare("DELETE FROM chunks WHERE paper_id IN (SELECT id FROM papers WHERE visit_id = ? AND name IN ('s3.txt','s4.txt'))").run(a.id);
  tidyAfterSleep(db);
  await read();
  const seen = db.prepare("SELECT p.state, count(c.id) AS n FROM papers p LEFT JOIN chunks c ON c.paper_id = p.id WHERE p.visit_id = ? GROUP BY p.id").all(a.id) as { state: string; n: number }[];
  assert.deepEqual(seen.map((r) => [r.state, r.n]), Array(5).fill(['done', 1]));
});

test('oversize-refused, and every other limit on files, with nothing half kept', async () => {
  const a = await browser();
  const kept = () => (db.prepare('SELECT count(*) AS n FROM papers WHERE visit_id = ?').get(a.id) as { n: number }).n;
  const big = Buffer.alloc(config.file_mb.visit * 1e6 + 1, 'a');
  assert.equal((await a.paper(big, 'big.txt')).code, 413);
  assert.equal((await a.letter(big.toString())).code, 413);
  assert.match(publicLog(), /a file was too big and was not kept[\s\S]*a letter was too big and was not kept/);
  assert.equal((await a.paper('these words', 'wrong.txt', 'a'.repeat(64))).code, 400);
  assert.equal((await a.ask('PUT', `/api/papers/${'b'.repeat(64)}`, Buffer.from('no name'))).code, 400);
  assert.equal((await a.paper('', 'empty.txt')).code, 400);
  assert.equal(kept(), 0);
  assert.ok(!existsSync(join(dataDir, 'papers', a.id)) || readdirSync(join(dataDir, 'papers', a.id)).length === 0);

  // Every zip we will not take is refused whole, with its reason.
  const one = { name: 'a.txt', bytes: Buffer.from('a') };
  for (const [zip, why] of [
    [makeZip(Array.from({ length: config.zip_files + 1 }, (_, i) => ({ name: `${i}.txt`, bytes: Buffer.from(`${i}`) }))), 'too many files'],
    [makeZip([{ name: 'in.zip', bytes: makeZip([one]) }]), 'a zip inside a zip'],
    [Buffer.from('not a zip at all'), 'not a whole zip'],
  ] as const) {
    const said = await a.zip(zip);
    assert.deepEqual([said.code, said.body.why], [413, why]);
  }
  assert.equal(kept(), 0);

  const lump = (n: number) => Buffer.alloc(9.9e6, String(n));
  assert.deepEqual([(await a.paper(lump(1), '1.txt')).code, (await a.paper(lump(2), '2.txt')).code, (await a.paper(lump(3), '3.txt')).code], [200, 200, 413]);

  const c = await browser();
  for (let i = 0; i < config.files_per_intake.visit; i++) assert.equal((await c.paper(`count ${i}`, `${i}.txt`)).code, 200);
  assert.equal((await c.paper('one more', 'more.txt')).code, 429);
  for (let i = 0; i < config.letter_photos_per_visit; i++) assert.equal((await c.letter(`letter ${i}`)).code, 202);
  assert.equal((await c.letter('one letter more')).code, 429);
  await reading;
});

test('a letter that cannot be read says so and may be tried again; locked files are named and never opened', async () => {
  const a = await browser();
  const bad = await a.letter('nothing to see', 'broken.jpg');
  assert.deepEqual(await caseOf(a, bad), { failed: true });
  assert.equal((await a.ask('GET', '/api/cases')).body.cases.length, 0);
  assert.equal((await a.letter('nothing to see', 'photo.jpg')).body.paper_id, bad.body.paper_id);
  await reading;
  await a.paper('secret', '../../etc/locked.doc');
  await a.paper('bits', 'broken bits.doc');
  await reading;
  const papers = (await a.ask('GET', '/api/papers')).body;
  assert.deepEqual([papers.locked.at(-1), papers.unopened], ['locked.doc', ['broken bits.doc']]);
  assert.equal((db.prepare("SELECT folder FROM papers WHERE visit_id = ? AND name = 'locked.doc'").get(a.id) as { folder: string }).folder, 'brought in/etc');
});

test("marker-gone: the reader is wiped after every file a visitor sent", async () => {
  await reading;
  const [a, b] = [await browser(), await browser()];
  readerIs = 'slow';
  opened.length = 0;
  await a.paper('first of a', 'a1.txt');
  await b.paper('first of b', 'b1.txt');
  await a.paper('second of a', 'a2.txt');
  await b.paper('second of b', 'b2.txt');
  await reading;
  readerIs = 'there';
  for (const o of opened) {
    assert.equal(o.wipe, true, `${o.name} was left on the reader`);
    assert.equal(o.sound, config.sound_minutes.visit * 60);
  }
  assert.equal(opened.length, 4);

  // She clears everything away while her file is being read. It is wiped there all the same, and not put back here.
  readerIs = 'slow';
  opened.length = 0;
  const c = await browser();
  await c.paper('soon gone', 'c1.txt');
  await c.ask('DELETE', '/api/visit');
  await reading;
  readerIs = 'there';
  assert.equal(opened.at(-1)?.wipe, true);
  assert.equal((db.prepare('SELECT count(*) AS n FROM papers WHERE visit_id = ?').get(c.id) as { n: number }).n, 0);
});

test('a name in a zip that would read backwards is put right here too, whatever the other machine sends', async () => {
  const a = await browser();
  assert.deepEqual((await a.zip(TURNED)).body, { files: [{ name: 'billgpj.exe', state: 'stored' }] });
});

test('a zip is taken apart on the other machine, and every way it can say no is a plain no', async () => {
  const answers = [
    { status: 200, body: { files: [{ name: 'a.txt', bytes: Buffer.from('hello').toString('base64') }] } },
    { status: 429, body: {} }, { status: 413, body: { error: 'too many files' } }, { status: 400, body: null },
  ];
  const asked: string[] = [];
  const { createServer } = await import('node:http');
  const reader = createServer((req, res) => {
    asked.push(req.url!);
    const { status, body } = answers.shift()!;
    req.resume().on('end', () => res.writeHead(status).end(body ? JSON.stringify(body) : ''));
  });
  await new Promise<void>((ok) => reader.listen(0, '127.0.0.1', ok));
  const open = unzipAt(`http://127.0.0.1:${(reader.address() as AddressInfo).port}/`, 0);
  assert.deepEqual(await open(Buffer.from('zip')), { files: [{ name: 'a.txt', bytes: Buffer.from('hello') }] });
  assert.deepEqual(await open(Buffer.from('zip')), { refused: 'too many files' });
  assert.deepEqual(await open(Buffer.from('zip')), { refused: 'damaged' });
  assert.deepEqual(new Set(asked), new Set(['/unzip?wipe=1']));
  reader.close();
});

test('look again: papers brought in after the first look are used, and only while nothing is written on it', async () => {
  const [a, b] = [await browser(), await browser()];
  const { case_id } = await caseOf(a, await a.letter(letterText('pinefield')));
  model = emptyHanded(letterText('pinefield'), case_id);
  await digs.alone(case_id, a.id);
  const again = (who: Browser) => who.ask('POST', `/api/cases/${case_id}/again`);
  const first = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([first.answer, first.kept, first.look_again], ['cant_tell', true, false]);
  assert.equal((await again(a)).code, 409);

  await a.paper(CANCEL, 'cancel pinefield.doc');
  await a.paper(LATER, 'garden.txt');
  await reading;
  assert.equal((await a.ask('GET', `/api/cases/${case_id}`)).body.look_again, true);
  assert.equal((await again(b)).code, 404);
  assert.deepEqual((await again(a)).body, { case_id });
  const mine = (name: string) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(a.id, name) as { id: number }).id;
  model = sampleModel(db, mine, 'pinefield', case_id).ask;
  await digs.alone(case_id, a.id);
  const second = (await a.ask('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([second.failed_check, second.answer, second.look_again], [null, 'not_owed', false]);

  // Twice for one letter, and then no more.
  for (const [n, code] of [[1, 200], [2, 409]]) {
    await a.paper(`Walter Pruett\n${n} June 2011\nBeans.`, `beans ${n}.txt`);
    await reading;
    assert.equal((await again(a)).code, code);
    if (code === 200) {
      model = sampleModel(db, mine, 'pinefield', case_id).ask;
      await digs.alone(case_id, a.id);
    }
  }
  const papers = (await a.ask('GET', '/api/papers')).body;
  assert.deepEqual([papers.mine, papers.letters, papers.removable], [4, 1, true]);
  const lines = (await a.ask('GET', '/api/log')).body.lines.filter((l: any) => l.case_id === case_id);
  assert.ok(lines.some((l: any) => l.kind === 'again'));
  assert.ok(lines.every((l: any) => l.company === null));
  assert.ok(!JSON.stringify(lines).match(/pinefield|garden|beans|20417/i), 'the log carries words of hers');
});

test('log-three-samples: the log shows each paper opened, every check, the send and the wake, and no whole account number', async () => {
  const a = await browser();
  const json = { 'content-type': 'application/json' };
  const walters = (name: string) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(FAMILY, name) as { id: number }).id;
  const cases: Record<string, number> = {};
  for (const id of ['pinefield', 'water', 'evergreen'] as const) {
    let his: Ask | null = null;
    model = async (q) => (his ??= sampleModel(db, walters, id, (db.prepare('SELECT max(id) AS id FROM cases').get() as { id: number }).id).ask)(q);
    cases[id] = (await a.ask('POST', '/api/letters', { sample: id }, json)).body.case_id;
    await digs.alone(cases[id], a.id);
  }
  const { reply } = (await a.ask('GET', `/api/cases/${cases.pinefield}`)).body;
  const { token } = (await a.ask('PUT', `/api/replies/${reply.id}`, { body: reply.body })).body;
  assert.equal((await a.ask('POST', `/api/replies/${reply.id}/approve`, { token })).code, 200);
  assert.equal((await a.ask('POST', `/api/cases/${cases.pinefield}/later`)).code, 200);

  const { lines } = (await a.ask('GET', '/api/log')).body as { lines: { case_id: number; kind: string; text: string; company: string | null }[] };
  const of = (id: string, kind: string) => lines.filter((l) => l.case_id === cases[id] && l.kind === kind).map((l) => l.text);
  for (const id of ['pinefield', 'water', 'evergreen']) {
    const { checks, proof } = (await a.ask('GET', `/api/cases/${cases[id]}`)).body;
    assert.ok(of(id, 'paper').some((t) => t.includes(proof.name.replace(/\d{5,}/, ''))), `${id}: ${of(id, 'paper')}`);
    assert.equal(of(id, 'check').length, checks.length, id);
    for (const c of checks) assert.ok(of(id, 'check').some((t) => t.startsWith(`${c.check} ${c.passed ? 'passed' : 'failed'}`)), `${id} ${c.check}`);
    assert.equal(of(id, 'verdict').length, 1);
  }
  assert.ok(of('pinefield', 'mail').length >= 1, 'the send');
  assert.match(of('pinefield', 'wake').join(), /run early by a visitor/);
  for (const l of lines) assert.ok(!/20417|3381-?07|5530|\d{5,}|@/.test(l.text), l.text);
});
