import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { everyday } from '../fixtures/everyday.ts';
import { PAPERS } from '../fixtures/family.ts';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { boxAt } from '../src/connectors/box.ts';
import type { Ask } from '../src/connectors/model.ts';
import { getCase } from '../src/home/cases.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startDoor } from '../src/home/door.ts';
import { stepsSince } from '../src/home/events.ts';
import { addMonths, holdsName } from '../src/home/facts.ts';
import { LETTERS_IN, startFamilyCopy } from '../src/home/familycopy.ts';
import { startForwarded } from '../src/home/forwarded.ts';
import { readWaiting } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import { CLAIMS } from '../src/home/prompts.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { whoFor } from '../src/home/people.ts';
import { NotAllowed, startPost, COMPANY_BOX } from '../src/home/send.ts';
import { caseView } from '../src/home/view.ts';
import { localBox } from './box.ts';
import { companyModel, letterText, localMail, plainBlackOut, plainReader, sampleModel, takesWords, wholeHouse, type Id } from './desk.ts';

// One letter, three ways in: tapped on the page as a sample, sent to the page as her own photo with her own copies
// of his papers, and dropped in the family folder with nobody at the page. Whatever the way in, the same code must
// read it, look, check, decide and write, and none of the three may send anything before she has said yes.

const { db, dataDir, proofId } = await wholeHouse();

// The sample family's papers are known by name. Anything else is taken as the words of a photo.
const reads: ReadFile = async (bytes, name, pages) => {
  const known = await plainReader(bytes, name, pages);
  return known.how === 'unopened' ? takesWords(bytes, name, pages) : known;
};
let reading: Promise<unknown> = Promise.resolve();
const read = () => (reading = reading.then(() => readWaiting(db, dataDir, reads)));

// The same scripted model whichever way the letter came. It is told which letter, and where the papers are to be found.
let now: { id: Id; paper: (name: string) => number } | null = null;
let model: Ask | null = null;
let asked: string[] = [];
const ask: Ask = async (q) => {
  if (q.job === 'small' || (q.job === 'doubt' && q.system?.includes(CLAIMS.company_cleared))) return companyModel(q);
  if (q.job === 'read') {
    const { id } = db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number };
    model = sampleModel(db, now!.paper, now!.id, id, 0).ask;
  }
  const said = await model!(q);
  asked.push([q.job, ...said.calls.map((c) => c.name)].join(' '));
  return said;
};

const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000, page_wait: 0.05 });
const company = startCompany({ db, mailer: { ...mail.mailer, send: async (m) => (mail.write(m.to, m.body), { id: `played-${mail.letters.length}` }) }, inbox: COMPANY_BOX });
const page = serve({ db, dataDir, post, digs, company, speech: null, blackOut: plainBlackOut, day: { db, dataDir, ask, post, room }, pageDir: join(import.meta.dirname, '../page'), read, unzip: async () => ({ refused: 'no reader here' }) });
await new Promise<void>((ok) => page.listen(0, '127.0.0.1', ok));
after(() => { page.close(); page.closeAllConnections(); });
const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;

const cloud = localBox();
after(cloud.close);
const copy = startFamilyCopy({ db, dataDir, box: boxAt(cloud.url, "Dad's post") });
const door = startDoor({ db, copy, digs, read: async () => void (await read()) });
await door.look();

let callers = 0;
async function browser() {
  const cookie = (await fetch(url, { headers: { 'x-forwarded-for': `10.5.0.${++callers}` } })).headers.get('set-cookie')!.split(';')[0];
  const go = async (method: string, path: string, body?: Buffer | object, name?: string) => {
    const sent = body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body);
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url, ...(name ? { 'x-file-name': encodeURIComponent(name) } : {}) }, body: sent });
    const text = await res.text();
    return { code: res.status, body: res.headers.get('content-type') === 'application/json' ? JSON.parse(text) : text };
  };
  return { id: cookie.split('=')[1], go };
}

