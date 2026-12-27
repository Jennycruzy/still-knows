import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { startDigs } from '../src/home/digs.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { madeUpBlackOut, madeUpMail, wholeHouse } from './desk.ts';

// These walk the real page in a real browser. BROWSER_KIT is the path to Playwright's index.mjs; without it they are skipped.
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const browser = kit ? await (await import(kit)).chromium.launch() : null;
const house = kit ? await wholeHouse() : null;
const pageDir = join(import.meta.dirname, '../page');
const mail = madeUpMail();
const servers: { close(): void }[] = [];

async function site(ask: any) {
  const { db, dataDir } = house!;
  const server = serve({ post: startPost({ db, dataDir, mailer: mail.mailer }), speech: null, blackOut: madeUpBlackOut, db, dataDir, digs: startDigs({ db, dataDir, ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 } }), pageDir });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
const awake = kit ? await site(house!.ask) : '';
after(async () => {
  await browser?.close();
  for (const s of servers) s.close();
});

async function visit(url = awake, how = {}) {
  const context = await browser!.newContext({ viewport: { width: 390, height: 700 }, reducedMotion: 'reduce', ...how });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('main > *');
  return { page, errors, done: () => context.close() };
}

const buttons = (page: any): Promise<string[]> => page.locator('main button:visible, main a:visible').allInnerTexts();

// Tab forward to something and press Enter on it, the way someone without a mouse does.
async function press(page: any, words: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if ((await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText?.trim())) === words) return page.keyboard.press('Enter');
  }
  assert.fail(`the keyboard never got to "${words}"`);
}

test('walk-keyboard: from the mat to the reply without a mouse', { skip }, async () => {
  const { page, errors, done } = await visit();
  await press(page, 'A letter came');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), 'NOT OWED');
  assert.match(await page.textContent('#said'), /^Not owed\. .*He cancelled this/);
  const text = await page.innerText('main');
  assert.match(text, /The letter says….*PF-20417/s);
  assert.match(text, /His paper says….*Please cancel my membership/s);
  await press(page, 'See the reply');
  await page.waitForSelector('.reply');
  await press(page, 'Yes, send it');
  await page.waitForSelector('.inbox li');
  assert.match(await page.innerText('main'), /Sent\.\s+If nobody answers, I'll wake up and write again\. I'll ask you first\./);
  assert.match(await page.innerText('.inbox'), /company@still-knows\.example.*About account PF-20417/s);
  assert.deepEqual(errors, []);
  await done();
});

test('she blacks out a line, and a yes from an older tab is asked for again', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  const older = await page.context().newPage();
  await older.goto(page.url());
  await older.waitForSelector('.reply');

  await page.click('text=See the page that goes with it');
  const line = page.locator('.cover-list button').first();
  await line.click();
  assert.equal(await line.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.coverable i.on').count(), 1);
  await page.click('text=Keep this page');
  await page.waitForSelector('dialog', { state: 'detached' });
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.proof img')?.src.includes('/api/replies/'));

  const sent = mail.box.length;
  await older.click('text=Yes, send it');
  await older.waitForFunction(() => document.querySelector('.tell')?.textContent === 'The words changed. Read it again.');
  assert.equal(mail.box.length, sent);
  await older.click('text=Yes, send it');
  await older.waitForSelector('.inbox li');
  assert.equal(mail.box.length, sent + 1);
  assert.deepEqual(errors, []);
  await done();
});

test('a letter with no email address is printed, and goes when she says she posted it', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.evaluate(() => { (window as any).print = () => { (window as any).printed = true; }; });
  await page.click('text=or try another letter');
  await page.click('.letter-pick:has-text("Evergreen")');
  await page.waitForSelector('.stamp');
  await page.click('text=See the reply');
  await page.click('text=Print it');
  await page.waitForSelector('text=I posted it');
  await page.waitForFunction(() => (window as any).printed);
  const sent = mail.box.length;
  await page.click('text=I posted it');
  await page.waitForSelector('.gone h1');
  assert.equal(await page.innerText('.gone h1'), 'Sent.');
  assert.equal(await page.locator('.inbox').count(), 0);
  assert.equal(mail.box.length, sent);
  assert.deepEqual(errors, []);
  await done();
});

test('button-words: each screen has its buttons, word for word', { skip }, async () => {
  const { page, done } = await visit();
  assert.deepEqual(await buttons(page), ['A letter came', 'or try another letter']);
  house!.setPace(400);
  await page.click('text=A letter came');
  await page.waitForSelector('.beside');
  assert.ok((await buttons(page)).includes('Stop'));
  house!.setPace(0);
  await page.waitForSelector('.stamp');
  const side = await buttons(page);
  for (const words of ['See the reply', 'Show me the whole paper']) assert.ok(side.includes(words), words);
  await page.click('text=Show me the whole paper');
  await page.waitForSelector('dialog .leaf');
  await page.keyboard.press('Escape');
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  assert.deepEqual((await buttons(page)).filter((b) => /^(Yes|Change|Read it)/.test(b)), ['Yes, send it', 'Change the words', 'Read it to me']);
  await done();
});

test("five-states: empty, working, failed, can't tell and asleep", { skip }, async () => {
  const { page, done } = await visit();
  assert.equal(await page.innerText('h1'), "Dad can't remember. His old computer still knows.");

  house!.setPace(400);
  await page.click('text=A letter came');
  await page.waitForSelector('.steps li:has-text("Read the letter.")');
  await page.click('text=Stop');
  await page.waitForSelector('[data-screen=failed] h1');
  assert.match(await page.innerText('main'), /Nothing was decided and nothing was sent\..*Try again/s);
  house!.setPace(0);

  await page.click('text=Back to the mat');
  await page.click('text=or try another letter');
  await page.click('.letter-pick:has-text("Evergreen")');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), "CAN'T TELL");
  assert.match(await page.innerText('.verdict'), /[Cc]heck/);

  await page.click('text=Still Knows');
  await page.route('**/api/letters', async (route: any) => { await new Promise((ok) => setTimeout(ok, 2500)); await route.continue(); });
  await page.click('text=A letter came');
  await page.waitForSelector('#asleep:visible');
  assert.equal(await page.innerText('#asleep'), 'Just waking up. One moment.');
  await page.waitForSelector('.stamp');
  assert.equal(await page.isVisible('#asleep'), false);
  await done();

  // With no money left a letter that was read before is played back, and one that never was cannot be opened.
  const tired = await visit(await site(null));
  await tired.page.click('text=A letter came');
  await tired.page.waitForSelector('.steps .recorded');
  assert.match(await tired.page.innerText('.steps .recorded'), /^Recorded run, not live/);
  await tired.page.waitForSelector('.stamp');
  await tired.page.click('text=Still Knows');
  await tired.page.click('text=or try another letter');
  await tired.page.click('.letter-pick:has-text("Tarnbeck")');
  await tired.page.waitForSelector('[data-screen=failed] h1');
  assert.match(await tired.page.innerText('main'), /resting until tomorrow. Nothing was sent\./);
  await tired.done();
});

test('nothing runs off the side at double size, and calm motion leaves the stamp simply there', { skip }, async () => {
  const { page, done } = await visit();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.equal(await over(), 0);
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.stamp')!).animationName), 'none');
  assert.ok(await over() <= 0, `side by side runs over by ${await over()}`);
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  assert.ok(await over() <= 0, `the reply runs over by ${await over()}`);
  await done();
});
