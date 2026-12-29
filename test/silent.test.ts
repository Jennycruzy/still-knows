import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { config } from '../src/config.ts';
import { getCase } from '../src/home/cases.ts';
import { runDay } from '../src/home/daily.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { inWords } from '../src/home/facts.ts';
import { handSample, pictureOf } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { openLetter } from '../src/home/repeats.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { caseView } from '../src/home/view.ts';
import { localMail, wholeHouse } from './desk.ts';

// "Nobody answered": a case from the pile that everybody can read. The first letter went out, and the daily job wrote the second.
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DAY = 86_400_000;
const { db, dataDir, ask } = await wholeHouse();
const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 } });
const { case_id } = openLetter(db, handSample(db, dataDir, 'pinefield', FAMILY)!.id, FAMILY) as { case_id: number };
await digs.alone(case_id, FAMILY);
const now = () => getCase(db, case_id, FAMILY)!;

const server = serve({ db, dataDir, post, room, digs, day: { db, dataDir, ask, post, room }, speech: { say: async () => Buffer.from('sound'), ask: async () => '' }, blackOut: null, pageDir: join(import.meta.dirname, '../page') });
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const browser = kit ? await (await import(kit)).chromium.launch() : null;
after(async () => {
  await browser?.close();
  server.close();
});
const goTo = async (viewport = { width: 390, height: 700 }) => {
  const page = await (await browser!.newContext({ viewport, reducedMotion: 'reduce' })).newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('main > *');
  return { page, errors };
};

test('with nothing silent in the pile there is no such choice', { skip }, async () => {
  const { page } = await goTo();
  await page.waitForLoadState('networkidle');
  await page.click('text=or try another letter');
  assert.equal(await page.locator('.letter-pick').count(), 3);
  await page.context().close();
});

test('it opens on what was sent and when, and the second letter waits for a yes that a visitor cannot give', { skip }, async () => {
  const { reply } = caseView(db, now()) as any;
  sayYes(db, reply.id, FAMILY, giveToken(db, reply.id, FAMILY));
  assert.equal(await post.send(reply.id, FAMILY), 'waiting');
  // Two days ago, and since then only the clock of the machine.
  db.prepare('UPDATE replies SET posted_at = posted_at - ? WHERE id = ?').run(2 * DAY, reply.id);
  assert.equal(config.chase_days_in_live_test, 1, 'the page says one day');
  assert.equal(config.chase_first_days, 14, 'and two weeks for the others');
  await runDay({ db, dataDir, ask, post, room }, undefined, Date.now() + 2 * DAY);
  assert.equal(now().state, 'chase_ready');
  assert.equal(now().clock_shift_days, 0, 'nobody moved a clock');
  const view = caseView(db, now()) as any;
  // The page that went with it can be looked at, and there is no more to it than looking.
  const picture = pictureOf(dataDir, db.prepare('SELECT * FROM papers WHERE id = ?').get(view.reply.attached_pages[0].paper_id) as any, view.reply.attached_pages[0].page);
  mkdirSync(dirname(picture), { recursive: true });
  writeFileSync(picture, PIXEL);
  const cookie = (await fetch(url)).headers.getSetCookie()[0].split(';')[0];
  const asks = (method: string, path: string, body?: object) => fetch(`${url}api/replies/${view.reply.id}${path}`, { method, headers: { cookie, origin: url.slice(0, -1) }, body: body && JSON.stringify(body) });
  assert.equal((await asks('GET', '/picture')).status, 200);
  for (const [method, path] of [['PUT', ''], ['POST', '/approve'], ['POST', '/posted']]) assert.equal((await asks(method, path, {})).status, 404, `${method} ${path}`);
  const on = (at: number) => inWords(new Date(at).toISOString().slice(0, 10));

  for (const viewport of [{ width: 390, height: 700 }, { width: 1280, height: 850 }]) {
    const { page, errors } = await goTo(viewport);
    await page.click('text=or try another letter');
    await page.click('.letter-pick >> text=Nobody answered');
    await page.waitForSelector('[data-screen=silent] .reply');
    const english = await page.innerText('#screen');
    for (const words of [`The first letter went out on ${on(view.inbox[0].at)}.`, `It woke by itself on ${on(view.reply.drafted)}.`, 'The second letter waits for a yes.', 'nobody moved a clock', `What we sent on ${on(view.inbox[0].at)}`]) assert.ok(english.includes(words), words);
    const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
    assert.equal(flat(await page.innerText('.reply .typed')), flat(view.reply.body));
    assert.equal(flat(await page.innerText('.inbox .typed')), flat(view.inbox[0].body));
    assert.equal(await page.locator('.inbox img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth)), 1, 'with the page that went with it');
    assert.doesNotMatch(english, /@|Yes, send it|Change the words/, 'no address, and nothing a visitor cannot do');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
    if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `silent-${viewport.width}.png`), fullPage: true });
    for (const lang of ['Español', 'Français', 'Deutsch', 'Italiano']) {
      await page.click(`.tongues >> text=${lang}`);
      await page.waitForSelector('.for-family');
      const left = await page.evaluate(() => [...document.querySelectorAll('#screen *')].filter((el) => !el.closest('[translate=no], .tongues, .typed, .ours, [lang]')).flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === 3 && /\b(?:the|and|your|you|his|it|is|was|to|this)\b/i.test(n.nodeValue!)).map((n) => n.nodeValue)));
      assert.deepEqual(left.filter((t: string) => t !== `To: ${view.letter.sender}`), [], lang);
      assert.equal(flat(await page.innerText('.reply .typed')), flat(view.reply.body), 'the letter itself stays');
    }
    await page.click('.tongues >> text=English');
    await page.click('text=Not now');
    await page.waitForSelector('text=Nothing was sent.');
    assert.equal(await page.locator('text=Not now').count(), 0);
    assert.deepEqual([now().state, mail.box.length], ['chase_ready', 1]);
    assert.deepEqual(errors, []);
    await page.context().close();
  }
  await runDay({ db, dataDir, ask, post, room }, undefined, Date.now() + 60 * DAY);
  assert.deepEqual([now().state, mail.box.length, (caseView(db, now()) as any).reply.id], ['chase_ready', 1, view.reply.id], 'no other letter is written while it waits');
});
