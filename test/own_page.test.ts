import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import type { Ask } from '../src/connectors/model.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { unzip, ZipRefused } from '../src/reader/zip.ts';
import { emptyHanded, judgedLetter, letterText, localMail, plainBlackOut, sampleModel, takesWords, wholeHouse } from './desk.ts';
import { makeZip } from './make.ts';
import { tempDir } from './tmp.ts';

// Her own letter and his own papers, on the real page in a real browser.
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const browser = kit ? await (await import(kit)).chromium.launch() : null;
const house = kit ? await wholeHouse() : null;
const mail = localMail();
const files = tempDir('brought-');
let url = '';
let stop = () => {};

if (house) {
  const { db, dataDir } = house;
  // A visitor's letter is answered with nothing to go on until his cancellation is there, and then with that.
  const models = new Map<string, Ask>();
  const ask: Ask = async (q) => {
    const row = db.prepare("SELECT id, visit_id, archive_id FROM cases WHERE state = 'digging' ORDER BY id DESC").get() as { id: number; visit_id: string; archive_id: string } | undefined;
    if (!row || row.archive_id === FAMILY) return house.ask(q);
    const mine = (name: string) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(row.visit_id, name) as { id: number } | undefined)?.id;
    const { n } = db.prepare('SELECT count(*) AS n FROM papers WHERE visit_id = ?').get(row.visit_id) as { n: number };
    const key = `${row.id} ${n}`;
    if (!models.has(key)) models.set(key, mine('cancel pinefield.doc') ? sampleModel(db, (n) => mine(n)!, 'pinefield', row.id).ask : emptyHanded(letterText('pinefield'), row.id));
    return models.get(key)!(q);
  };
  const post = startPost({ db, dataDir, mailer: mail.mailer });
  const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
  let reading: Promise<unknown> = Promise.resolve();
  const server = serve({
    db, dataDir, post, room, speech: null, blackOut: plainBlackOut, day: { db, dataDir, ask, post, room }, pageDir: join(import.meta.dirname, '../page'),
    company: startCompany({ db, mailer: mail.mailer, inbox: 'company@still-knows.example' }),
    digs: startDigs({ db, dataDir, ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 60 } }),
    read: () => (reading = reading.then(() => readWaiting(db, dataDir, Object.assign(async (bytes: Buffer, name: string) => {
      if (/slow/.test(name)) await new Promise((ok) => setTimeout(ok, 3000));
      return { ...(await takesWords(bytes, name, 1)), took: { woke: 5564, opened: 827, closed: true } };
    }, { clean: () => new Promise<number>((ok) => setTimeout(() => ok(5430), 40)) })))),
    unzip: async (bytes) => {
      try {
        return { files: unzip(bytes, { files: config.zip_files, bytes: config.zip_unpacked_mb * 1e6 }) };
      } catch (e) {
        if (e instanceof ZipRefused) return { refused: e.message };
        throw e;
      }
    },
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  stop = () => server.close();
}
after(async () => {
  await browser?.close();
  stop();
});

const CANCEL = 'Pinefield Health Club\nPlease cancel my membership, account PF-20417, from 30 November 2009.\nWalter Pruett\n3 November 2009';
const put = (path: string, words: string | Buffer) => {
  mkdirSync(join(files, path, '..'), { recursive: true });
  writeFileSync(join(files, path), words);
  return join(files, path);
};
const letter = put('IMG_0001.jpg', letterText('pinefield'));

