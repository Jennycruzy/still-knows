import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { NoCredit } from '../src/connectors/model.ts';
import { startDigs } from '../src/home/digs.ts';
import { tell } from '../src/home/events.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import { openLetter } from '../src/home/repeats.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { SaidEnough } from '../src/home/sound.ts';
import { letterText, plainBlackOut, localMail, wholeHouse } from './desk.ts';

// These walk the real page in a real browser. BROWSER_KIT is the path to Playwright's index.mjs; without it they are skipped.
const kit = process.env.BROWSER_KIT, skip = kit ? false : 'no browser here';
const browser = kit ? await (await import(kit)).chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }) : null;
const house = kit ? await wholeHouse() : null;
const pageDir = join(import.meta.dirname, '../page');
const mail = localMail();
const servers: { close(): void }[] = [];

async function site(ask: any, speech: any = null, more = {}) {
  const { db, dataDir } = house!;
  const post = startPost({ db, dataDir, mailer: mail.mailer });
  const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask: house!.ask });
  const company = startCompany({ db, mailer: { ...mail.mailer, send: async (m) => (mail.write(m.to, m.body), { id: 'played' }) }, inbox: 'company@still-knows.example' });
  const server = serve({ post, room, company, day: { db, dataDir, ask: house!.ask, post, room }, speech, blackOut: plainBlackOut, db, dataDir, digs: startDigs({ db, dataDir, ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 } }), pageDir, ...more });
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

// Set PICTURES to a folder to look at the rarer screens with your own eyes.
const look = async (page: any, name: string) => {
  if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`), fullPage: true });
};

const buttons = (page: any): Promise<string[]> => page.locator('main button:visible, main a:visible').allInnerTexts();

// Tab forward to something and press Enter on it, the way someone without a mouse does.
async function press(page: any, words: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if ((await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText?.trim())) === words) return page.keyboard.press('Enter');
  }
  assert.fail(`the keyboard never got to "${words}"`);
}

test('the pencil waits for the photo: no marks before it is there, none if it never comes, then they just appear', { skip }, async () => {
  const pencilled = (page: any): Promise<number> => page.locator('.photo .mark, svg.pencil').count();
  for (const [size, viewport] of [['phone', { width: 390, height: 700 }], ['desk', { width: 1280, height: 850 }]] as const) {
    const { page, errors, done } = await visit(awake, { viewport, extraHTTPHeaders: { 'x-forwarded-for': `10.9.1.${size.length}` } });
    let bring = () => {};
    const held = new Promise<void>((ok) => { bring = ok; });
    await page.route('**/pages/*picture=1', async (route: any) => { await held; await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100"><rect width="850" height="1100" fill="#fff"/></svg>' }); });
    await page.click('text=A letter came');
    await page.waitForSelector('.stamp');
    await page.waitForSelector('.proof .photo');
    await page.waitForTimeout(400);
    assert.equal(await pencilled(page), 0, `${size}: nothing is drawn over an empty picture`);
    bring();
    await page.waitForSelector('.letter .mark');
    await page.waitForSelector('.proof .mark');
    if (size === 'desk') await page.waitForSelector('svg.pencil path', { state: 'attached' });
    await look(page, `pencil-${size}`);

    // Photos that never come leave the words and the answer, and no marks.
    await page.unroute('**/pages/*picture=1');
    await page.route('**/pages/*picture=1', (route: any) => route.abort());
    await page.reload();
    await page.waitForSelector('.proof .photo');
    await page.waitForTimeout(600);
    assert.equal(await page.innerText('.stamp'), 'NOT OWED');
    assert.equal(await pencilled(page), 0, `${size}: no picture, no marks`);
    assert.deepEqual(errors, []);
    await done();
  }
});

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

test('ask-out-loud: her voice becomes words she can mend, and his own papers answer', { skip }, async () => {
  const sounds: number[] = [];
  const url = await site(house!.ask, { say: async () => Buffer.alloc(0), ask: async (sound: Buffer) => (sounds.push(sound.length), 'Did he cancel the gym at Pinefield?') });
  const { page, errors, done } = await visit(`${url}#ask`);
  await page.click('text=Ask out loud');
  await page.waitForSelector("text=That's my question");
  await page.waitForTimeout(700);
  await page.click("text=That's my question");
  await page.waitForSelector('text=Is this what you said?');
  assert.ok(sounds[0] > 100);
  assert.equal(await page.inputValue('textarea'), 'Did he cancel the gym at Pinefield?');
  await page.fill('textarea', 'Please cancel my membership Pinefield');
  await page.click('text=Look in his papers');
  await page.waitForSelector('.answers .sheet');
  assert.match(await page.innerText('.answers'), /His paper says….*cancel my membership/s);
  assert.equal(await page.locator('.stamp').count(), 0);
  assert.deepEqual(errors, []);
  await done();
});

