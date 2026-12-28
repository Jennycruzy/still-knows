import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { boxAt } from '../src/connectors/box.ts';
import type { Ask } from '../src/connectors/model.ts';
import { getCase, type CaseState } from '../src/home/cases.ts';
import { chaseIfDue } from '../src/home/chase.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startDoor } from '../src/home/door.ts';
import { NOTE, startFamilyCopy } from '../src/home/familycopy.ts';
import { startForwarded } from '../src/home/forwarded.ts';
import { handSample, readWaiting } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { openLetter } from '../src/home/repeats.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { caseView } from '../src/home/view.ts';
import { localBox } from './box.ts';
import { companyModel, emptyHanded, letterText, localMail, sampleModel, takesWords, wholeHouse } from './desk.ts';

// They write again about the same account. The answer to the earlier letter is never the answer to the new one, wherever it is shown.

const FIRST = letterText('pinefield');
const LATER = {
  'other months': FIRST.replace('2 December', '20 December').replace('January to March 2010', 'January to March 2009'),
  'another sum': FIRST.replace('2 December', '20 December').replace('$89.00', '$97.50'),
  'the same again': FIRST.replace('2 December', '20 December'),
};
const DAY = 86_400_000;

const { db, dataDir, proofId } = await wholeHouse();
const mail = localMail();
let model: Ask = companyModel;
const ask: Ask = (q) => model(q);
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
const spoken: string[] = [];
const speech = { say: async (_: string, words: string) => (spoken.push(words), Buffer.from('sound')), ask: async () => '' };
const server = serve({ db, dataDir, digs, post, room, speech, blackOut: null, day: { db, dataDir, ask, post, room }, pageDir: join(import.meta.dirname, '../page') } as any);
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.close(); server.closeAllConnections(); });
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let callers = 0;
async function browser() {
  const cookie = (await fetch(url, { headers: { 'x-forwarded-for': `10.7.${callers >> 8}.${++callers & 255}` } })).headers.get('set-cookie')!.split(';')[0];
  const go = async (method: string, path: string, body?: object) => {
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url }, body: body && JSON.stringify(body) });
    return { code: res.status, body: res.headers.get('content-type') === 'application/json' ? await res.json() as any : null };
  };
  return { id: cookie.split('=')[1], go };
}

let written = 0;
function letter(text: string, visit: string, archive = FAMILY) {
  const paper = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, pages, added) VALUES (?, ?, ?, 'again.jpg', 1, 'done', 'demand', 1, 0)").run(archive, visit, `later ${++written}`).lastInsertRowid);
  db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?, 1, 0, ?, ?)').run(paper, text.length, text);
  return paper;
}
async function firstLetter(visit: string) {
  const { case_id } = openLetter(db, handSample(db, dataDir, 'pinefield', visit)!.id, visit);
  model = sampleModel(db, proofId, 'pinefield', case_id).ask;
  await digs.alone(case_id, visit);
  model = companyModel;
  assert.equal(getCase(db, case_id, visit)!.answer, 'not_owed');
  return case_id;
}

const STATES: CaseState[] = ['new', 'digging', 'stuck', 'judged', 'to_print', 'approved_not_sent', 'waiting', 'chase_ready', 'needs_you', 'closed'];

for (const [what, text] of Object.entries(LATER)) {
  test(`${what}: a new letter gets no answer from the earlier one, whatever has become of that`, async () => {
    for (const state of STATES) {
      const she = await browser();
      const old = await firstLetter(she.id);
      const opened = ['new', 'digging', 'stuck'].includes(state);
      db.prepare('UPDATE cases SET state = ?, answer = CASE WHEN ? THEN NULL ELSE answer END WHERE id = ?').run(state, opened ? 1 : 0, old);
      const was = getCase(db, old, she.id)!;
      const { case_id, again } = openLetter(db, letter(text, she.id), she.id);
      assert.ok(!again && case_id !== old, state);
      assert.deepEqual(getCase(db, old, she.id), was, `${state}: the earlier one is left as it is`);

      const card = (await she.go('GET', `/api/cases/${case_id}`)).body;
      assert.deepEqual([card.answer, card.words, card.proof, card.reply, card.checks, card.to_read], [null, null, null, null, [], true], state);
      assert.deepEqual(card.earlier.map((l: any) => [l.case_id, l.answer, l.amount, l.months]), [[old, opened ? null : 'not_owed', '89.00', 'January to March 2010']], state);
      assert.equal((await she.go('POST', '/api/speech', { case_id })).code, 404, 'there is no answer to read out');

      const pile = (await she.go('GET', '/api/cases')).body.cases;
      assert.deepEqual(pile.map((c: any) => [c.id, c.matter, c.answer]), [[case_id, old, null], [old, old, opened ? null : 'not_owed']], state);
      if (!opened) {
        assert.equal((await she.go('GET', `/api/cases/${old}`)).body.newer.case_id, case_id);
        spoken.length = 0;
        await she.go('POST', '/api/speech', { case_id: old });
        assert.match(spoken[0], /^They have written again since\. This is the answer to the earlier letter, which came on /, state);
      }
      // No money, or it got stuck: still nothing to show for it but plain words.
      db.prepare("UPDATE cases SET state = 'stuck' WHERE id = ?").run(case_id);
      assert.equal((await she.go('GET', `/api/cases/${case_id}`)).body.answer, null);
    }
  });
}

