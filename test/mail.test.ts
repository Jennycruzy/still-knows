import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import type { Ask } from '../src/connectors/model.ts';
import { getCase, moveCase } from '../src/home/cases.ts';
import { isAutomatic, startMailroom } from '../src/home/mail.ts';
import { startPost } from '../src/home/send.ts';
import { companyModel, judgedLetter, madeUpMail, wholeHouse } from './desk.ts';
import { says } from './letters.ts';

const { db, dataDir } = await wholeHouse();

const LOOKING = 'Thank you for your message about account PF-20417. We are looking into it and will be in touch.';
const MISTAKE = 'Sorry, our mistake. Account PF-20417 was cancelled from 30 November 2009. Nothing is owed for January to March 2010.';
const STILL = 'We have looked again. The amount on account PF-20417 is still due and must be paid now.';

async function sent(ask: Ask = companyModel, mail = madeUpMail()) {
  const post = startPost({ db, dataDir, mailer: mail.mailer });
  const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
  const visit = randomBytes(32).toString('base64url');
  db.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', ?, ?)").run(visit, Date.now(), Date.now() + 600_000);
  const { case_id, reply } = judgedLetter(db, visit);
  db.prepare("UPDATE letters SET amount = '89.00', account = 'PF-20417', creditor = 'Pinefield Health Club', name = 'Walter Pruett', period_start = '2010-01-01', period_end = '2010-03-31' WHERE case_id = ?").run(case_id);
  sayYes(db, reply, visit, giveToken(db, reply, visit));
  await post.send(reply, visit);
  const now = () => getCase(db, case_id, visit)!;
  const messages = () => db.prepare("SELECT * FROM messages WHERE case_id = ? AND direction = 'in' ORDER BY id").all(case_id) as { class: string | null; quote: string | null; paper_id: number | null }[];
  return { mail, post, room, visit, case_id, reply, now, messages, address: now().case_address! };
}
const saying = (said: unknown, doubt: 'yes' | 'no' = 'no'): Ask => async (q) =>
  q.job === 'small' ? says(typeof said === 'string' ? said : JSON.stringify(said)) : says(JSON.stringify({ author: 'company', author2: null, period: null, end: null, doubt, paper: null, why: 'they only say maybe' }));

test('plus-address-match: a message reaches the case it was written to and no other', async () => {
  const mail = madeUpMail();
  const [a, b] = [await sent(companyModel, mail), await sent(companyModel, mail)];
  assert.notEqual(a.address, b.address);
  mail.write(`Walter <${a.address.toUpperCase()}>`, MISTAKE);
  mail.write('walter@still-knows.example', STILL);
  mail.write('walter+0000000000000000@still-knows.example', STILL);
  await a.room.poll();
  await a.room.poll();
  assert.deepEqual([a.now().state, b.now().state, a.messages().length, b.messages().length], ['closed', 'waiting', 1, 0]);
});

test('an answer sent to the inbox itself finds its case by the mail it answers', async () => {
  const mail = madeUpMail();
  const [a, b] = [await sent(companyModel, mail), await sent(companyModel, mail)];
  const { remote_id } = db.prepare("SELECT remote_id FROM messages WHERE case_id = ? AND direction = 'out'").get(b.case_id) as { remote_id: string };
  mail.write('walter@still-knows.example', MISTAKE, { answers: ['nobody-knows-this', remote_id] });
  await a.room.poll();
  assert.deepEqual([a.now().state, b.now().state], ['waiting', 'closed']);
});

test('reply-classes: cleared closes it, a no needs her, anything else changes nothing', async () => {
  for (const [body, said, state] of [[MISTAKE, 'answered', 'closed'], [STILL, 'refused', 'needs_you'], [LOOKING, 'stalling', 'waiting']] as const) {
    const s = await sent();
    s.mail.write(s.address, body);
    await s.room.poll();
    const [m] = s.messages();
    assert.deepEqual([m.class, s.now().state], [said, state], body);
    assert.equal(m.quote !== null, said !== 'stalling');
    const paper = db.prepare('SELECT role, state, visit_id, doc_date FROM papers WHERE id = ?').get(m.paper_id)!;
    assert.deepEqual({ ...paper }, { role: 'company_message', state: 'done', visit_id: s.visit, doc_date: new Date().toISOString().slice(0, 10) });
  }
  assert.ok(db.prepare("SELECT 1 FROM log WHERE text = 'They replied, but did not answer.' AND public = 1").get());
});

test('an automatic reply is written down, never asked about and never counts', async () => {
  let asked = 0;
  const s = await sent(async (q) => { asked++; return companyModel(q); });
  s.mail.write(s.address, MISTAKE, { headers: { 'Auto-Submitted': 'auto-replied' } });
  s.mail.write(s.address, MISTAKE, { from: 'No Reply <no-reply@still-knows.example>' });
  await s.room.poll();
  assert.deepEqual([asked, s.now().state, ...s.messages().map((m) => m.class)], [0, 'waiting', 'automatic', 'automatic']);
  assert.equal(isAutomatic({ from: 'nora@club.example', headers: { 'auto-submitted': 'no' } }), false);
});

