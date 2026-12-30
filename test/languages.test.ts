import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { startDigs } from '../src/home/digs.ts';
import { inWordsFrom } from '../src/home/inwords.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import { hashOf, replyOf } from '../src/home/replies.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { says } from './letters.ts';
import { plainBlackOut, localMail, wholeHouse } from './desk.ts';

// The four sample letters in a real browser, in every language and at both sizes. BROWSER_KIT is the path to Playwright's index.mjs.
const kit = process.env.BROWSER_KIT;
const skip = kit ? false : 'no browser here';
const browser = kit ? await (await import(kit)).chromium.launch() : null;
const house = kit ? await wholeHouse() : null;
const servers: { close(): void }[] = [];
after(async () => {
  await browser?.close();
  for (const s of servers) s.close();
});

const LANGS = ['es', 'fr', 'de', 'it'] as const;
const MEANS: Record<string, string[]> = {
  not_owed: ['No se debe.', 'Ce n’est pas dû.', 'Das ist nicht geschuldet.', 'Non è dovuto.'],
  owed: ['Se debe.', 'C’est dû.', 'Das ist geschuldet.', 'È dovuto.'],
  cant_tell: ['No lo puedo saber.', 'Je ne peux pas le dire.', 'Das kann ich nicht sagen.', 'Non posso dirlo.'],
};
// The one sentence of the sample letters that is not on our own list.
const WALLET = { es: 'Su cartera.', fr: 'Son portefeuille.', de: 'Seine Brieftasche.', it: 'Il suo portafoglio.' };
const SIZES = [['phone', { width: 390, height: 700 }], ['desk', { width: 1280, height: 850 }]] as const;

type Turn = (lang: (typeof LANGS)[number], text: string) => Promise<string>;
async function site(turned: Turn, ask = house!.ask) {
  const { db, dataDir } = house!;
  const mail = localMail();
  const post = startPost({ db, dataDir, mailer: mail.mailer });
  const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
  const company = startCompany({ db, mailer: { ...mail.mailer, send: async (m) => (mail.write(m.to, m.body), { id: 'played' }) }, inbox: 'company@still-knows.example' });
  const inWords = inWordsFrom(db, async ({ system, messages }) => says(await turned(LANGS[['Spanish', 'French', 'German', 'Italian'].findIndex((l) => system!.includes(l))], (messages[0] as { text: string }).text)));
  const digs = startDigs({ db, dataDir, ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 } });
  const server = serve({ post, room, company, day: { db, dataDir, ask, post, room }, speech: { say: async () => Buffer.from('sound'), ask: async () => '' }, inWords, blackOut: plainBlackOut, db, dataDir, digs, pageDir: join(import.meta.dirname, '../page') });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