test('when the voice is paused she types her question', { skip }, async () => {
  const { page, done } = await visit(`${awake}#ask`);
  await page.click('text=Ask out loud');
  await page.click("text=That's my question");
  await page.waitForSelector('text=My ears are paused. Type your question instead.');
  await page.fill('textarea', 'zeppelin');
  await page.keyboard.press('Enter');
  await page.waitForSelector('text=I found nothing about that');
  await done();
});

test('button-words: each screen has its buttons, word for word', { skip }, async () => {
  const { page, done } = await visit();
  assert.deepEqual(await buttons(page), ['A letter came', 'or try another letter', 'Photograph my own letter']);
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

test('the two computers are shown at work under the answer, and a wake-up only beside the letter it was for', { skip }, async () => {
  let slept: number | null = 3420;
  const url = await site(house!.ask, null, { woke: () => { const now = slept; slept = null; return now; } });
  const { page, errors, done } = await visit(url);
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  const work = await page.innerText('.work');
  assert.match(work, /home was asleep for 57 minutes, and answered in \d+\.\d seconds\. It looked through the papers and checked the answer in \d+\.\d seconds\./);
  assert.match(work, /reader opened the photo of this letter earlier and read its words, with no way out to the internet\.\n/);
  const [stamp, strip] = [await page.locator('.stamp').boundingBox(), await page.locator('.work').boundingBox()];
  assert.ok(strip.y > stamp.y + stamp.height, 'it lies under the answer');
  await page.waitForTimeout(1500);
  await look(page, 'work');
  await page.goto(url);
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  assert.doesNotMatch(await page.innerText('.work'), /asleep/);
  assert.deepEqual(errors, []);
  await done();
});

test('a zero has no line through it, and is as wide as the one it stands in for', { skip }, async () => {
  const { page, errors, done } = await visit(undefined, { extraHTTPHeaders: { 'x-forwarded-for': '10.9.8.2' } });
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  await page.evaluate(() => Promise.all([400, 700].map((w) => (document as any).fonts.load(`${w} 18px Atkinson`, '10'))));
  const seen = await page.evaluate(async () => {
    const rules = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r instanceof CSSFontFaceRule) as CSSFontFaceRule[];
    const own = [400, 700].map((w) => rules.find((r) => r.style.getPropertyValue('font-family') === 'Atkinson' && r.style.getPropertyValue('font-weight') === String(w) && !r.style.getPropertyValue('unicode-range'))!);
    for (const [i, r] of own.entries()) (document as any).fonts.add(await new FontFace('Before', r.style.getPropertyValue('src'), { weight: String([400, 700][i]) }).load());
    const x = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    x.canvas.width = x.canvas.height = 300;
    const middle = (font: string) => {
      x.clearRect(0, 0, 300, 300); x.font = font; x.fillText('0', 20, 250);
      return x.getImageData(20 + Math.round(x.measureText('0').width / 2), 250 - 67, 1, 1).data[3];
    };
    return [400, 700].map((w) => {
      const wide = (font: string) => { x.font = `${w} 18px ${font}`; return ['0', '$89.00', 'PF-20417', '30 November 2009'].map((t) => x.measureText(t).width); };
      return { before: middle(`${w} 200px Before`), now: middle(`${w} 200px Atkinson`), typed: middle('200px "Courier Prime"'), slab: middle('700 200px Zilla'), same: wide('Atkinson').every((n, i) => Math.abs(n - wide('Before')[i]) < 0.05) };
    });
  });
  for (const s of seen) assert.deepEqual(s, { before: 255, now: 0, typed: 0, slab: 0, same: true });
  assert.deepEqual(errors, []);
  await done();
});

// Every wording the strip has had since, in order.
async function stripSaid(page: any): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const all: string[] = (window as any).strip = [];
    new MutationObserver(() => {
      const now = document.querySelector('.work:not([hidden])')?.textContent;
      if (now && now !== all.at(-1)) all.push(now);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as any).strip);
}