async function visit() {
  const context = await browser!.newContext({ viewport: { width: 390, height: 700 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('.doormat, .acts');
  return { page, errors, done: () => context.close() };
}
const choose = async (page: any, words: string, path: string | string[]) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(`main button:has-text("${words}")`)]);
  await chooser.setFiles(path);
};
const over = (page: any) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('her own letter: told what happens to it first, then his papers settle it, and all of it goes when she says', { skip }, async () => {
  const { page, errors, done } = await visit();
  assert.equal(await page.isVisible('#holding'), false);
  await page.click('text=Photograph my own letter');
  await page.waitForSelector('[data-screen=own] h1');
  assert.match(await page.innerText('main'), /read by a model service, kept for this visit only, and then deleted\. Please don't add papers with private numbers/);
  assert.equal(await page.locator('button:has-text("Read this letter")').count(), 0);
  await choose(page, 'Choose the photo', letter);
  await page.waitForSelector('text=IMG_0001.jpg');
  await page.click('text=Read it without one');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), "CAN'T TELL");
  assert.match(await page.innerText('main'), /This is the first letter I have for this family/);
  const work = await page.innerText('.work');
  assert.match(work, /home looked through the papers and checked the answer in \d+\.\d seconds\./);
  assert.match(work, /reader was up in 5\.6 seconds\. It opened this letter in 0\.8 seconds, with no way out to the internet\. It was wiped, and back clean in 5\.4 seconds\./);
  assert.equal(await page.locator('main >> text=Ask out loud').count(), 0);
  assert.ok(await page.isVisible('#holding >> text=Remove my files now'));

  await page.click('text=Bring in more old papers');
  await page.waitForSelector('[data-screen=papers] h1');
  assert.match(await page.innerText('main'), /No papers yet\. It still works\./);
  put('dads pc/cancel pinefield.doc', CANCEL);
  put('dads pc/diary/garden.txt', 'Walter Pruett\n12 May 2011\nThe gate is mended.');
  put('dads pc/taxes locked.doc', 'secret');
  put('dads pc/broken card.doc', 'bits');
  put('dads pc/Thumbs.db', 'thumbs');
  put('dads pc/film.avi', Buffer.alloc(10_100_000));
  // A phone has no folders to choose from, so that button is for the wider screens.
  assert.equal(await page.isVisible('text=Add a folder'), false);
  await page.setViewportSize({ width: 1200, height: 800 });
  await choose(page, 'Add a folder', join(files, 'dads pc'));
  await page.waitForSelector('text=Two papers from you.');
  await page.waitForSelector("text=Locked. We don't break passwords.");
  const words = await page.innerText('main');
  assert.match(words, /Locked\. We don't break passwords\.\s+taxes locked\.doc/);
  assert.match(words, /These would not open\.\s+broken card\.doc/);
  assert.match(words, /No room for these\..*\s+dads pc\/film\.avi/);
  assert.doesNotMatch(words, /Thumbs/);
  await page.setViewportSize({ width: 390, height: 700 });
  assert.equal(await over(page), 0);

  await page.goBack();
  await page.waitForSelector('text=You brought in more papers after I looked');
  await page.click('button:has-text("Look again")');
  await page.waitForSelector('.stamp:has-text("NOT OWED")');
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  assert.match(await page.innerText('main'), /I keep this reply here and mail nothing\./);
  const box = mail.box.length;
  await page.click('text=Yes, keep it here');
  await page.waitForSelector('[data-screen=sent] h1');
  assert.match(await page.innerText('main'), /Kept here\.\s+Nothing was mailed/);
  assert.doesNotMatch(await page.innerText('main'), /company@still-knows/);
  assert.equal(mail.box.length, box);
  // The pile says what happened to it too.
  await page.click('text=See the pile');
  await page.waitForSelector('text=Your reply is kept here. Nothing was mailed.');
  assert.doesNotMatch(await page.innerText('main'), /Not sent|Sent\./);

  await page.click('text=Remove my files now');
  await page.waitForSelector('text=All gone.');
  assert.equal(await page.isVisible('#holding'), false);
  const left = await page.evaluate(() => fetch('/api/papers').then((r) => r.json()));
  assert.deepEqual([left.mine, left.letters, left.waiting], [0, 0, 0]);
  await page.click('text=Back to the mat');
  await page.waitForSelector('text=A letter came');
  assert.deepEqual(errors, []);
  await done();
});

test('her letter and one old paper are enough: three taps, the answer, and what would settle it', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.click('text=Photograph my own letter');
  await page.waitForSelector('text=Then one old paper about it. A cancellation, a receipt or an old bill will do.');
  await choose(page, 'Choose the photo', letter);
  await page.waitForSelector('text=Now one old paper about it');
  assert.equal(await over(page), 0);
  if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, 'one-paper.png'), fullPage: true });
  await choose(page, 'Choose one old paper', put('cancel pinefield.doc', CANCEL));
  await page.waitForSelector('.stamp');
  // His cancellation alone does not show that nothing started again, so the page asks for that.
  assert.equal(await page.innerText('.stamp'), "CAN'T TELL");
  const at = page.url();
  assert.match(await page.innerText('.next'), /Any paper with the same name on it, dated after the months they charge for \(January to March 2010\)\. It shows nothing started again\./);
  await choose(page, 'Add one more old paper', put('garden.txt', 'Walter Pruett\n12 May 2011\nThe gate is mended.'));
  await page.waitForSelector('.stamp:has-text("NOT OWED")');
  assert.equal(page.url(), at);
  assert.equal(await page.locator('.next').count(), 0);
  assert.deepEqual(errors, []);
  await done();
});