// What a way in came to, with everything left out that is only a number of ours.
function cameTo(case_id: number, visit: string, from = db) {
  const row = getCase(from, case_id, visit)!;
  const view = caseView(from, row) as unknown as { proof: { name: string; quote?: string } | null; reply: { id: number; body: string; how: string } | null };
  const letter = from.prepare('SELECT sender, creditor, amount, account, name, period_start, period_end, letter_date FROM letters WHERE case_id = ?').get(case_id);
  const steps = stepsSince(from, case_id, 0);
  return {
    letter, state: row.state, answer: row.answer, reason: row.reason, company: row.company, account: row.account,
    // Word for word as it was decided. On the page a visitor's own letter speaks of "their" papers.
    words: steps.findLast((s) => s.event === 'verdict')?.data.words ?? null, proof: view.proof?.name ?? null,
    checks: from.prepare('SELECT check_id, passed, detail FROM checks c JOIN proposals p ON p.id = c.proposal_id JOIN letters l ON l.id = p.letter_id WHERE l.case_id = ? ORDER BY c.id').all(case_id),
    found: steps.filter((s) => s.event === 'paper_found').map((s) => [s.data.name, s.data.quote]),
    // The steps in the order they were taken. How many papers were laid out at the start depends on how full the shelf is, so those are counted once.
    steps: steps.map((s) => (s.event === 'check' ? `check ${s.data.check} ${s.data.passed}` : s.event)).filter((e, i, all) => e !== 'paper_opened' || all[i - 1] !== 'paper_opened'),
    reply: view.reply && { body: view.reply.body, how: view.reply.how },
    approved: (from.prepare('SELECT count(*) AS n FROM approvals a JOIN replies r ON r.id = a.reply_id WHERE r.case_id = ?').get(case_id) as { n: number }).n,
    sent: (from.prepare("SELECT count(*) AS n FROM messages WHERE case_id = ? AND direction = 'out'").get(case_id) as { n: number }).n,
  };
}
const replyId = (case_id: number) => (db.prepare('SELECT id FROM replies WHERE case_id = ? ORDER BY id DESC').get(case_id) as { id: number }).id;

// Her own copies of his papers. A visit takes twenty files and no more, so she brings what has to do with the
// letter, and enough dated papers after those to show his papers go on as far as the full shelf shows.
const ALL = [...PAPERS, ...everyday()];
const wordsOf = (name: string) => ALL.find((p) => p.name === name)!.text.join('\n');
const ABOUT: Record<Id, RegExp> = { pinefield: /pinefield|PF-20417/i, water: /tarnbeck|3381-07/i, evergreen: /evergreen|EM-5530/i };
function herCopies(id: Id, sample_case: number): string[] {
  const shelf = db.prepare("SELECT name, doc_date FROM papers WHERE visit_id = 'family' AND role = 'paper' AND state = 'done' AND doc_date IS NOT NULL ORDER BY doc_date, id").all() as { name: string; doc_date: string }[];
  const about = ALL.filter((p) => !p.locked && ABOUT[id].test(`${p.name} ${p.text.join(' ')}`)).map((p) => p.name);
  const { company } = db.prepare('SELECT company FROM cases WHERE id = ?').get(sample_case) as { company: string };
  const reach = db.prepare("SELECT p.name, p.doc_date FROM coverage c JOIN papers p ON p.id = c.paper_id WHERE c.archive_id = 'family' AND c.company = ? LIMIT 1").get(company) as { name: string; doc_date: string };
  const names = new Set(about);
  let at = shelf.filter((p) => about.includes(p.name))[0].doc_date;
  while (at < reach.doc_date) {
    const next = shelf.filter((p) => p.doc_date > at && p.doc_date < addMonths(at, 23) && p.doc_date <= reach.doc_date && holdsName(wordsOf(p.name), 'Walter Pruett')).at(-1)!;
    names.add(next.doc_date === reach.doc_date ? reach.name : next.name);
    at = next.doc_date;
  }
  return [...names];
}

type Way = { case_id: number; visit: string; asked: string[]; who?: Awaited<ReturnType<typeof browser>> };
const came = new Map<Id, Record<'sample' | 'own' | 'folder', Way>>();