test('unconfirmed-quote-stalls: no broken or doubtful reading ever closes a case', async () => {
  const good = 'Nothing is owed for January to March 2010.';
  const broken: [string, Ask, string?][] = [
    ['not in the form', saying('they cleared it')],
    ['no such class', saying({ class: 'cleared', quote: good })],
    ['words they never wrote', saying({ class: 'answered', quote: 'Your balance is zero and the account is closed.' })],
    ['a no they never wrote', saying({ class: 'refused', quote: 'You must pay all of this money at once.' })],
    ['too few words', saying({ class: 'answered', quote: 'our mistake' })],
    ['no quote', saying({ class: 'answered' })],
    ['a doubt', saying({ class: 'answered', quote: good }, 'yes')],
    ['a second look in the wrong form', async (q) => (q.job === 'small' ? says(JSON.stringify({ class: 'answered', quote: good })) : says('fine'))],
    ['not a promise', saying({ class: 'answered', quote: 'We cannot confirm that nothing is owed.' }, 'yes'), 'We cannot confirm that nothing is owed.'],
    ['our own words sent back', saying({ class: 'answered', quote: 'Nothing is owed on account PF-20417.' }), 'Received, thank you.\nNothing is owed on account PF-20417.'],
    ['quoted lines', saying({ class: 'answered', quote: good }), `We will look.\n> ${good}`],
  ];
  for (const [why, ask, body] of broken) {
    const s = await sent(ask);
    s.mail.write(s.address, body ?? MISTAKE);
    await s.room.poll();
    assert.deepEqual([s.now().state, s.messages()[0].class, s.messages()[0].quote], ['waiting', 'stalling', null], why);
  }
});

test('a mail that said nothing does not stand against the clear answer after it, and a no still does', async () => {
  for (const [first, given] of [[LOOKING, false], [STILL, true]] as const) {
    let second = '';
    const s = await sent(async (q) => {
      if (q.job === 'doubt') second = JSON.stringify(q.messages);
      return companyModel(q);
    });
    s.mail.write(s.address, first);
    await s.room.poll();
    s.mail.write(s.address, MISTAKE);
    await s.room.poll();
    assert.ok(second.includes(MISTAKE));
    assert.equal(second.includes(first), given, first);
    assert.equal(s.messages()[1].class, 'answered');
  }
});

test('an answer from anywhere but where her reply went does not close it', async () => {
  const s = await sent();
  for (const from of ['a@elsewhere.example', 'company@still-knows.example <a@elsewhere.example>', 'a@not-still-knows.example']) s.mail.write(s.address, `${MISTAKE} ${from.length}`, { from });
  await s.room.poll();
  assert.deepEqual([s.now().state, ...s.messages().map((m) => m.class)], ['waiting', 'stalling', 'stalling', 'stalling']);
});

test('when nobody can read it or fetch it, it waits and is read the next time', async () => {
  let down: 'small' | 'doubt' | null = 'small';
  const s = await sent(async (q) => { if (q.job === down) throw new Error('away'); return companyModel(q); });
  s.mail.write(s.address, MISTAKE);
  s.mail.how.listing = false;
  await assert.rejects(s.room.poll());
  s.mail.how.listing = true;
  for (down of ['small', 'doubt'] as const) {
    await s.room.poll();
    assert.deepEqual([s.now().state, s.messages().length, s.messages()[0].class], ['waiting', 1, null]);
  }
  down = null;
  await s.room.poll();
  assert.deepEqual([s.now().state, s.messages().length], ['closed', 1]);
});

test('an open page looks at most once a minute, unless something is on its way', async () => {
  let looks = 0;
  const mail = madeUpMail();
  const { came } = mail.mailer;
  mail.mailer.came = (since) => { looks++; return came(since); };
  const s = await sent(companyModel, mail);
  for (let i = 0; i < 5; i++) await s.room.pageOpen(s.case_id);
  assert.equal(looks, 1);
  s.room.expect(s.case_id);
  await s.room.pageOpen(s.case_id, Date.now() + 3_001);
  await s.room.pageOpen(s.case_id, Date.now() + 70_000);
  assert.equal(looks, 3);
  mail.how.listing = false;
  await s.room.pageOpen(s.case_id, Date.now() + 200_000);
});

test('an answer to a chase that is still going out counts once it has gone', async () => {
  const s = await sent();
  moveCase(db, s.case_id, s.visit, 'chase_due', 'daily');
  s.mail.write(s.address, STILL);
  await s.room.poll();
  assert.equal(s.now().state, 'needs_you');
  s.mail.write(s.address, MISTAKE);
  await s.room.poll();
  assert.equal(s.now().state, 'closed');
  s.mail.write(s.address, STILL);
  await s.room.poll();
  assert.equal(s.now().state, 'closed');
});
