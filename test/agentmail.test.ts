import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { config } from '../src/config.ts';
import { MailAway, mailerAt, NotTaken, type Mail } from '../src/connectors/agentmail.ts';
import { isSigned, mailDoor } from '../src/home/hook.ts';
import { localAgentMail } from './agentmail.ts';

const [OURS, COMPANY, PRIVATE] = ['walter@mail.example', 'company@mail.example', 'private@mail.example'];
const CASE = 'walter+0123456789abcdef@mail.example';
const mail = (more: Partial<Mail> = {}): Mail => ({ from: CASE, to: COMPANY, subject: 'About account PF-20417', body: 'Nothing is owed.', picture: null, ...more });

async function office(t: TestContext) {
  const there = await localAgentMail(OURS, COMPANY, PRIVATE);
  t.after(there.close);
  return { there, mailer: mailerAt(there.url, OURS, [COMPANY]) };
}

test('a reply goes with its page, and an answer comes back to the address of its case', async (t) => {
  const { there, mailer } = await office(t);
  const { id } = await mailer.send(mail({ picture: { name: 'copy.png', bytes: Buffer.from('a page') } }));
  const got = there.all.find((m) => m.inbox_id === COMPANY);
  assert.deepEqual([got.message_id, got.reply_to, got.attachments], [id, [CASE], [{ filename: 'copy.png', content_type: 'image/png', content: Buffer.from('a page').toString('base64') }]]);
  assert.deepEqual(await mailer.sent(CASE), [{ id, to: COMPANY, body: 'Nothing is owed.' }], 'the line the mail service adds is not ours');
  assert.deepEqual(await mailer.sent('walter+ffff@mail.example'), []);

  await mailer.send(mail({ from: COMPANY, to: CASE, body: 'Sorry, our mistake.' }));
  const [came, ...more] = await mailer.came(0);
  assert.deepEqual([came.from, came.to, came.body, more.length], [`Someone <${COMPANY}>`, [CASE], 'Sorry, our mistake.', 0], 'our own mail is not in the list');
});

test('one that was turned away may go again, one we are not sure of goes once', async (t) => {
  const { there, mailer } = await office(t);
  for (const status of [400, 403, 429]) {
    there.how.next = status;
    await assert.rejects(mailer.send(mail()), NotTaken);
  }
  there.how.next = 503;
  await assert.rejects(mailer.send(mail()), MailAway);
  there.how.cut = true;
  await assert.rejects(mailer.send(mail()), MailAway);
  assert.equal((await mailer.sent(CASE)).length, 1, 'it did go, and the list says so');
  await mailer.send(mail());
  assert.equal(there.all.filter((m) => m.inbox_id === COMPANY).length, 1, 'asked for again, it is the same mail');
  const empty = await office(t);
  empty.there.close();
  await assert.rejects(empty.mailer.send(mail()), NotTaken, 'nobody was there to take it');
});

test('writing again goes under the first mail, and the same words may go twice when they are two mails', async (t) => {
  const { there, mailer } = await office(t);
  const first = await mailer.send(mail());
  await mailer.send(mail({ body: 'We wrote to you.', answers: first.id }));
  const got = there.all.filter((m) => m.inbox_id === COMPANY).at(-1);
  assert.deepEqual([got.in_reply_to, got.reply_to, got.to, got.subject], [first.id, [CASE], [COMPANY], undefined]);
  assert.ok(there.calls.includes(`POST /v0/inboxes/${OURS}/messages/${first.id}/reply`));

  const theirs = (turn: number) => mailer.send(mail({ from: COMPANY, to: CASE, body: 'We are looking into it.', turn }));
  await theirs(1);
  await theirs(1);
  await theirs(2);
  assert.equal((await mailer.came(0)).length, 2);
});

test('no inbox but ours is ever asked for', async (t) => {
  const { there, mailer } = await office(t);
  await assert.rejects(mailer.send(mail({ from: PRIVATE })), NotTaken);
  await assert.rejects(mailer.send(mail({ from: 'walter+../../private@mail.example/x' })), NotTaken);
  assert.deepEqual(there.calls, []);
  await mailer.came(0);
  assert.ok(there.calls.every((c) => c.includes(OURS)));
});

test('a long list comes in pages, each mail is fetched once, and a broken list says so', async (t) => {
  const { there, mailer } = await office(t);
  for (let i = 0; i <= config.mail_per_page; i++) there.carry(COMPANY, { to: [CASE], text: `mail ${i}` });
  assert.equal((await mailer.came(0)).length, config.mail_per_page + 1);
  const before = there.calls.length;
  await mailer.came(0);
  assert.equal(there.calls.length, before + 2, 'two pages and no mail again');
  const last = Date.parse(there.all.at(-1).timestamp);
  assert.deepEqual((await mailer.came(last)).map((m) => m.body), [`mail ${config.mail_per_page}`]);
  there.close();
  await assert.rejects(mailer.came(0), MailAway);
});