async function threeWays(id: Id) {
  // 1. The page, a sample letter.
  const a = await browser();
  now = { id, paper: proofId };
  asked = [];
  const tapped = (await a.go('POST', '/api/letters', { sample: id })).body;
  assert.equal((await a.go('GET', `/api/cases/${tapped.case_id}/events`)).code, 200);
  const sample: Way = { case_id: tapped.case_id, visit: a.id, asked, who: a };

  // 2. The page, her own photo of the same letter, with her own copies of his papers.
  const b = await browser();
  const copies = herCopies(id, tapped.case_id);
  assert.ok(copies.length <= 20, `${copies.length} files`);
  for (const name of copies) assert.equal((await b.go('PUT', `/api/papers/${createHash('sha256').update(wordsOf(name)).digest('hex')}`, Buffer.from(wordsOf(name)), name)).code, 200);
  const sent = await b.go('POST', '/api/letters', Buffer.from(letterText(id)), 'IMG_2041.jpg');
  await reading;
  const own_case = (await b.go('GET', `/api/letters/${sent.body.paper_id}`)).body.case_id as number;
  now = { id, paper: (name) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(b.id, name) as { id: number }).id };
  asked = [];
  assert.equal((await b.go('GET', `/api/cases/${own_case}/events`)).code, 200);
  const own: Way = { case_id: own_case, visit: b.id, asked, who: b };

  // 3. The family folder, with nobody at the page.
  now = { id, paper: proofId };
  asked = [];
  cloud.add(cloud.named(LETTERS_IN)!.id, `post ${id}.jpg`, Buffer.from(letterText(id)));
  await door.look();
  const [{ id: folder_case }] = db.prepare('SELECT id FROM cases WHERE visit_id = ? ORDER BY id DESC LIMIT 1').all(FAMILY) as { id: number }[];
  const folder: Way = { case_id: folder_case, visit: FAMILY, asked };

  came.set(id, { sample, own, folder });
  return { sample, own, folder };
}

const EXPECT: Record<Id, [string, string | null]> = { pinefield: ['not_owed', 'cancelled'], water: ['owed', null], evergreen: ['cant_tell', null] };

for (const id of ['pinefield', 'water', 'evergreen'] as const) {
  test(`${id}: tapped as a sample, sent as her own photo or dropped in the family folder, the same letter gets the same answer by the same steps, and the same reply`, async () => {
    const { sample, own, folder } = await threeWays(id);
    const [s, o, f] = [cameTo(sample.case_id, sample.visit), cameTo(own.case_id, own.visit), cameTo(folder.case_id, folder.visit)];
    assert.deepEqual([s.state, s.answer, s.reason], ['judged', ...EXPECT[id]]);

    // The sample and the folder are the same shelf, so they must agree to the letter.
    assert.deepEqual(f, s);
    // The model was asked the same things in the same order, and used the same tools.
    assert.deepEqual(folder.asked, sample.asked);
    assert.deepEqual(own.asked, sample.asked);

    // Her own copy stands on a shelf of its own, with only the papers she brought. The answer, the checks, the steps and the proof are the same.
    // The reply is the same too, but for who signs it and how it speaks of him: a visitor's letter is not from Carol about her father.
    const [his, hers] = [whoFor(FAMILY, 'Walter Pruett'), whoFor(own.visit, 'Walter Pruett')];
    const plain = (body: string, who: typeof his) => body.replace(who.sign, '(signed)').replace(who.again, '(if again)');
    assert.deepEqual({ ...o, reply: o.reply && { ...o.reply, body: plain(o.reply.body, hers) } }, { ...s, reply: s.reply && { ...s.reply, body: plain(s.reply.body, his) } });
    if (s.reply) assert.ok(!o.reply!.body.includes('Carol') && !o.reply!.body.includes('her father'));
    // None of the three ways in said yes for her, and none sent a thing.
    assert.deepEqual([s.approved, o.approved, f.approved, s.sent, o.sent, f.sent], [0, 0, 0, 0, 0, 0]);
    for (const way of [sample, own, folder]) if (s.reply) await assert.rejects(post.send(replyId(way.case_id), way.visit), NotAllowed);
  });
}