test('her letter is opened while she looks for the old paper, sent once, and not looked into before she is done', { skip }, async () => {
  const { page, errors, done } = await visit();
  const calls: string[] = [];
  page.on('request', (r: any) => { if (r.url().includes('/api/')) calls.push(`${r.method()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`); });
  await page.click('text=Photograph my own letter');
  await page.waitForSelector('text=Then one old paper about it.');
  assert.ok(calls.includes('GET /api/papers?soon=1'), 'the other machine is told she is coming');
  // A photo she thinks better of is opened too, but it never becomes a letter.
  await choose(page, 'Choose the photo', put('wrong one.jpg', 'A photo of the wrong thing.'));
  await page.waitForSelector('text=Now one old paper about it');
  await choose(page, 'Choose another', letter);
  const last = () => house!.db.prepare("SELECT visit_id, name, state FROM papers WHERE role = 'demand' ORDER BY id DESC LIMIT 1").get() as { visit_id: string; name: string; state: string };
  for (let i = 0; i < 100 && !(last().name === 'IMG_0001.jpg' && last().state === 'done'); i++) await page.waitForTimeout(30);
  assert.deepEqual([last().name, last().state], ['IMG_0001.jpg', 'done'], 'open already');
  assert.equal(calls.some((c) => c.startsWith('GET /api/letters/')), false);
  await choose(page, 'Choose one old paper', put('cancel pinefield.doc', CANCEL));
  await page.waitForSelector('.stamp');
  assert.equal(calls.filter((c) => c === 'POST /api/letters').length, 2, 'one for each photo');
  assert.equal((house!.db.prepare('SELECT count(*) AS n FROM cases WHERE visit_id = ?').get(last().visit_id) as { n: number }).n, 1);
  assert.deepEqual(errors, []);
  await done();
});

test('a paper that settles nothing: the page says what to look for, and one more is added to the same letter', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.goto(`${url}#own`);
  await choose(page, 'Choose the photo', letter);
  await page.waitForSelector('button:has-text("Choose one old paper")');
  await choose(page, 'Choose one old paper', letter);
  await page.waitForSelector('text=That is the letter itself.');
  await choose(page, 'Choose one old paper', put('broken card.doc', 'bits'));
  await page.waitForSelector("text=I couldn't read that paper.");
  await choose(page, 'Choose one old paper', put('taxes locked.doc', 'secret'));
  await page.waitForSelector("text=That one is locked, and we don't break passwords.");
  const garden = put('garden.txt', 'Walter Pruett\n12 May 2011\nThe gate is mended.');
  await choose(page, 'Choose one old paper', garden);
  await page.waitForSelector('.stamp:has-text("CAN\'T TELL")');
  const at = page.url();
  assert.match(at, /#letter\/\d+$/);
  const next = await page.innerText('.next');
  assert.match(next, /What to look for next\s+\S.+\s+Add one more old paper\s+Bring in a whole folder/);
  assert.equal(await over(page), 0);
  if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, 'one-more.png'), fullPage: true });
  await choose(page, 'Add one more old paper', garden);
  await page.waitForSelector('text=You gave me that one already.');
  await choose(page, 'Add one more old paper', put('cancel pinefield.doc', CANCEL));
  await page.waitForSelector('.stamp:has-text("NOT OWED")');
  assert.equal(page.url(), at);
  assert.equal(await page.locator('.next').count(), 0);
  const held = await page.evaluate(() => fetch('/api/papers').then((r) => r.json()));
  assert.deepEqual([held.letters, held.ready], [1, 2]);
  await page.click('text=Remove my files now');
  await page.waitForFunction(() => fetch('/api/papers').then((r) => r.json()).then((h) => h.letters + h.mine === 0));
  assert.deepEqual(errors, []);
  await done();
});