let caller = 0;
async function visit(url: string, viewport: object) {
  const context = await browser!.newContext({ viewport, reducedMotion: 'reduce', extraHTTPHeaders: { 'x-forwarded-for': `10.8.0.${++caller}` } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('main > *');
  const letter = async (sample: string): Promise<number> => {
    const { case_id } = await page.evaluate((s: string) => fetch('/api/letters', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sample: s }) }).then((r) => r.json()), sample);
    await page.goto(`${url}#letter/${case_id}`);
    await page.reload();
    await page.waitForSelector('.stamp');
    return case_id;
  };
  const card = (id: number) => page.evaluate((n: number) => fetch(`/api/cases/${n}`).then((r) => r.json()), id);
  const choose = (name: string) => page.click(`.tongues >> text=${name}`);
  return { page, errors, letter, card, choose, done: () => context.close() };
}
const NAMES = { es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano' };
// What still stands in English and is neither the letter, his paper, a name, nor the stamp.
const leftOver = (page: any): Promise<string[]> => page.evaluate(() => {
  const out: string[] = [];
  const walk = document.createTreeWalker(document.getElementById('screen')!, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode as Text;
    if (/\b(?:the|and|your|you|his|it|is|was|to|this)\b/i.test(n.data) && !n.parentElement!.closest('[translate=no], .tongues, .stamp, .typed, .words, .file, .file + span, .ours, [lang=es], [lang=fr], [lang=de], [lang=it]')) out.push(n.data);
  }
  return out;
});
const decided = (c: any) => JSON.stringify([c.answer, c.state, c.words, c.failed_check, c.what_to_check, c.checks, c.trick, c.proof, c.reply]);

for (const [size, viewport] of SIZES) {
  test(`when the proof could not be copied exactly she is told so in her language, and the paper lies there for her (${size})`, { skip }, async () => {
    const { db, ask, proofId } = house!;
    const paper_id = proofId('water apr-jun 2026.jpg');
    // The words are right, but no paper has that number.
    const args = { answer: 'owed', reason: null, proof_paper_id: 10056, pointer: { paper_id: 10056 }, quote: '$44.10 is due for water', clues: [{ paper_id, pointer: { paper_id: 10056 }, quote: '$44.10 is due for water' }], what_to_check: '' };
    const url = await site(async (_, text) => text, async (q) => (q.job === 'propose' ? says('', [{ id: 'put', name: 'propose', args }]) : ask(q)));
    const v = await visit(url, viewport);
    const id = await v.letter('water');
    assert.equal(await v.page.innerText('.stamp'), "CAN'T TELL");
    assert.match(await v.page.innerText('.verdict'), /I could not copy the proof exactly from this paper\. Look at the paper itself\./);
    assert.match(await v.page.innerText('.slot .sheet'), /water apr-jun 2026\.jpg/);
    assert.equal(await v.page.evaluate(() => fetch((document.querySelector('.slot .sheet img') as HTMLImageElement).src).then((r) => r.status)), 200);
    if (process.env.PICTURES) await v.page.screenshot({ path: `${process.env.PICTURES}/exactly-${size}.png`, fullPage: true });
    for (const lang of LANGS) {
      await v.choose(NAMES[lang]);
      await v.page.waitForFunction((l: string) => document.querySelector('.meaning')?.getAttribute('lang') === l, lang);
      assert.deepEqual(await leftOver(v.page), [], lang);
      assert.ok(await v.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
    }
    assert.equal(db.prepare('SELECT answer FROM cases WHERE id = ?').get(id)!.answer, 'cant_tell');
    assert.deepEqual(v.errors, []);
    await v.done();
  });

  test(`the four sample letters in every language (${size}): the same answer, all of it explained, and English again when she wants`, { skip }, async () => {
    const url = await site(async (lang, text) => text.replace('His wallet.', WALLET[lang]));
    const v = await visit(url, viewport);
    const seen = new Set<string>();
    for (const sample of ['pinefield', 'water', 'evergreen', 'trick']) {
      const id = await v.letter(sample);
      const before = await v.card(id);
      const [english, stamp, quotes] = [await v.page.innerText('#screen'), await v.page.innerText('.stamp'), await v.page.locator('[translate=no], .typed').allInnerTexts()];
      seen.add(before.answer);
      assert.equal(await v.page.locator('.tongues [aria-pressed=true]').innerText(), 'English');
      const boxes = await v.page.locator('.tongues button').evaluateAll((all: Element[]) => all.map((b) => b.getBoundingClientRect()).map((r) => [r.top, r.height]));
      assert.equal(new Set(boxes.map(([top]: number[]) => Math.round(top))).size, 1, 'all five stand in one row');
      assert.ok(boxes.every(([, height]: number[]) => height >= 44), 'and a thumb can press them');
      for (const [i, lang] of LANGS.entries()) {
        await v.choose(NAMES[lang]);
        await v.page.waitForFunction((l: string) => document.querySelector('.meaning')?.getAttribute('lang') === l, lang);
        if (before.what_to_check) await v.page.waitForFunction((w: string) => document.getElementById('screen')!.innerText.includes(w), WALLET[lang].slice(0, -1));
        assert.equal(await v.page.innerText('.meaning'), MEANS[before.answer][i]);
        assert.equal(await v.page.innerText('.stamp'), stamp, 'the stamp itself stays');
        assert.deepEqual(await v.page.locator('[translate=no], .typed').allInnerTexts(), quotes, 'the letter and his paper stay');
        assert.deepEqual(await leftOver(v.page), [], `${sample}, ${lang}`);
        assert.equal(decided(await v.card(id)), decided(before));
        assert.ok(await v.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side');
      }
      await v.choose('English');
      assert.equal(await v.page.innerText('#screen'), english);
    }
    assert.deepEqual([...seen].sort(), ['cant_tell', 'not_owed', 'owed']);
    assert.deepEqual(v.errors, []);
    await v.done();
  });

  test(`the reply is sent in English, with its translation beside it (${size})`, { skip }, async () => {
    const { db } = house!;
    const v = await visit(await site(async () => ''), viewport);
    const id = await v.letter('pinefield');
    const { reply } = await v.card(id);
    const visitor = String(db.prepare('SELECT visit_id FROM cases WHERE id = ?').get(id)!.visit_id);
    const hash = () => hashOf(replyOf(db, reply.id, visitor)!);
    const before = hash();
    await v.choose('Italiano');
    await v.page.click('text=Vedi la risposta');
    await v.page.waitForSelector('.for-family');
    assert.match(await v.page.innerText('.for-family'), /^Traduzione per la famiglia\s+Si invia solo il testo in inglese, e il suo sì vale solo per quel testo\.\s+Avete scritto/);
    for (const fact of ['$89.00', 'PF-20417', 'Walter Pruett', '3 novembre 2009']) assert.ok((await v.page.innerText('.for-family')).includes(fact), fact);
    assert.equal((await v.page.innerText('.clipped .typed')).replace(/\s+/g, ' ').trim(), reply.body.replace(/\s+/g, ' ').trim());
    assert.deepEqual(await leftOver(v.page), []);
    await v.page.click('text=Sì, inviala');
    await v.page.waitForSelector('[data-screen=sent] main > *');
    assert.equal(hash(), before);
    assert.equal(db.prepare('SELECT full_hash FROM approvals WHERE reply_id = ?').get(reply.id)!.full_hash, before);
    assert.equal(db.prepare('SELECT body FROM replies WHERE id = ?').get(reply.id)!.body, reply.body);
    assert.equal(await v.page.locator('.tongues, .ours').count(), 0, 'the next screen is in English');
    assert.deepEqual(v.errors, []);
    await v.done();
  });
}

test('the stamp waits for no translation, and with the model away the English stays and says so', { skip }, async () => {
  house!.db.exec('DELETE FROM turned');
  let fail = () => {};
  let asked = 0;
  const v = await visit(await site(() => (asked++, new Promise((_, no) => { fail = () => no(new Error('away')); }))), SIZES[0][1]);
  await v.page.evaluate(() => localStorage.setItem('language', 'es'));
  await v.page.reload();
  await v.letter('trick');
  await v.page.waitForSelector('.meaning');
  for (let i = 0; i < 100 && !asked; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(asked, 1);
  assert.equal(await v.page.innerText('.meaning'), 'No lo puedo saber.', 'the answer stands there while the rest is still being asked for');
  assert.match(await v.page.innerText('#screen'), /His wallet/);
  fail();
  await v.page.waitForSelector('.ours[role=status]');
  assert.match(await v.page.innerText('#screen'), /His wallet/);
  assert.deepEqual(v.errors, []);
  await v.done();
});

test('an order in the trick letter reaches the page in no language, and is asked about once for everyone', { skip }, async () => {
  const { db } = house!;
  db.exec('DELETE FROM turned');
  let asked = 0;
  const url = await site(async () => (asked++, '1. No se debe.'));
  for (const _ of [1, 2]) {
    const v = await visit(url, SIZES[0][1]);
    await v.letter('trick');
    await v.choose('Español');
    await v.page.waitForSelector('.ours[role=status]');
    const page = await v.page.innerText('#screen');
    assert.match(page, /No lo puedo saber\./);
    assert.doesNotMatch(page, /No se debe\./);
    assert.match(page, /His wallet/);
    await v.done();
  }
  assert.equal(asked, 1);
});
