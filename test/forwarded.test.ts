import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Ask } from '../src/connectors/model.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startDoor } from '../src/home/door.ts';
import { sentOn, startForwarded } from '../src/home/forwarded.ts';
import { readWaiting } from '../src/home/intake.ts';
import { letterText, localMail, sampleModel, takesWords, wholeHouse } from './desk.ts';

// A letter sent on by mail gets the same dig, checks and wait for her yes as a photo on the page.

const CAROL = 'Carol <carol@pruett.example>';
const big = (words: string) => Buffer.from(words.padEnd(20 * 1024, ' '));

async function house() {
  const { db, dataDir, proofId } = await wholeHouse();
  const mail = localMail();
  let model: Ask;
  const ask: Ask = async (q) => {
    const { id } = db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number };
    if (q.job === 'read' || (q.job === 'propose' && q.messages.length === 1)) model = sampleModel(db, proofId, 'pinefield', id).ask;
    return model(q);
  };
  const forwarded = startForwarded({ db, dataDir, mailer: mail.mailer, from: ['Carol@Pruett.example '] });
  const door = startDoor({
    db, copy: null, forwarded, digs: startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 100 }),
    read: async () => void (await readWaiting(db, dataDir, takesWords)),
  });
  const attach = (name: string, bytes: Buffer, more = {}, size = bytes.length) => {
    const n = mail.write(mail.mailer.inbox, 'What is this?', { from: CAROL, files: [{ id: 'f1', name, size }], ...more });
    mail.files.set(`in-${n} f1`, bytes);
  };
  const cases = () => db.prepare('SELECT id, state, answer FROM cases WHERE visit_id = ?').all(FAMILY) as { id: number; state: string; answer: string }[];
  const log = () => (db.prepare('SELECT text FROM log WHERE public = 1 ORDER BY id').all() as { text: string }[]).map((l) => l.text);
  return { db, mail, door, attach, cases, log };
}

test('a photo sent on by mail is looked into once and waits for her yes', async () => {
  const h = await house();
  h.attach('IMG_0001.jpg', big(letterText('pinefield')));
  await h.door.look();
  await h.door.look();
  assert.deepEqual(h.cases().map((c) => [c.state, c.answer]), [['judged', 'not_owed']]);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM approvals').get()!.n, 0);
  assert.equal(h.mail.box.length, 0);
  assert.equal(h.log().filter((l) => l === 'a letter was sent on by mail').length, 1);
  assert.ok(!h.log().some((l) => /carol|IMG_0001/i.test(l)));
});

test('a mail that asks for money can be sent on as it is', async () => {
  const h = await house();
  h.mail.write(h.mail.mailer.inbox, `Is this right?\n\n---------- Forwarded message ---------\nFrom: Brindlemoth Accounts <accounts@brindlemoth.example>\nDate: Wed, 2 Dec 2026\nTo: carol@pruett.example\n\n${letterText('pinefield')}`, { from: CAROL });
  await h.door.look();
  assert.deepEqual(h.cases().map((c) => c.answer), ['not_owed']);
});

test('only the family can send a letter on, and an answer from a company is never taken for one', async () => {
  const h = await house();
  const letter = big(letterText('pinefield'));
  h.attach('IMG_0001.jpg', letter, { from: 'Someone <someone@else.example>' });
  h.attach('IMG_0001.jpg', letter, { from: 'carol@pruett.example <someone@else.example>' });
  h.attach('IMG_0001.jpg', letter, { headers: { 'Auto-Submitted': 'auto-replied' } });
  h.attach('IMG_0001.jpg', letter, { to: ['Walter+0123@still-knows.example'] });
  h.mail.write(h.mail.mailer.inbox, 'Merry Christmas, Dad.', { from: CAROL });
  h.attach('logo.png', Buffer.from('tiny'));
  h.attach('party.ics', letter);
  await h.door.look();
  assert.equal(h.cases().length, 0);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM came_by_mail').get()!.n, 0);
});

test('a letter too big is said so once, and with the mail away it is taken in the next time', async () => {
  const h = await house();
  h.attach('huge.pdf', Buffer.from('x'), {}, 60 * 1024 * 1024);
  h.attach('IMG_0001.jpg', big(letterText('pinefield')));
  h.mail.how.listing = false;
  await h.door.look();
  assert.equal(h.cases().length, 0);
  h.mail.how.listing = true;
  await h.door.look();
  await h.door.look();
  assert.equal(h.cases().length, 1);
  assert.equal(h.log().filter((l) => /too big/.test(l)).length, 1);
});

test('what was sent on is parted from what was written above it', () => {
  assert.equal(sentOn('Hello there'), null);
  assert.equal(sentOn('Odd.\n\nBegin forwarded message:\n\n> From: A <a@b.example>\n> Date: 2 December\n> To: me@b.example\n>\n> You owe $5.'), 'From: A <a@b.example>\nDate: 2 December\n\nYou owe $5.');
  assert.equal(sentOn('Odd.\r\nFrom: A\r\nSent: Monday\r\nTo: Me\r\n\r\nYou owe $5.'), 'From: A\nSent: Monday\n\nYou owe $5.');
});