test('after her yes the three go the same way on: one reply out, the same answer back, the same end', async () => {
  const { sample, own, folder } = came.get('pinefield')!;
  // Her yes is a tap on the page, with the pass the page gave for that reply. For the folder's letter it is the family's own page.
  for (const way of [sample, own]) {
    const put = await way.who!.go('PUT', `/api/replies/${replyId(way.case_id)}`, {});
    assert.equal((await way.who!.go('POST', `/api/replies/${replyId(way.case_id)}/approve`, { token: put.body.token })).code, 200);
  }
  sayYes(db, replyId(folder.case_id), FAMILY, giveToken(db, replyId(folder.case_id), FAMILY));
  assert.equal(await post.send(replyId(folder.case_id), FAMILY), 'waiting');
  const state = (w: Way) => getCase(db, w.case_id, w.visit)!.state;
  assert.deepEqual([state(sample), state(own), state(folder)], ['waiting', 'waiting', 'waiting']);

  // On this page mail only ever goes to the sample company's inbox, and a visitor's own letter is not mailed at all.
  const out = (w: Way) => db.prepare("SELECT went_to, body, remote_id FROM messages WHERE case_id = ? AND direction = 'out'").all(w.case_id) as { went_to: string; body: string; remote_id: string }[];
  assert.deepEqual([out(sample).length, out(own).length, out(folder).length], [1, 1, 1]);
  assert.deepEqual([...out(sample), ...out(own), ...out(folder)].map((m) => m.went_to), [COMPANY_BOX, COMPANY_BOX, COMPANY_BOX]);
  assert.deepEqual(mail.box.map((m) => m.to), [COMPANY_BOX, COMPANY_BOX]);
  assert.match(out(own)[0].remote_id, /^kept-/);
  assert.equal(out(folder)[0].body, out(sample)[0].body);

  // The company writes back the same words to all three: by mail to the two that were mailed, and kept in the visit for the third.
  const cleared = 'Sorry, our mistake. Account PF-20417 was cancelled from 30 November 2009. Nothing is owed for January to March 2010.';
  for (const way of [sample, own]) assert.equal((await way.who!.go('POST', `/api/cases/${way.case_id}/company`, { what: 'mistake' })).code, 200);
  const played = db.prepare("SELECT body FROM messages WHERE case_id = ? AND direction = 'in'").get(own.case_id) as { body: string };
  mail.write(getCase(db, folder.case_id, FAMILY)!.case_address!, played.body);
  for (const way of [sample, own, folder]) await room.poll(way.case_id);
  const back = (w: Way) => db.prepare("SELECT class, quote, body FROM messages WHERE case_id = ? AND direction = 'in'").all(w.case_id);
  assert.deepEqual(back(folder), back(sample));
  assert.deepEqual(back(own), back(sample));
  assert.equal((back(sample)[0] as { class: string }).class, 'answered');
  assert.ok(played.body.startsWith(cleared.slice(0, 19)));
  assert.deepEqual([state(sample), state(own), state(folder)], ['closed', 'closed', 'closed']);
  const ends = (w: Way) => cameTo(w.case_id, w.visit);
  assert.deepEqual([ends(folder).answer, ends(own).answer, ends(folder).words, ends(own).words], [ends(sample).answer, ends(sample).answer, ends(sample).words, ends(sample).words]);
});

test('a letter forwarded to our address opens a case as a photo of it does', async () => {
  // A photo of the same letter first, to hold the other against.
  const who = await browser();
  now = { id: 'water', paper: proofId };
  const { case_id } = (await who.go('POST', '/api/letters', { sample: 'water' })).body;
  await digs.alone(case_id, who.id);
  const photo = cameTo(case_id, who.id);

  // The family's own shelf in another house, where this letter has not come in yet.
  const own = await wholeHouse();
  let scripted: Ask;
  const itsAsk: Ask = async (q) => {
    if (q.job === 'read') scripted = sampleModel(own.db, own.proofId, 'water', (own.db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number }).id, 0).ask;
    return scripted(q);
  };
  const itsMail = localMail();
  const byMail = startDoor({
    db: own.db, copy: null, read: async () => void (await readWaiting(own.db, own.dataDir, reads)),
    forwarded: startForwarded({ db: own.db, dataDir: own.dataDir, mailer: itsMail.mailer, from: ['carol@family.example'] }),
    digs: startDigs({ db: own.db, dataDir: own.dataDir, ask: itsAsk, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 }),
  });
  const cases = () => own.db.prepare('SELECT id FROM cases').all() as { id: number }[];
  assert.equal(cases().length, 0);
  itsMail.write(itsMail.mailer.inbox, `Forwarded: final notice\n\n${letterText('water')}`, { from: 'Carol <carol@family.example>' });
  await byMail.look();
  assert.equal(cases().length, 1);
  assert.equal(itsMail.box.length, 0);
  const mailed = cameTo(cases()[0].id, FAMILY, own.db);
  for (const part of ['state', 'answer', 'reason', 'company', 'account', 'words', 'checks', 'proof', 'reply', 'approved', 'sent'] as const) assert.deepEqual(mailed[part], photo[part], part);
  assert.deepEqual([mailed.answer, mailed.approved, mailed.sent], ['owed', 0, 0]);
});
