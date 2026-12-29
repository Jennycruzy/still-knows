import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { build, LETTERS } from '../copy/build.ts';
import { startDigs } from '../src/home/digs.ts';
import { inWordsFrom, LANGUAGES } from '../src/home/inwords.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { localMail, PLAN, wholeHouse, type Id } from './desk.ts';
import { tempDir } from './tmp.ts';

// The backup copy is made here from a home that only has its recordings, and is then opened from a folder on a plain file server.
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const out = tempDir('copy-');
const servers: Server[] = [];
const LIVE = 'https://live.still-knows.example/';
let from = '';
let withModel = '';

const listen = async (server: Server) => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
};

before(async () => {
  const { db, dataDir, ask } = await wholeHouse();
  const post = startPost({ db, dataDir, mailer: localMail().mailer });
  const speech = { say: async (_: string, text: string) => Buffer.from(`said: ${text}`), ask: async () => '' };
  const site = (model: typeof ask | null) => listen(serve({ db, dataDir, post, speech, inWords: inWordsFrom(db, async () => { throw new Error('away'); }), blackOut: null, pageDir: join(import.meta.dirname, '../page'), digs: startDigs({ db, dataDir, ask: model, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 } }) }));
  withModel = await site(ask);
  for (const sample of LETTERS) {
    const cookie = (await fetch(withModel)).headers.getSetCookie()[0].split(';')[0];
    const { case_id } = await (await fetch(`${withModel}api/letters`, { method: 'POST', headers: { cookie, origin: withModel.slice(0, -1) }, body: JSON.stringify({ sample }) })).json();
    await (await fetch(`${withModel}api/cases/${case_id}/events`, { headers: { cookie } })).text();
  }
  from = await site(null);
});
after(() => servers.forEach((s) => s.close()));

test('the copy is made only from recorded runs', async () => {
  await assert.rejects(build({ from: withModel, live: LIVE, out: tempDir('copy-') }), /not played back from a recording/);
  await build({ from, live: LIVE, out });
  const { letters, runs } = JSON.parse(readFileSync(join(out, 'runs/runs.json'), 'utf8'));
  assert.deepEqual(Object.keys(letters), LETTERS);
  assert.deepEqual(LETTERS.map((l) => runs[letters[l]].card.answer), LETTERS.map((l) => PLAN[l as Id].answer));
  for (const run of Object.values(runs) as any[]) assert.ok(run.card.recorded > 0 && run.steps.some((s: any) => s.event === 'recorded'));
});

test('nothing private goes along, and every file it asks for is there', () => {
  const files = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(js|json|html|css|svg)$/.test(f));
  for (const f of files) {
    const text = readFileSync(join(out, f), 'utf8');
    assert.doesNotMatch(text, /agentmail|sprites\.app|sk-[a-z0-9-]{16}|"token"|"inbox_at"|"keepsake"/, f);
    if (/\.(html|css)$/.test(f)) assert.doesNotMatch(text, /["(]\/page\//, `${f} works from a folder of any name`);
  }
  const { runs } = JSON.parse(readFileSync(join(out, 'runs/runs.json'), 'utf8'));
  for (const id of Object.keys(runs)) {
    assert.ok(existsSync(join(out, `runs/case_id-${id}.mp3`)));
    for (const lang of LANGUAGES) assert.ok(runs[id].more[`in/${lang}`].said, `${id} in ${lang}`);
  }
  const pinefield = JSON.parse(readFileSync(join(out, 'runs/runs.json'), 'utf8')).letters.pinefield;
  for (const lang of LANGUAGES) assert.doesNotMatch(readFileSync(join(out, `runs/case_id-${pinefield}-in-${lang}.mp3`), 'utf8'), /Not owed|cancelled/, lang);
});

test('the copy opens from a folder with nothing behind it: letter, search, answer, reply, and nothing it cannot do', { skip }, async () => {
  const asked: string[] = [];
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/svg+xml' };
  const files = await listen(createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    asked.push(`${req.method} ${path}`);
    const file = path.startsWith('/still-knows/') && join(out, path.slice(13) || 'index.html');
    if (!file || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[file.split('.').at(-1)!] ?? 'application/octet-stream' });
    res.end(file.endsWith('.png') ? '<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100"><rect width="850" height="1100" fill="#fff"/></svg>' : readFileSync(file));
  }));
  const browser = await (await import(kit!)).chromium.launch();
  try {
    for (const viewport of [{ width: 390, height: 700 }, { width: 1280, height: 850 }]) {
      const page = await (await browser.newContext({ viewport, reducedMotion: 'reduce' })).newPage();
      page.setDefaultTimeout(20_000);
      const errors: string[] = [];
      page.on('pageerror', (e: Error) => errors.push(e.message));
      page.on('console', (m: any) => m.type() === 'error' && errors.push(m.text()));
      const offered = async () => (await page.locator('button:visible, a:visible').allInnerTexts()).join('|');
      const never = /my own letter|Yes, send it|Change the words|out loud|See the pile|everything I did|try it yourself|nobody was here/;
      await page.goto(`${files}still-knows/`);
      await page.waitForSelector('main > *');
      assert.match(await page.innerText('.sample'), /recording of a real run, from \d+ \w+ \d{4}/);
      assert.equal(await page.getAttribute('.sample a', 'href'), LIVE);
      assert.doesNotMatch(await offered(), never);

      await page.click('text=A letter came');
      await page.waitForSelector('.stamp');
      assert.equal(await page.innerText('.stamp'), 'NOT OWED');
      assert.match(await page.innerText('.sample'), /Recorded run, not live\. This ran on/);
      assert.doesNotMatch(await offered(), never);
      for (const [name, means] of [['Español', 'No se debe.'], ['Français', 'Ce n’est pas dû.'], ['Deutsch', 'Das ist nicht geschuldet.'], ['Italiano', 'Non è dovuto.']]) {
        await page.click(`.tongues >> text=${name}`);
        await page.waitForSelector(`.meaning:has-text("${means}")`);
        assert.equal(await page.innerText('.stamp'), 'NOT OWED');
      }
      await page.click('.tongues >> text=English');
      await page.click('text=See the reply');
      await page.waitForSelector('.reply .typed');
      assert.match(await page.innerText('.reply .typed'), /\w/);
      assert.doesNotMatch(await offered(), never);

      for (const [name, stamp] of [['Evergreen', "CAN'T TELL"], ['Try to trick it', "CAN'T TELL"]]) {
        await page.goto(`${files}still-knows/#`);
        await page.click('text=or try another letter');
        assert.equal(await page.locator('.letter-pick').count(), 2);
        await page.click(`text=${name}`);
        await page.waitForSelector('.stamp');
        assert.equal(await page.innerText('.stamp'), stamp);
        assert.doesNotMatch(await offered(), never);
      }
      for (const away of ['#own', '#ask', '#pile', '#log', '#papers']) {
        await page.goto(`${files}still-knows/${away}`);
        await page.waitForSelector('[data-screen=mat] .doormat');
      }
      assert.deepEqual(errors, []);
    }
    assert.deepEqual(asked.filter((a) => !a.startsWith('GET /still-knows/')), [], 'only files of its own were asked for');
  } finally {
    await browser.close();
  }
});