test('the very same letter twice is one letter, as the same picture or as another one', async () => {
  const she = await browser();
  const old = await firstLetter(she.id);
  assert.deepEqual(openLetter(db, handSample(db, dataDir, 'pinefield', she.id)!.id, she.id), { case_id: old, again: true });
  assert.deepEqual(openLetter(db, letter(FIRST, she.id), she.id), { case_id: old, again: true });
  assert.equal((await she.go('GET', '/api/cases')).body.cases.length, 1);
  // Without a day printed on it, it may be a second one.
  const undated = 'Pinefield Health Club. Account PF-20417. $89.00 is still due.';
  assert.notEqual(openLetter(db, letter(undated, she.id), she.id).case_id, openLetter(db, letter(undated, she.id), she.id).case_id);
});

test('the new letter is judged for itself, and its reply needs a yes of its own while the earlier one goes on waiting', async () => {
  const she = await browser();
  const old = await firstLetter(she.id);
  const yes = async (id: number) => {
    const { reply } = caseView(db, getCase(db, id, she.id)!);
    sayYes(db, reply!.id, she.id, giveToken(db, reply!.id, she.id));
    return post.send(reply!.id, she.id);
  };
  assert.equal(await yes(old), 'waiting');
  const { case_id } = openLetter(db, letter(LATER['other months'], she.id), she.id);
  model = emptyHanded(LATER['other months'], case_id);
  await digs.alone(case_id, she.id);
  model = companyModel;
  const top = (await she.go('GET', `/api/cases/${case_id}`)).body;
  assert.deepEqual([top.state, top.answer, top.letter.months, top.inbox.length], ['judged', 'cant_tell', 'January to March 2009', 0]);
  assert.match(top.earlier[0].sent[0].body, /January to March 2010/);
  assert.equal(mail.box.filter((m) => m.body === top.reply.body).length, 0);
  assert.equal(await yes(case_id), 'waiting');
  const [a, b] = [old, case_id].map((id) => getCase(db, id, she.id)!);
  assert.deepEqual([a.answer, a.state, b.answer, b.state], ['not_owed', 'waiting', 'cant_tell', 'waiting']);
  assert.notEqual(a.case_address, b.case_address);

  // Writing again about the earlier one says which months it is about.
  assert.equal(await chaseIfDue(db, ask, a, Date.now() + 20 * DAY), 'chase_ready');
  assert.match(caseView(db, getCase(db, old, she.id)!).reply!.body, /This is still about your earlier letter\. .* nothing is owed for January to March 2010\./);
  // An answer to one settles that one only.
  mail.write(a.case_address!, 'Sorry, our mistake. Account PF-20417. Nothing is owed for January to March 2010.');
  await room.poll();
  assert.deepEqual([old, case_id].map((id) => getCase(db, id, she.id)!.state), ['closed', 'waiting']);
  assert.equal((await she.go('GET', `/api/cases/${case_id}`)).body.earlier[0].back.class, 'answered');
});

test('a letter that came by mail: every place a stamp is shown keeps the answers apart', async (t) => {
  const cloud = localBox();
  t.after(cloud.close);
  const h = await wholeHouse();
  const post = localMail();
  let answers: ((id: number) => Ask) | null = (id) => sampleModel(h.db, h.proofId, 'pinefield', id).ask;
  let one: Ask;
  const ask: Ask = async (q) => {
    if (!answers) throw new Error('no answer today');
    const { id } = h.db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number };
    if (q.job === 'read') one = answers(id);
    return one(q);
  };
  const copy = startFamilyCopy({ db: h.db, dataDir: h.dataDir, box: boxAt(cloud.url, "Dad's post") });
  const forwarded = startForwarded({ db: h.db, dataDir: h.dataDir, mailer: post.mailer, from: ['carol@pruett.example'] });
  const digs = startDigs({ db: h.db, dataDir: h.dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 100 });
  const door = startDoor({ db: h.db, copy, forwarded, digs, read: async () => void (await readWaiting(h.db, h.dataDir, takesWords)) });
  const send = (words: string) => {
    const bytes = Buffer.from(words.padEnd(20 * 1024, ' '));
    const n = post.write(post.mailer.inbox, 'What is this?', { from: 'Carol <carol@pruett.example>', files: [{ id: 'f1', name: 'IMG_0001.jpg', size: bytes.length }] });
    post.files.set(`in-${n} f1`, bytes);
  };
  const cases = () => h.db.prepare('SELECT * FROM cases WHERE visit_id = ? ORDER BY id').all(FAMILY) as any[];
  const note = (c: any) => cloud.words(cloud.inside(c.box_folder).find((f) => f.name === NOTE)!.id) as string;
  send(FIRST);
  await door.look();
  assert.deepEqual(cases().map((c) => c.answer), ['not_owed']);

  // Nothing to look into it with today. The folder of the earlier letter says they wrote again, and there is no answer for the new one.
  answers = null;
  send(LATER['other months']);
  await door.look();
  const [old, late] = cases();
  assert.deepEqual([old.answer, late.answer, late.matter, late.box_folder], ['not_owed', null, old.id, null]);
  assert.match(note(old), /They wrote again\. What is said here is about the earlier letter\./);
  assert.deepEqual([caseView(h.db, late).words, caseView(h.db, late).earlier.length, caseView(h.db, old).newer?.answer], [null, 1, null]);

  // Once it has been looked into it has a folder, an answer and a reply of its own.
  answers = (id) => emptyHanded(LATER['other months'], id);
  await digs.alone(late.id, FAMILY);
  await copy.copyCase(late.id);
  const mine = cases()[1];
  assert.equal(mine.answer, 'cant_tell');
  assert.notEqual(mine.box_folder, old.box_folder);
  assert.doesNotMatch(note(mine), /Not owed/i);
  assert.match(note(mine), /I can't tell\./);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM approvals').get()!.n, 0);
  assert.equal(post.box.length, 0, 'nothing was mailed');
  send(LATER['other months']);
  await door.look();
  assert.equal(cases().length, 2, 'the same letter sent on twice is one');
});
