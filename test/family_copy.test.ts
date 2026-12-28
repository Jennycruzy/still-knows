import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Ask } from '../src/connectors/model.ts';
import type { Mailer } from '../src/connectors/agentmail.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting } from '../src/home/intake.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { letterText, localMail, plainBlackOut, sampleModel, takesWords } from './desk.ts';

// The same code on a family's own machine: it starts empty, nothing on it is Walter's, and an approved reply really goes to the company.
process.env.FAMILY_MODE = '1';
process.env.FAMILY_SIGN_OFF = 'Ben, helping his father with his post.';
const kit = process.env.BROWSER_KIT;
const browser = kit ? await (await import(kit)).chromium.launch() : null;
const stops: (() => void)[] = [];
after(async () => {
  await browser?.close();
  stops.forEach((stop) => stop());
});

async function ownCopy(mailer: Mailer | null) {
  const dataDir = mkdtempSync(join(tmpdir(), 'own-copy-'));
  const db = openDb(dataDir);
  const id = (name: string) => (db.prepare('SELECT id FROM papers WHERE name = ? AND visit_id = ?').get(name, FAMILY) as { id: number }).id;
  const models = new Map<number, Ask>();
  const ask: Ask = (q) => {
    const row = db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number };
    if (!models.has(row.id)) models.set(row.id, sampleModel(db, id, 'pinefield', row.id).ask);
    return models.get(row.id)!(q);
  };
  let reading: Promise<unknown> = Promise.resolve();
  const server = serve({
    db, dataDir, seat: FAMILY, theirs: true, speech: null, blackOut: plainBlackOut, pageDir: join(import.meta.dirname, '../page'),
    post: startPost({ db, dataDir, mailer, family: true }), digs: startDigs({ db, dataDir, ask, by_post: !mailer, day: 100, limits: { steps: 25, spend: 0.2, seconds: 60 } }),
    read: () => (reading = reading.then(() => readWaiting(db, dataDir, takesWords))), unzip: null,
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  stops.push(() => server.close());
  return { db, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const files = mkdtempSync(join(tmpdir(), 'his-'));
const put = (name: string, words: string) => {
  writeFileSync(join(files, name), words);
  return join(files, name);
};
const letter = put('IMG_0001.jpg', letterText('pinefield'));
const his = [
  put('cancel pinefield.doc', 'Pinefield Health Club\nPlease cancel my membership, account PF-20417, from 30 November 2009.\nWalter Pruett\n3 November 2009'),
  put('garden.txt', 'Walter Pruett\n12 May 2011\nThe gate is mended.'), put('broken card.doc', 'bits'),
];

test('a copy of their own holds no letter of ours, and its files cannot be cleared away', async () => {
  const { url } = await ownCopy(null);
  const from = { origin: url, 'content-type': 'application/json' };
  assert.match(await (await fetch(url)).text(), /<html data-own /);
  assert.equal((await fetch(`${url}/api/letters`, { method: 'POST', headers: from, body: '{"sample":"pinefield"}' })).status, 404);
  assert.equal((await fetch(`${url}/api/visit`, { method: 'DELETE', headers: from })).status, 409);
  const { walter, mine, removable } = await (await fetch(`${url}/api/papers`)).json();
  assert.deepEqual([walter, mine, removable], [0, 0, false]);
});

async function throughToTheReply(url: string) {
  const context = await browser!.newContext({ viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  const seen: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  const look = async () => {
    seen.push(await page.innerText('body'));
    if (!process.env.PICTURES) return;
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(process.env.PICTURES, `own-${seen.length}.png`), fullPage: true });
  };
  const choose = async (words: string, path: string | string[]) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(`main button:has-text("${words}")`)]);
    await chooser.setFiles(path);
  };
  await page.goto(url);
  await page.waitForSelector('text=What came in the post?');
  await look();
  await page.click('text=Bring in his papers');
  await choose('Add some files', his);
  await page.waitForSelector('text=Two papers here.');
  await page.waitForSelector('text=broken card.doc');
  await look();
  await page.click('text=Photograph a letter');
  await page.waitForSelector('text=I have two papers to look in.');
  await choose('Choose the photo', letter);
  await look();
  await page.click('text=Read this letter');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), 'NOT OWED');
  await look();
  await page.goto(`${url}/#`);
  await page.waitForSelector('text=One letter waits for you in the pile.');
  await page.click('text=See the pile');
  await page.click('text=Open');
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  await look();
  return { page, look, seen, done: async () => {
    assert.deepEqual(errors, []);
    for (const words of seen) assert.doesNotMatch(words, /sample|this visit|Carol|Brindlemoth Accounts, PO|after an hour|public page/i);
    assert.equal(await page.isVisible('#holding'), false);
    await context.close();
  } };
}

test('on a copy of their own the whole walk is theirs, and the yes sends the reply to the address on the letter', { skip: kit ? false : 'no browser here' }, async () => {
  const mail = localMail();
  const { url } = await ownCopy(mail.mailer);
  const { page, look, seen, done } = await throughToTheReply(url);
  assert.match(seen.at(-1)!, /To: accounts@brindlemoth\.example\s+This address came from the letter/);
  assert.match(seen.at(-1)!, /Ben, helping his father with his post\./);
  assert.equal(mail.box.length, 0);
  await page.click('text=Yes, send it');
  await page.waitForSelector('[data-screen=sent] h1');
  await look();
  assert.deepEqual(mail.box.map((m) => m.to), ['accounts@brindlemoth.example']);
  assert.match(seen.at(-1)!, /Sent\.\s+If nobody answers, I'll wake up and write again\. I'll ask you first\./);
  assert.doesNotMatch(seen.at(-1)!, /What does the company do|Two weeks later|company's inbox/);
  await done();
});

test('a copy with no mail of its own prints the reply instead', { skip: kit ? false : 'no browser here' }, async () => {
  const { url, db } = await ownCopy(null);
  const { page, seen, done } = await throughToTheReply(url);
  assert.match(seen.at(-1)!, /This one goes by post\./);
  // A paper found later can still change an answer, on their copy too.
  const later = Buffer.from('Walter Pruett\n2 June 2012\nThe roof is done.');
  const id = (db.prepare('SELECT id FROM cases').get() as { id: number }).id;
  const card = async () => (await fetch(`${url}/api/cases/${id}`)).json();
  assert.equal((await card()).look_again, false);
  await fetch(`${url}/api/papers/${createHash('sha256').update(later).digest('hex')}`, { method: 'PUT', headers: { origin: url, 'content-type': 'application/octet-stream', 'x-file-name': 'roof.txt' }, body: later });
  while ((db.prepare("SELECT count(*) AS n FROM papers WHERE name = 'roof.txt' AND state = 'done'").get() as { n: number }).n === 0) await new Promise((ok) => setTimeout(ok, 50));
  assert.equal((await card()).look_again, true);
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('main button:has-text("Print it")');
  await page.click('main button:has-text("I posted it")');
  await page.waitForSelector('[data-screen=sent] h1');
  assert.equal((db.prepare('SELECT state FROM cases').get() as { state: string }).state, 'waiting');
  await done();
});