// The example the signing service prints on its own page.
const KNOWN = { secret: 'whsec_plJ3nmyCDGBKInavdOK15jsl', body: Buffer.from('{"event_type":"ping","data":{"success":true}}'), at: 1731705121,
  headers: { 'svix-id': 'msg_loFOjxBNrRLzqYUf', 'svix-timestamp': '1731705121', 'svix-signature': 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=' } };

test('a knock counts only with the right signature, over the same words, and not too old', () => {
  const { secret, body, at, headers } = KNOWN;
  const now = at * 1000;
  assert.ok(isSigned(secret, headers, body, now));
  assert.ok(isSigned(secret, { ...headers, 'svix-signature': `v2,abc v1,AAAA ${headers['svix-signature']}` }, body, now));
  assert.ok(!isSigned(secret, headers, Buffer.from(`${body} `), now));
  assert.ok(!isSigned(secret, { ...headers, 'svix-id': 'msg_other' }, body, now));
  assert.ok(!isSigned('whsec_AAAA', headers, body, now));
  assert.ok(!isSigned('', headers, body, now));
  assert.ok(!isSigned(secret, {}, body, now));
  assert.ok(!isSigned(secret, headers, body, now + config.knock_minutes_old * 60_000 + 1000));
});

test('the door opens to one signed knock and to nothing else', async (t) => {
  let knocks = 0;
  let secret: string | null = null;
  const door = mailDoor(() => secret, () => knocks++).listen(0, '127.0.0.1');
  await new Promise((ok) => door.once('listening', ok));
  t.after(() => door.close());
  const url = `http://127.0.0.1:${(door.address() as AddressInfo).port}`;
  const knock = (body: string, path = '/webhook/agentmail', method = 'POST') => {
    const at = String(Math.floor(Date.now() / 1000));
    const code = createHmac('sha256', Buffer.from('c2VjcmV0', 'base64')).update(`m1.${at}.${body}`).digest('base64');
    return fetch(url + path, { method, body: method === 'POST' ? body : undefined, headers: { 'svix-id': 'm1', 'svix-timestamp': at, 'svix-signature': `v1,${code}` } }).then((r) => r.status, () => 0);
  };
  assert.equal(await knock('{}'), 401, 'before we know the secret');
  secret = 'whsec_c2VjcmV0';
  assert.equal(await knock('{}'), 204);
  assert.equal(await knock('{}', '/webhook/agentmail?added=1'), 204, 'with what the gateway adds to the address');
  assert.deepEqual([await knock('{}', '/'), await knock('{}', '/api/log'), await knock('', '/webhook/agentmail', 'GET')], [404, 404, 404]);
  assert.equal((await fetch(`${url}/webhook/agentmail`, { method: 'POST', body: '{}' })).status, 401);
  assert.ok([413, 0].includes(await knock('x'.repeat(config.knock_mb * 1024 * 1024 + 1))));
  assert.equal(knocks, 2);
});

test('the page is behind the same door only while it is switched on, and a knock still works', async (t) => {
  let on = false;
  let knocks = 0;
  const page = createServer((req, res) => void res.writeHead(200).end(`page ${req.url}`));
  const door = mailDoor(() => 'whsec_c2VjcmV0', () => knocks++, () => (on ? page : null)).listen(0, '127.0.0.1');
  await new Promise((ok) => door.once('listening', ok));
  t.after(() => door.close());
  const url = `http://127.0.0.1:${(door.address() as AddressInfo).port}`;
  const get = (path: string) => fetch(url + path).then(async (r) => [r.status, await r.text()]);
  assert.deepEqual(await get('/'), [404, '']);
  on = true;
  assert.deepEqual([await get('/'), await get('/api/cases')], [[200, 'page /'], [200, 'page /api/cases']]);
  assert.equal((await fetch(`${url}/webhook/agentmail`, { method: 'POST', body: '{}' })).status, 401);
  on = false;
  assert.deepEqual([await get('/api/cases'), knocks], [[404, ''], 0]);
});

test('a file in a mail is fetched from the one place we know, and only up to its limit', async (t) => {
  const { there } = await office(t);
  const shelf = createServer((_, res) => void res.end('a photo of a letter'));
  await new Promise<void>((ok) => shelf.listen(0, '127.0.0.1', ok));
  t.after(() => shelf.close());
  const known = `http://127.0.0.1:${(shelf.address() as AddressInfo).port}/attachments/`;
  const mailer = mailerAt(there.url, OURS, [COMPANY], known);
  there.carry(PRIVATE, { to: [OURS], text: 'See this.', attachments: [{ attachment_id: 'f1', filename: 'IMG_1.jpg', content_type: 'image/jpeg', size: 19 }] });
  const [mail] = await mailer.came(0);
  assert.deepEqual(mail.files, [{ id: 'f1', name: 'IMG_1.jpg', size: 19 }]);
  there.how.files = known;
  assert.equal((await mailer.file(mail.id, 'f1', 100))?.toString(), 'a photo of a letter');
  assert.equal(await mailer.file(mail.id, 'f1', 5), null);
  for (const elsewhere of ['https://elsewhere.example/attachments/', known.replace('/attachments/', '/attachments/../'), known.replace('http://', 'http://x@')]) {
    there.how.files = elsewhere;
    await assert.rejects(mailer.file(mail.id, 'f1', 100), MailAway);
  }
});