test('what it did for the letter earlier is said only when the search is over and it did nothing in it', { skip }, async () => {
  const { page, errors, done } = await visit(undefined, { extraHTTPHeaders: { 'x-forwarded-for': '10.9.8.1' } });
  const said = await stripSaid(page);
  await page.click('text=or try another letter');
  await page.click('.letter-pick >> text=Try to trick it');
  await page.waitForSelector('.stamp');
  const all = await said();
  assert.deepEqual(all.map((w) => /earlier/.test(w)), all.map((_, i) => i === all.length - 1), all.join(' | '));
  assert.match(all[0], /reader is getting ready/);
  assert.deepEqual(errors, []);
  await done();
});

test('his old Word file is opened in the closed computer again beside the search, and the stamp never waits for it', { skip }, async () => {
  const { db } = house!;
  for (const [size, viewport] of [['phone', { width: 390, height: 700 }], ['desk', { width: 1280, height: 850 }]] as const) for (const ends of ['opened', 'left']) for (const letter of ['gym', 'club']) {
    let asked = 0;
    const digs = startDigs({ db, dataDir: house!.dataDir, ask: house!.ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 }, beside: (case_id, paper) => { asked = case_id; tell(db, case_id, 'again', { name: paper.name }); } });
    const { page, errors, done } = await visit(await site(house!.ask, null, { digs }), { viewport, extraHTTPHeaders: { 'x-forwarded-for': `10.9.7.${size.length}` } });
    const said = await stripSaid(page);
    if (letter === 'club') await page.click('text=or try another letter');
    await page.click(letter === 'gym' ? 'text=A letter came' : '.letter-pick >> text=Evergreen');
    await page.waitForSelector('.stamp');
    // From the tap to the answer the strip says what it is doing, and never what it did earlier.
    const all = await said();
    assert.match(all[0], /reader is getting ready to open his old file again, if one matters here\./);
    assert.ok(all.some((w) => w.includes('is opening his old file again now.')) && !all.some((w) => /earlier/.test(w)), all.join(' | '));
    const why = 'Old files can carry hidden orders or viruses, so his old Word file ';
    assert.equal((await page.innerText('.closed')).trim(), `${why}is being opened on a second computer, away from all his other papers.`, 'one line, and the rest under it');
    if (size === 'phone') await page.click('.why-closed > summary');
    else await page.focus('.why-closed > summary').then(() => page.keyboard.press('Enter'));
    assert.match(await page.innerText('.closed'), /other papers\.\s+(cancel pinefield|evergreen cancel)\.doc\s+On its way there/);
    assert.match(await page.innerText('.work'), /reader is opening his old file again now\./);
    if (ends === 'left') {
      tell(db, asked, 'again', { left: true });
      await page.waitForSelector('.closed', { state: 'detached' });
      assert.match(await page.innerText('.work'), /reader opened the photo of this letter earlier and read its words, with no way out to the internet\.\n/);
    } else {
      tell(db, asked, 'again', { woke: null, opened: 812, closed: true, same: true, tries: [{ at: 'https://example.com/', when: Date.UTC(2026, 11, 30, 9, 8, 7), said: 'getaddrinfo EAI_AGAIN example.com' }, { at: 'http://example.com/ at 1.1.1.1', when: Date.UTC(2026, 11, 30, 9, 8, 7), said: "403 Forbidden, policy_denied: This Sprite's network policy does not allow this request." }] });
      await page.waitForSelector('.closed >> text=Being wiped now');
      assert.equal(await page.innerText('.why-closed > summary'), `${why}was opened on a second computer that cannot reach the internet, and that computer is being wiped now.`);
      if (size === 'desk') assert.ok(await page.evaluate(() => document.activeElement?.matches('.why-closed > summary')), 'the keyboard keeps its place while the slip is drawn anew');
      assert.equal(await page.locator('.try dl').first().isVisible(), false);
      await page.click('text=See the try');
      tell(db, asked, 'again', { wiped: 5204 });
      await page.waitForSelector('.closed >> text=Wiped, and back clean');
      assert.match(await page.innerText('.closed'), /a second computer that cannot reach the internet, and that computer was then wiped\.\s.*It opened the file in 0\.8 seconds\..*was refused\..*The same words.*It took 5\.2 seconds\./s);
      assert.match(await page.innerText('.work'), /reader opened his old file again in 0\.8 seconds, with no way out to the internet\. It was wiped, and back clean in 5\.2 seconds\./);
      assert.match(await page.innerText('.try'), /See the try\s+It asked for\s+https:\/\/example\.com\/\s+When\s+2026-12-30 09:08:07 UTC\s+What came back\s+getaddrinfo EAI_AGAIN example\.com\s+It asked for.*403 Forbidden, policy_denied: /s, 'it stays open while the slip is drawn anew');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.match(await page.innerText('.work'), /Who helped OpenRouter’s models read, and a second one checked the answer\. Their keys stay with Fly\.io, on neither of the two computers\./);
      assert.doesNotMatch(await page.innerText('.work'), /Pinecone|Box|Deepgram|AgentMail/, 'what did nothing here is not named');
      const caption = letter === 'club' ? 99 : await page.locator('.caption').evaluate((el: Element) => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(caption >= (size === 'phone' ? 23 : 29), `${caption} is easy to read beside the stamp`);
      const words = await page.locator('.closed strong').first().evaluate((el: Element) => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(words >= 17, 'large enough to notice');
      await look(page, `again-${size}-${letter}`);
      await page.click('text=See the reply');
      await page.waitForSelector('#reply-words');
      if (letter === 'club') assert.equal(await page.locator('.who').count(), 0, 'nobody is introduced whom the reply does not name');
      else {
        const [who, paper] = await Promise.all(['.who', '.reply'].map((w) => page.locator(w).boundingBox()));
        assert.equal(await page.innerText('.who'), 'Carol is Walter’s daughter. She looks after his post.');
        assert.ok(who.y + who.height <= paper.y, 'she is introduced before the reply speaks of her');
      }
      await look(page, `reply-who-${size}-${letter}`);
      await page.goBack();
      await page.waitForSelector('.stamp');
      await page.click('.work >> text=What it did while nobody was here');
      await page.waitForSelector('[data-screen=diary] h1');
    }
    assert.deepEqual(errors, []);
    await done();
  }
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
  await look(page, 'stopped');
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
  await look(page, 'asleep');
  await page.waitForSelector('.stamp');
  assert.equal(await page.isVisible('#asleep'), false);
  await done();

  // With no money left a letter that was read before is played back, and one that never was cannot be opened.
  const tired = await visit(await site(null));
  await tired.page.click('text=A letter came');
  await tired.page.waitForSelector('.steps .recorded');
  assert.match(await tired.page.innerText('.steps .recorded'), /^Recorded run, not live/);
  await tired.page.waitForSelector('.stamp');
  const magnet = () => tired.page.innerText('#sample');
  assert.match(await magnet(), /^Walter is our sample family\. Recorded run, not live\. This ran on /);
  await tired.page.click('text=See the reply');
  await tired.page.waitForSelector('[data-screen=reply] main');
  assert.match(await magnet(), /Recorded run, not live/);
  await tired.page.goto(`${tired.page.url().split('#')[0]}#own`);
  await tired.page.waitForSelector("text=I can't read a new letter until tomorrow");
  assert.match(await magnet(), /live\.$/);
  await tired.page.click('text=Still Knows');
  await tired.page.click('text=or try another letter');
  await tired.page.click('.letter-pick:has-text("Tarnbeck")');
  await tired.page.waitForSelector('[data-screen=failed] h1');
  assert.match(await tired.page.innerText('main'), /resting until tomorrow. Nothing was sent\./);
  await look(tired.page, 'resting');
  await tired.done();
});

test('credit-out-rows: models, mail and voice run out one by one, and the page always has plain words', { skip }, async () => {
  const seed = await visit();
  await seed.page.click('text=A letter came');
  await seed.page.waitForSelector('.stamp');
  await seed.done();

  const enough = async () => { throw new SaidEnough(); };
  const { page, errors, done } = await visit(await site(async () => { throw new NoCredit('the model answered 402'); }, { say: enough, ask: enough }));
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('.stamp'), 'NOT OWED');
  assert.match(await page.innerText('#sample'), /Recorded run, not live/);
  await page.click('text=Read it to me');
  await page.waitForSelector('text=My voice is paused. All the words are here on the page.');
  await page.click('text=See the reply');
  mail.how.next = 'turned away';
  await page.click('text=Yes, send it');
  await page.waitForSelector('.gone h1');
  assert.match(await page.innerText('.gone'), /Not sent yet\.\s+The mail is paused just now\. I'll try again by myself\./);
  assert.ok(await page.locator('main a:visible').count() > 0, 'the rest of the page still works');
  await page.goto(`${page.url().split('#')[0]}#ask`);
  await page.fill('textarea', 'Please cancel my membership Pinefield');
  await page.click('text=Look in his papers');
  await page.waitForSelector('.answers .sheet');
  await page.goto(`${page.url().split('#')[0]}#own`);
  await page.waitForSelector("text=I can't read a new letter until tomorrow");
  assert.doesNotMatch(await page.innerText('body'), /\b(4\d\d|5\d\d|error|undefined)\b/i);
  assert.deepEqual(errors, []);
  await done();
});

test('nothing runs off the side at double size, and calm motion leaves the stamp simply there', { skip }, async () => {
  const { page, done } = await visit();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.equal(await over(), 0);
  await look(page, 'double-mat');
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.stamp')!).animationName), 'none');
  assert.ok(await over() <= 0, `side by side runs over by ${await over()}`);
  await look(page, 'double-stamp');
  await page.click('text=See the reply');
  await page.waitForSelector('.reply');
  assert.ok(await over() <= 0, `the reply runs over by ${await over()}`);
  await look(page, 'double-reply');
  await done();
});

// From the mat to the moment the reply has gone.
async function sendIt(page: any) {
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  await page.click('text=See the reply');
  await page.click('text=Yes, send it');
  await page.waitForSelector('.play');
}

test('a machine that is still waking up is called that, and never "done for today"', { skip }, async () => {
  const { page, done } = await visit();
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  await page.goto(`${page.url().split('#')[0]}#pile`);
  await page.route('**/api/cases/*/*', (r: any) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"waking"}' }));
  await page.click("text=I've dealt with it");
  await page.waitForSelector('text=I was still waking up, so I could not do that. Please try again in a moment.');
  assert.doesNotMatch(await page.innerText('main'), /for today|tomorrow/);
  await done();
});

test('nobody answers, so it writes again and asks first', { skip }, async () => {
  const { page, errors, done } = await visit();
  await sendIt(page);
  assert.deepEqual(await page.locator('.play button').allInnerTexts(), ['Ignore them', "We're looking into it", 'Sorry, our mistake', 'Two weeks later']);
  assert.match(await page.innerText('.play'), /The real daily job, run early for you\./);
  const sent = mail.box.length;
  for (const [turn, more] of [[1, 'We wrote to you on'], [2, 'We wrote to you on']] as const) {
    await page.click('text=Ignore them');
    await page.waitForSelector('text=Now let two weeks go by.');
    await page.click('text=Two weeks later');
    await page.waitForSelector('.reply');
    assert.match(await page.innerText('.right'), /Nobody answered\. So I've written another letter\. Nothing goes until you say yes\./);
    assert.ok((await page.innerText('.reply')).includes(more));
    assert.equal(mail.box.length, sent + turn - 1);
    await page.click('text=Yes, send it');
    await page.waitForSelector('.play');
    assert.equal(await page.locator('.inbox li').count(), turn + 1);
  }
  await page.click('text=Two weeks later');
  await page.waitForSelector('[data-screen=ending] h1');
  assert.match(await page.innerText('main'), /Still no answer\..*This one needs you now\./s);
  await page.click("text=I've dealt with it");
  await page.waitForSelector('text=Put away.');
  assert.equal(mail.box.length, sent + 2);
  assert.deepEqual(errors, []);
  await done();
});

test('what the company writes lands in the inbox, and only a clear answer settles it', { skip }, async () => {
  const { page, errors, done } = await visit();
  await sendIt(page);
  await page.click("text=We're looking into it");
  await page.waitForSelector('.theirs');
  assert.match(await page.innerText('.theirs'), /They wrote back.*We are looking into it and will be in touch\..*They replied, but did not answer\./s);
  await page.click('text=Two weeks later');
  await page.waitForSelector('.reply');
  assert.match(await page.innerText('.right'), /They replied, but did not answer\. So I've written another letter\./);
  await page.click('text=Yes, send it');
  await page.waitForSelector('.play');
  await page.click('text=Sorry, our mistake');
  await page.waitForSelector('[data-screen=ending] h1');
  assert.match(await page.innerText('main'), /Settled\..*Nothing is owed for January to March 2010\./s);
  assert.match(await page.innerText('.inbox'), /You wrote on.*We are looking into it.*We wrote to you on.*Sorry, our mistake/s);
  assert.deepEqual(errors, []);
  await done();
});

test('they replied and did not answer: she can write again at once, or see what to check', { skip }, async () => {
  const { page, errors, done } = await visit();
  await sendIt(page);
  assert.equal(await page.locator('.next').count(), 0);
  for (const round of [1, 2]) {
    await page.click("text=We're looking into it");
    await page.waitForSelector('.next');
    assert.match(await page.innerText('.next'), /They replied, but did not answer\.\s+You can write again now\..*Either way I ask you first\..*the number from an older bill/s);
    await look(page, `next-step-${round}`);
    await page.click('text=Write to them again now');
    await page.waitForSelector('.reply');
    assert.match(await page.innerText('.right'), /They replied, but did not answer\. So I've written another letter\./);
    await page.click('text=Yes, send it');
    await page.waitForSelector('.play');
    assert.equal(await page.locator('.next').count(), 0, 'the letter that just went has no answer');
  }
  await page.click("text=We're looking into it");
  await page.waitForSelector('.next');
  assert.match(await page.innerText('.next'), /I have written three times about this one\. The next step is yours\..*say in writing if anything is owed/s);
  assert.equal(await page.locator('.next button').count(), 0);
  assert.deepEqual(errors, []);
  await done();
});

test('asked about paying, it puts the newest bill first and says a bill is no proof', { skip }, async () => {
  const { page, errors, done } = await visit(`${awake}#ask`);
  await page.fill('textarea', 'When did he last pay the house insurance, and how much?');
  await page.click('text=Look in his papers');
  await page.waitForSelector('.answers .sheet');
  assert.match(await page.innerText('.answers'), /^house insurance 2026\.jpg.*\$612\.00.*This is a bill\. A bill is not proof that he paid\./s);
  await look(page, 'ask-insurance');
  await page.fill('textarea', 'What is his blood type?');
  await page.click('text=Look in his papers');
  await page.waitForSelector('text=I found nothing about that in his papers.');
  assert.equal(await page.locator('.answers .sheet').count(), 0);
  assert.equal((await page.request.get(new URL(await page.getAttribute('link[rel=icon]', 'href'), awake).href)).status(), 200);
  assert.deepEqual(errors, []);
  await done();
});

test('the pile holds every letter, and a second one from the same company is kept with the first and never wears its stamp', { skip }, async () => {
  const { page, errors, done } = await visit();
  await page.goto(`${awake}#pile`);
  await page.waitForSelector('[data-screen=pile] h1');
  assert.match(await page.innerText('main'), /No letters yet\./);

  // The diary is one tap away, and tells what woke it and what it did.
  const at = Date.now() - 9 * 3600_000;
  const line = house!.db.prepare('INSERT INTO log(at, kind, text, public) VALUES (?, ?, ?, 1)');
  line.run(at, 'mail', 'mail came and woke me after 57 minutes asleep');
  line.run(at + 1, 'mail', 'a letter was sent on by mail');
  line.run(at + 60_000, 'wake', 'woke after 3 minutes asleep');
  house!.db.prepare("INSERT INTO jobs(kind, state, started, ended, exit_code, trigger) VALUES ('daily', 'done', ?, ?, 0, 'cron')").run(at + 120_000, at + 121_000);
  await page.click('text=What it did while nobody was here');
  await page.waitForSelector('[data-screen=diary] h1');
  await page.waitForTimeout(800);
  assert.match(await page.innerText('main'), /Its daily job started\..*Woke after 57 minutes asleep\. Mail came\.\s+Found a letter sent on by mail\..*It woke one other time that day\./s);
  await look(page, 'diary');
  await page.goto(`${awake}#pile`);
  await page.click('text=Back to the mat');
  await sendIt(page);
  const id = Number(page.url().match(/letter\/(\d+)/)![1]);
  const { db } = house!;
  const { visit_id } = db.prepare('SELECT visit_id FROM cases WHERE id = ?').get(id) as { visit_id: string };
  const text = letterText('pinefield').replace('2 December', '20 December').replace('January to March 2010', 'January to March 2009');
  const paper = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, pages, added) VALUES ('family', ?, 'their second letter', 'again.jpg', 1, 'done', 'demand', 1, 0)").run(visit_id).lastInsertRowid);
  db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?, 1, 0, ?, ?)').run(paper, text.length, text);
  const late = openLetter(db, paper, visit_id).case_id;
  assert.notEqual(late, id);
  await page.goto(`${awake}#pile`);
  await page.waitForSelector('.stack li');
  assert.equal(await page.locator('.stack').first().locator('> li').count(), 1);
  assert.equal(await page.locator('.stack').first().locator('.small-stamp').count(), 0, 'the new one has no answer, so no stamp lies on top');
  assert.match(await page.innerText('.stack'), /Not looked into yet\..*They have written 2 times\..*Brindlemoth.*Answer: not owed\./s);
  await look(page, 'pile-again');

  // The earlier letter says first that they have written again, on every screen of it, and on paper too.
  await page.goto(`${awake}#letter/${id}/reply`);
  await page.waitForSelector('.play');
  assert.match(await page.innerText('.since'), /They have written again since\. This page is about the earlier letter/);
  await page.click('text=Back to the letter');
  await page.waitForSelector('[data-screen=side] .stamp');
  await look(page, 'earlier-letter');
  for (const media of ['screen', 'print']) {
    await page.emulateMedia({ media });
    const [note, stamp] = [await page.locator('.since').boundingBox(), await page.locator('.stamp').boundingBox()];
    assert.ok(note!.y + note!.height <= stamp!.y, `${media}: the note comes before the stamp`);
  }
  await page.emulateMedia({ media: 'screen' });

  // The new letter has nothing of the earlier answer at the top, whether it is being looked into, stuck, or out of money.
  await page.route(`**/api/cases/${late}/events`, (r: any) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"resting"}' }));
  await page.click('text=See the new letter');
  await page.waitForSelector('.history');
  await look(page, 'new-letter');
  for (const media of ['screen', 'print']) {
    await page.emulateMedia({ media });
    assert.equal(await page.locator('.stamp').count(), 0);
    assert.match(await page.innerText('main'), /This new letter has no answer yet\. What I said about the earlier one does not count for it\..*What they wrote before.*Answer: not owed\..*What we sent on/s);
  }
  await page.emulateMedia({ media: 'screen' });
  assert.equal(await page.locator('.history li').count(), 1);
  assert.deepEqual(errors, []);
  await done();
});

// A voice note among his papers, about anything at all.
function heSays(words: string, date: string) {
  const { db } = house!;
  const id = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, how, role, pages, added, doc_date) VALUES ('family', 'family', ?, 'Garden/tomatoes.wav', 1, 'done', 'speech', 'paper', 1, 0, ?)").run(words, date).lastInsertRowid);
  db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?, 1, 0, ?, ?)').run(id, words.length, words);
  return id;
}