test('a letter that cannot be read says so, a file too big stays here, and a zip says why it was left alone', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.click('text=Photograph my own letter');
  await choose(page, 'Choose the photo', put('huge.jpg', Buffer.alloc(10_100_000)));
  await page.click('text=Read it without one');
  await page.waitForSelector('text=That file is over 10 MB.');
  await choose(page, 'Choose another photo', put('broken.jpg', 'nothing'));
  await page.waitForSelector('text=broken.jpg');
  await page.click('text=Read it without one');
  await page.waitForSelector("text=I couldn't read this one. Nothing was sent.");
  assert.deepEqual((await page.locator('main button:visible').allInnerTexts()).slice(0, 2), ['Try again', 'Photograph it again']);
  await page.click('text=Photograph it again');
  await page.waitForSelector('text=Choose the photo');

  await page.click('text=Bring in old papers');
  await choose(page, 'Add a zip', put('inside.zip', makeZip([{ name: 'more.zip', bytes: makeZip([{ name: 'a.txt', bytes: Buffer.from('a') }]) }])));
  await page.waitForSelector('text=There is a zip inside that zip');
  await choose(page, 'Add a zip', put('torn.zip', 'PK, and then nothing'));
  await page.waitForSelector("text=I couldn't open that zip.");
  await choose(page, 'Add a zip', put('good.zip', makeZip([{ name: 'letters/cancel pinefield.doc', bytes: Buffer.from(CANCEL) }])));

  await page.waitForSelector('text=One paper from you.');
  assert.deepEqual(errors, []);
  await done();
});

test('everything it did is there to read, checks alone too, with nothing private in it', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  await page.click('text=See everything I did');
  await page.waitForSelector('.did li');
  const all = await page.innerText('.did');
  assert.match(all, /Opened cancel pinefield\.doc/);
  assert.match(all, /Answer: not owed/);
  assert.match(all, /It is the same account: yes/);
  assert.doesNotMatch(all, /20417|_/);
  await page.click('text=Show checks only');
  await page.waitForSelector('text=Show everything');
  assert.equal(await page.locator('.did li:not(.did-check)').count(), 0);
  assert.equal(await over(page), 0);
  assert.deepEqual(errors, []);
  await done();
});

test('she sees how many papers are left to open, and the line changes when none are', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.goto(`${url}#papers`);
  await choose(page, 'Add some files', put('slow card.txt', 'Walter Pruett\n4 May 2012\nThe slow card.'));
  await page.waitForSelector('text=Still to go: one paper.');
  await page.waitForSelector('text=All of them have been looked at.');
  assert.doesNotMatch(await page.innerText('main'), /Still to go/);
  assert.deepEqual(errors, []);
  await done();
});

test('a printed letter is the reply on white and his page behind it, and nothing else', { skip }, async () => {
  const { page, errors, done } = await visit();
  const { db } = house!;
  const mine = (db.prepare('SELECT id FROM archives WHERE id != ? ORDER BY rowid DESC').get(FAMILY) as { id: string }).id;
  const proof = (db.prepare("SELECT id FROM papers WHERE name = 'cancel pinefield.doc' AND visit_id = ?").get(FAMILY) as { id: number }).id;
  const { case_id } = judgedLetter(db, mine, null, [{ paper_id: proof, page: 1 }]);
  const photo = await page.screenshot();
  await page.route('**/api/replies/*/picture*', (route: any) => route.fulfill({ contentType: 'image/png', body: photo }));
  await page.goto(`${url}#letter/${case_id}/reply`);
  await page.waitForSelector('main button:has-text("Print it")');
  await page.evaluate(() => { document.querySelector<HTMLElement>('#holding')!.hidden = false; });
  await page.evaluate(() => (document.querySelector('.behind') as HTMLImageElement).decode());
  await page.emulateMedia({ media: 'print' });
  for (const gone of ['#holding', '.top', 'main button', '.clipped .proof']) assert.equal(await page.locator(`${gone} >> visible=true`).count(), 0, gone);
  assert.ok(await page.isVisible('.reply'));
  assert.ok(await page.isVisible('.reply .to'));
  const seen = await page.evaluate(() => {
    const box = document.querySelector('.behind')!.getBoundingClientRect();
    return { wide: box.width, high: box.height, moving: document.getAnimations().length, colours: [document.documentElement, document.body, document.querySelector('main')!].map((e) => getComputedStyle(e).backgroundColor) };
  });
  const paper = (await page.pdf({ format: 'A4', printBackground: true })).toString('latin1');
  assert.equal(paper.match(/\/Type \/Page\b/g)?.length, 2);
  assert.ok(seen.wide > 100 && seen.high > 100, JSON.stringify(seen));
  assert.equal(seen.moving, 0);
  assert.deepEqual(new Set(seen.colours), new Set(['rgba(0, 0, 0, 0)']));
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('main button:has-text("Print it")');
  db.prepare('UPDATE cases SET archive_id = visit_id WHERE id = ?').run(case_id);
  await page.click('main button:has-text("I posted it")');
  await page.waitForSelector('[data-screen=sent] h1');
  assert.match(await page.innerText('main'), /On a copy of your own I wake up if nobody answers/);
  assert.deepEqual(errors, []);
  await done();
});
