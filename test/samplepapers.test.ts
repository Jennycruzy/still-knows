import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { BILL as BILL_WORDS, RECEIPT as RECEIPT_WORDS } from '../fixtures/sample_pair.ts';
import { config } from '../src/config.ts';
import type { Ask, Said } from '../src/connectors/model.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting } from '../src/home/intake.ts';
import { startCompany } from '../src/home/play_company.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { BILL, RECEIPT } from '../src/home/samplepapers.ts';
import { searchPapers } from '../src/home/search.ts';
import { startPost } from '../src/home/send.ts';
import { emptyHanded, letterText, localMail, plainBlackOut, takesWords, wholeHouse } from './desk.ts';
import { pointAt, says } from './letters.ts';
import { tempDir } from './tmp.ts';

// Our sample bill and old paper, for a visitor with no letter to hand. They go the way her own go, from the door to the answer.

const pageDir = join(import.meta.dirname, '../page');
const [billFile, receiptFile] = ['sample-bill.jpg', 'sample-receipt.doc'].map((name) => readFileSync(join(pageDir, name)));
const house = await wholeHouse();
const { db, dataDir } = house;
const QUOTE = 'We received $140.00 from Arthur Selby for winter storage, account DB-318, 1 October 2014 to 31 March 2015. Paid in full. Thank you.';

const opened: { name: string; wipe: boolean }[] = [];
let away = false;
const reads: ReadFile = async (bytes, name, pages, more) => {
  opened.push({ name, wipe: !!more?.wipe || !!more?.stay });
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (away && sha === RECEIPT) return { how: 'unopened', why: 'damaged' };
  return takesWords(sha === BILL ? Buffer.from(BILL_WORDS.join('\n')) : sha === RECEIPT ? Buffer.from(RECEIPT_WORDS.join('\n')) : bytes, name, pages);
};

// Looks for the receipt, opens it, points at its words and drafts a reply. For any other letter it finds nothing.
const models = new Map<number, Ask>();
let calls = 0;
function forPair(case_id: number, visit: string): Ask {
  const mine = () => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND sha256 = ?').get(visit, RECEIPT) as { id: number }).id;
  const call = (name: string, args: unknown): Said => says('', [{ id: name, name, args: args as Said['calls'][number]['args'] }]);
  const turns = [
    () => call('search_papers', { words: 'Dunmere storage' }),
    () => call('open_paper', { paper_id: mine() }),
    () => call('propose', { answer: 'not_owed', reason: 'paid', proof_paper_id: mine(), pointer: pointAt(db, mine(), QUOTE), quote: QUOTE, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: 'Nothing here says the money went back.', clues: [], what_to_check: 'Nothing more.' }),
    () => call('draft_reply', { case_id, body: 'Nothing is owed for this winter. The receipt is attached.' }),
  ];
  return async ({ job }) => job === 'read'
    ? says(JSON.stringify({ sender: 'Dunmere Boat Yard', creditor: 'Dunmere Boat Yard', amount: '140.00', account: 'DB-318', name: 'Arthur Selby', period_start: '2014-10-01', period_end: '2015-03-31', letter_date: '2026-12-14', printed_email: 'accounts@dunmereboatyard.example' }))
    : job === 'doubt' ? says(JSON.stringify({ author: 'company', author2: null, period: ['2014-10-01', '2015-03-31'], end: null, doubt: 'no', paper: null, why: '' }))
    : turns.shift()!();
}
const ask: Ask = async (q) => {
  calls++;
  const row = db.prepare("SELECT c.id, c.visit_id, p.sha256, p.name FROM cases c JOIN letters l ON l.case_id = c.id JOIN papers p ON p.id = l.paper_id WHERE c.state = 'digging' ORDER BY c.id DESC").get() as { id: number; visit_id: string; sha256: string; name: string } | undefined;
  if (!row) throw new Error('nobody asked for this');
  if (!models.has(row.id)) models.set(row.id, row.sha256 === BILL ? forPair(row.id, row.visit_id) : emptyHanded(letterText('pinefield'), row.id));
  return models.get(row.id)!(q);
};