test('keepsake-closed-only, keepsake-label: one voice note, when it is over and never in the first minute', { skip }, async () => {
  const { page, errors, done } = await visit();
  const { db } = house!;
  const paper = heSays('The tomatoes by the fence are winning.', '2013-08-17');
  heSays('Remind me to cancel the Evergreen.', '2014-01-02');
  await sendIt(page);
  const id = Number(page.url().match(/letter\/(\d+)/)![1]);
  const card = () => page.evaluate((n: number) => fetch(`/api/cases/${n}`).then((r) => r.json()), id);
  const longAgo = () => db.prepare('UPDATE cases SET opened = opened - 61000 WHERE id = ?').run(id);
  longAgo();
  assert.ok(!('keepsake' in await card()) && !('keepsake_in' in await card()), 'nothing while the letter is open');
  db.prepare('UPDATE cases SET opened = ? WHERE id = ?').run(Date.now(), id);
  await page.click('text=Sorry, our mistake');
  await page.waitForSelector('[data-screen=ending] h1');
  assert.equal(await page.locator('.keepsake').count(), 0);
  const early = await card();
  assert.ok(early.keepsake_in > 30 && !early.keepsake, 'nothing in the first minute');

  longAgo();
  await page.reload();
  await page.waitForSelector('.keepsake');
  assert.equal(await page.locator('.keepsake').count(), 1);
  assert.match(await page.innerText('.keepsake'), /^Sample family\. Voice by Deepgram\..*17 August 2013.*The tomatoes by the fence are winning\..*Play\s+Not now/s);
  assert.equal((await card()).keepsake.paper_id, paper);
  await page.click('.keepsake >> text=Not now');
  await page.waitForSelector('.keepsake', { state: 'detached' });
  await page.waitForFunction((n: number) => fetch(`/api/cases/${n}`).then((r) => r.json()).then((c) => !c.keepsake), id);
  await page.reload();
  await page.waitForSelector('[data-screen=ending] h1');
  assert.equal(await page.locator('.keepsake').count(), 0);
  db.prepare("DELETE FROM papers WHERE how = 'speech'").run();
  assert.deepEqual(errors, []);
  await done();
});

test('sound-off-until-tap: nothing is heard before the first tap, and off stays off', { skip }, async () => {
  const context = await browser!.newContext({ viewport: { width: 390, height: 700 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    const w = window as any;
    w.heard = 0;
    w.opened = 0;
    const Real = w.AudioContext;
    w.AudioContext = class extends Real { constructor() { super(); w.opened += 1; } };
    for (const kind of [AudioBufferSourceNode, OscillatorNode]) {
      const sound = Object.getPrototypeOf(new kind(new Real()));
      const start = sound.start;
      sound.start = function (...at: any[]) { w.heard += 1; return start.apply(this, at as any); };
    }
  });
  const page = await context.newPage();
  const count = () => page.evaluate(() => [(window as any).opened, (window as any).heard]);
  await page.goto(awake);
  await page.waitForSelector('main button');
  assert.equal(await page.innerText('#sound'), 'Sound off');
  assert.deepEqual(await count(), [0, 0]);
  await page.click('text=A letter came');
  await page.waitForSelector('.stamp');
  assert.equal(await page.innerText('#sound'), 'Sound on');
  const [opened, heard] = await count();
  assert.ok(opened === 1 && heard > 0);
  await page.click('#sound');
  assert.equal(await page.innerText('#sound'), 'Sound off');
  await page.reload();
  await page.click('text=See the reply');
  await page.click('text=Yes, send it');
  await page.waitForSelector('.play');
  assert.equal(await page.innerText('#sound'), 'Sound off');
  assert.deepEqual(await count(), [0, 0]);
  await context.close();
});

// It opens every sample letter, so it comes last: the resting page needs one that was never read.
test('the pencil line between the letter and his paper never runs through a printed word, at any computer width', { skip }, async () => {
  const drawn = new Set<string>();
  const { page, errors, done } = await visit(awake, { viewport: { width: 1280, height: 850 }, extraHTTPHeaders: { 'x-forwarded-for': '10.9.1.9' } });
  await page.route('**/pages/*picture=1', (route: any) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100"><rect width="850" height="1100" fill="#fff"/></svg>' }));
  await page.click('text=or try another letter');
  const others: string[] = await page.locator('.letter-pick strong').allInnerTexts();
  for (const name of ['A letter came', ...others]) {
    await page.goto(`${awake}#`);
    if (name === 'A letter came') await page.click('text=A letter came');
    else {
      await page.click('text=or try another letter');
      await page.locator('.letter-pick', { hasText: name }).click();
    }
    await page.waitForSelector('.stamp');
    if (!(await page.locator('.proof .photo').count())) continue;
    for (const width of [960, 1024, 1152, 1280, 1366, 1440, 1680, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      // The line is drawn again when the window has its new size, a frame or two after it was asked for.
      await page.evaluate(async (width: number) => {
        while (innerWidth !== width) await new Promise((ok) => setTimeout(ok, 10));
        for (let i = 0; i < 3; i++) await new Promise((ok) => requestAnimationFrame(ok));
      }, width);
      await page.waitForSelector('.letter .mark');
      await page.waitForSelector('.proof .mark');
      await page.waitForSelector('svg.pencil path', { state: 'attached' });
      const met: string[] = await page.evaluate(async () => {
        const path = document.querySelector('svg.pencil path') as SVGPathElement;
        const pair = document.querySelector('.pair')!.getBoundingClientRect();
        const met = [];
        for (const photo of document.querySelectorAll<HTMLElement>('.pair .photo')) {
          // The words as the server says they lie on the paper, put where the photo shows them.
          const img = photo.querySelector('img')!;
          const { lines, says } = await (await fetch(img.src.replace(/\?.*/, ''))).json();
          const { a, b } = new DOMMatrix(getComputedStyle(photo.closest('.sheet')!).transform);
          const [lean, box] = [Math.atan2(b, a), photo.getBoundingClientRect()];
          for (let i = 0; i <= 600; i++) {
            const at = path.getPointAtLength((path.getTotalLength() * i) / 600);
            const [x, y] = [at.x + pair.left - box.left - box.width / 2, at.y + pair.top - box.top - box.height / 2];
            const [px, py] = [(x * Math.cos(lean) + y * Math.sin(lean) + photo.offsetWidth / 2 - img.offsetLeft) / img.offsetWidth, (y * Math.cos(lean) - x * Math.sin(lean) + photo.offsetHeight / 2 - img.offsetTop) / img.offsetHeight];
            lines.forEach((l: number[] | null, n: number) => { if (l && px > l[0] && px < l[2] && py > l[1] && py < l[3]) met.push(says[n]); });
          }
        }
        return [...new Set(met)];
      });
      assert.deepEqual(met, [], `${name} at ${width}`);
      drawn.add(name);
    }
    await look(page, `line-${drawn.size}`);
    await page.setViewportSize({ width: 1280, height: 850 });
  }
  assert.ok(drawn.size >= 3, `${[...drawn]}`);
  assert.deepEqual(errors, []);
  await done();
});