const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
let reading: Promise<unknown> = Promise.resolve();
const stops: (() => void)[] = [];
// Two doors to the same house: one with money left for the day, one where the day's limit is reached.
async function door(day: number) {
  const digs = startDigs({ db, dataDir, ask, day, limits: { steps: 25, spend: 0.2, seconds: 60 } });
  const server = serve({
    db, dataDir, post, digs, speech: null, blackOut: plainBlackOut, pageDir, company: startCompany({ db, mailer: mail.mailer, inbox: 'company@still-knows.example' }),
    read: () => (reading = reading.then(() => readWaiting(db, dataDir, reads))), unzip: async () => ({ files: [] }),
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  stops.push(() => server.close());
  return { digs, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const [open, spent] = [await door(100), await door(0)];
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const browser = kit ? await (await import(kit)).chromium.launch() : null;
after(async () => {
  await browser?.close();
  for (const stop of stops) stop();
});

let caller = 0;
async function visitor(at = open) {
  const from = { 'x-forwarded-for': `10.8.0.${++caller}` };
  const cookie = (await fetch(at.url, { headers: from })).headers.get('set-cookie')!.split(';')[0];
  const call = async (method: string, path: string, body?: Buffer | string, name = '', door = at) => {
    const r = await fetch(door.url + path, { method, body, headers: { cookie, origin: door.url, ...(name ? { 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' } : {}) } });
    return { code: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const bring = async (door = at) => {
    const bill = await call('POST', '/api/letters', billFile, 'Boat yard bill.jpg', door);
    const paper = bill.code < 300 ? await call('PUT', `/api/papers/${RECEIPT}`, receiptFile, 'Boat yard receipt 2014.doc', door) : null;
    await reading;
    return { bill, paper, case_id: bill.code < 300 ? (await call('GET', `/api/letters/${bill.body.paper_id}`, undefined, '', door)).body.case_id as number : 0 };
  };
  return { id: cookie.split('=')[1], cookie, call, bring };
}
const card = async (who: Awaited<ReturnType<typeof visitor>>, id: number) => (await who.call('GET', `/api/cases/${id}`)).body;

test('our sample papers go in by the same door, are opened on the other machine and settle the bill by every check', async () => {
  const a = await visitor();
  opened.length = 0;
  const { bill, paper, case_id } = await a.bring();
  assert.deepEqual([bill.code, paper!.body.state], [202, 'stored']);
  assert.deepEqual(opened.map((o) => o.name).filter((n) => n !== 'nothing.txt'), ['Boat yard bill.jpg', 'Boat yard receipt 2014.doc']);
  await open.digs.alone(case_id, a.id);
  const c = await card(a, case_id);
  assert.deepEqual([c.failed_check, c.answer, c.reason, c.proof.name, c.ours, c.own], [null, 'not_owed', 'paid', 'Boat yard receipt 2014.doc', true, true]);
  assert.deepEqual([c.look_again, c.bring_more], [false, false]);
  const b = await visitor();
  assert.equal((await b.call('GET', `/api/cases/${case_id}`)).code, 404);
  assert.equal((await b.call('GET', '/api/papers')).body.sample, undefined);
});

test('they count as none of hers, and her own letters are never looked for in them', async () => {
  const a = await visitor();
  await a.call('PUT', `/api/papers/${createHash('sha256').update('My garden notes\n4 May 2012').digest('hex')}`, 'My garden notes\n4 May 2012', 'garden.txt');
  await a.bring();
  const now = (await a.call('GET', '/api/papers')).body;
  assert.deepEqual([now.mine, now.ready, now.sample, now.samples], [1, 1, 'done', true]);
  // All the letters a visit may bring still go in after ours.
  for (let i = 0; i < config.own_letters_per_visit; i++) assert.equal((await a.call('POST', '/api/letters', `${letterText('pinefield')}\n${i}`, `IMG_${i}.jpg`)).code, 202);
  await reading;
  const at = { archive_id: a.id, visit_id: a.id };
  assert.equal(searchPapers(db, { ...at, leave: RECEIPT }, { words: 'Dunmere storage' }).length, 0);
  assert.equal(searchPapers(db, { ...at, only: RECEIPT }, { words: 'garden notes' }).length, 0);
  assert.equal(searchPapers(db, { ...at, only: RECEIPT }, { words: 'Dunmere storage' }).length, 1);
});

test('at the day\'s limit ours is played back from the real run, says so, and is checked anew, while her own letter waits', async () => {
  const b = await visitor(spent);
  assert.equal((await b.call('GET', '/api/papers')).body.samples, true);
  assert.equal((await b.call('POST', '/api/letters', letterText('pinefield'), 'IMG_9.jpg')).code, 503);
  const before = calls;
  const { case_id } = await b.bring();
  await (await fetch(`${spent.url}/api/cases/${case_id}/events`, { headers: { cookie: b.cookie } })).text();
  assert.equal(calls, before, 'no model was asked');
  const c = await card(b, case_id);
  const mine = (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND sha256 = ?').get(b.id, RECEIPT) as { id: number }).id;
  assert.deepEqual([c.answer, c.reason, c.proof.paper_id ?? c.proof.id, c.ours], ['not_owed', 'paid', mine, true]);
  assert.ok(c.recorded, 'it is marked as recorded');
});

test('with no real run kept, ours rests at the limit like her own', async () => {
  const kept = db.prepare("SELECT * FROM recordings WHERE sample = 'boat yard'").get() as Record<string, string | number>;
  db.prepare("DELETE FROM recordings WHERE sample = 'boat yard'").run();
  const b = await visitor(spent);
  assert.equal((await b.call('GET', '/api/papers')).body.samples, false);
  assert.equal((await b.bring()).bill.code, 503);
  db.prepare('INSERT INTO recordings(sample, run_at, case_id, said) VALUES (?,?,?,?)').run(kept.sample, kept.run_at, kept.case_id, kept.said);
});

const files = tempDir('hand-');
mkdirSync(files, { recursive: true });
writeFileSync(join(files, 'IMG_0001.jpg'), letterText('pinefield'));

async function visit(at = open, size = { width: 390, height: 700 }) {
  const context = await browser!.newContext({ viewport: size, reducedMotion: 'reduce', extraHTTPHeaders: { 'x-forwarded-for': `10.8.1.${++caller}` } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(at.url);
  await page.waitForSelector('main > *');
  await page.click('text=Photograph my own letter');
  await page.waitForSelector('[data-screen=own] h1');
  return { page, errors, done: () => context.close() };
}
const look = async (page: any, name: string) => {
  if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`), fullPage: true });
};
const SAMPLES = 'button:has-text("No letter to hand? Use our sample papers")';

test('one tap lays both papers out, to be seen and opened, and goes on to the answer', { skip }, async () => {
  for (const [size, viewport] of [['phone', { width: 390, height: 844 }], ['desk', { width: 1280, height: 850 }]] as const) {
    const { page, errors, done } = await visit(open, viewport);
    const box = await page.locator(SAMPLES).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height && box.height >= 44, `seen without hunting: ${JSON.stringify(box)}`);
    await look(page, `samples-before-${size}`);
    // The old paper is held back a moment, so the two can be looked at as they lie there.
    let go = () => {};
    const held = new Promise<void>((ok) => { go = ok; });
    await page.route('**/api/papers/*', async (route: any) => { if (route.request().method() === 'PUT') await held; await route.continue(); });
    if (size === 'phone') await page.click(SAMPLES);
    else await page.focus(SAMPLES).then(() => page.keyboard.press('Enter'));
    await page.waitForSelector('.our-two');
    assert.match(await page.innerText('.our-two'), /Our sample bill, a photo\s+Our sample old paper, a Word file/);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.our-two img')].every((i) => i.complete && i.naturalWidth > 0));
    assert.deepEqual(await page.locator('.our-two figcaption a').evaluateAll((all: any[]) => all.map((a) => [new URL(a.href).pathname, a.target])), [['/page/sample-bill.jpg', '_blank'], ['/page/sample-receipt.doc', '_blank']]);
    await page.waitForSelector('[role=status]:has-text("Opening the sample old paper.")');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await look(page, `samples-shown-${size}`);
    go();
    await page.waitForSelector('.stamp');
    assert.equal(await page.innerText('.stamp'), 'NOT OWED');
    assert.match(await page.innerText('.verdict'), /These are our sample papers\./);
    await look(page, `samples-answer-${size}`);
    await page.click('text=See the reply');
    await page.waitForSelector('#reply-words');
    await look(page, `samples-reply-${size}`);
    assert.deepEqual(errors, []);
    await done();
  }
});

test('a letter she chose is still there after ours, and ours are never taken for hers', { skip }, async () => {
  const { page, errors, done } = await visit();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('main button:has-text("Choose the photo")')]);
  await chooser.setFiles(join(files, 'IMG_0001.jpg'));
  await page.waitForSelector('text=IMG_0001.jpg');
  await page.click(SAMPLES);
  await page.waitForSelector('.stamp');
  await page.goBack();
  await page.waitForSelector('text=IMG_0001.jpg');
  await page.click('text=Read it without one');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), "CAN'T TELL");
  assert.doesNotMatch(await page.innerText('main'), /sample papers/);
  // Remove my files is there for ours too, and takes them away.
  await page.waitForSelector('#holding >> visible=true');
  assert.deepEqual(errors, []);
  await done();
});

test('when the old paper cannot be opened she is told, and may go on with her own', { skip }, async () => {
  const { page, errors, done } = await visit();
  away = true;
  await page.click(SAMPLES);
  await page.waitForFunction((s: string) => !document.querySelector<HTMLButtonElement>('main .acts button:last-of-type')?.disabled && !/Opening/.test(document.querySelector('main')!.innerText) && !/I start now/.test(document.querySelector('main')!.innerText), '');
  away = false;
  assert.equal(await page.locator('.stamp').count(), 0);
  assert.ok(await page.locator('main button:has-text("Choose the photo")').isEnabled());
  assert.deepEqual(errors, []);
  await done();
});

test('at the day\'s limit the button still works and the answer says it is recorded', { skip }, async () => {
  const { page, errors, done } = await visit(spent);
  await page.click(SAMPLES);
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), 'NOT OWED');
  assert.match(await page.innerText('.sample'), /^These are our sample papers\. .*ran/i);
  assert.deepEqual(errors, []);
  await done();
});
