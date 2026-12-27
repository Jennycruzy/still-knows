import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { boxAt } from '../src/connectors/box.ts';
import type { Ask } from '../src/connectors/model.ts';
import { startAwake } from '../src/home/awake.ts';
import { getCase } from '../src/home/cases.ts';
import { openLetter } from '../src/home/repeats.ts';
import { FAMILY, type Db } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startDoor } from '../src/home/door.ts';
import { LETTERS_IN, NOTE, startFamilyCopy } from '../src/home/familycopy.ts';
import { handSample, readWaiting } from '../src/home/intake.ts';
import { HER_NOTE } from '../src/home/prompts.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { startVisit } from '../src/home/visits.ts';
import { caseView } from '../src/home/view.ts';
import { madeUpBox } from './box.ts';
import { madeUpReader, sampleModel, wholeHouse } from './desk.ts';

// The family's folder as a way in: a letter dropped there, her words in the note, and what happens when things are away.

const OURS = 'Still Knows';

async function house(t: TestContext, { day = 100, read = madeUpReader }: { day?: number; read?: ReadFile } = {}) {
  const { db, dataDir, proofId } = await wholeHouse();
  const cloud = madeUpBox();
  t.after(cloud.close);
  const asked: string[] = [];
  let model: Ask;
  // Each dig gets a fresh made-up model that knows the letter in hand.
  const ask: Ask = async (q) => {
    asked.push(JSON.stringify(q.messages));
    const { id } = db.prepare("SELECT id FROM cases WHERE state = 'digging'").get() as { id: number };
    if (q.job === 'read' || (q.job === 'propose' && q.messages.length === 1)) model = sampleModel(db, proofId, 'pinefield', id).ask;
    return model(q);
  };
  const open = (more = {}) => startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day, page_wait: 0.05, ...more });
  const copy = startFamilyCopy({ db, dataDir, box: boxAt(cloud.url, OURS) });
  const readAll = async () => void (await readWaiting(db, dataDir, read).catch(() => {}));
  const door = startDoor({ db, copy, digs: open(), read: readAll });
  const drop = (name = 'a letter.jpg', bytes = readFileSync(join(import.meta.dirname, '../fixtures/letters/pinefield.jpg'))) => cloud.add(cloud.named(LETTERS_IN)!.id, name, bytes);
  const cases = () => db.prepare('SELECT id, state, answer FROM cases WHERE visit_id = ? ORDER BY id').all(FAMILY) as { id: number; state: string; answer: string }[];
  const noteOf = (id: number) => cloud.inside(getCase(db, id, FAMILY)!.box_folder!).find((f) => f.name === NOTE)!;
  const log = () => (db.prepare('SELECT text FROM log WHERE public = 1 ORDER BY id').all() as { text: string }[]).map((l) => l.text);
  return { db, dataDir, cloud, door, copy, open, drop, cases, noteOf, log, asked, readAll };
}
const digsOf = (db: Db, id: number) => (db.prepare("SELECT count(*) AS n FROM log WHERE case_id = ? AND kind = 'dig'").get(id) as { n: number }).n;

test('a letter dropped in the folder is read, judged and filed with nobody watching, and waits for her yes', async (t) => {
  const h = await house(t);
  await h.door.look();
  assert.deepEqual(h.cases(), []);
  h.drop();
  await h.door.look();
  const [one, ...more] = h.cases();
  assert.deepEqual([one.state, one.answer, more.length], ['judged', 'not_owed', 0]);
  const reply = h.db.prepare('SELECT id, posted_at FROM replies WHERE case_id = ?').all(one.id) as { id: number; posted_at: number | null }[];
  assert.equal(reply.length, 1);
  assert.equal(reply[0].posted_at, null);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM approvals').get()!.n, 0);
  assert.match(h.cloud.words(h.noteOf(one.id).id), /Not owed/);

  await h.door.look();
  assert.equal(h.cases().length, 1);
  assert.equal(digsOf(h.db, one.id), 1, 'nothing new, so nothing is asked again');
});

test('the same letter gets the same answer, the same checks and the same reply on the page and through the folder', async (t) => {
  const h = await house(t);
  await h.door.look();
  h.drop();
  await h.door.look();
  const { id } = startVisit(h.db, { headers: {}, socket: { remoteAddress: '10.0.0.9' } } as never, { setHeader() {} } as never)!;
  const { case_id } = openLetter(h.db, handSample(h.db, h.dataDir, 'pinefield', id)!.id, id);
  assert.ok(await h.open().alone(case_id, id));
  const seen = (row: { id: number }, who: string) => {
    const v = caseView(h.db, getCase(h.db, row.id, who)!);
    return { words: v.words, checks: v.checks, proof: v.proof?.name, reply: v.reply && (v.reply as unknown as { body: string }).body };
  };
  assert.deepEqual(seen(h.cases()[0], FAMILY), seen({ id: case_id }, id));
});

test('a line she writes in the note brings a fresh look, once, and only as a clue', async (t) => {
  const h = await house(t);
  await h.door.look();
  h.drop();
  await h.door.look();
  const [{ id }] = h.cases();
  assert.ok(!h.asked.some((a) => a.includes(HER_NOTE)));
  const note = h.noteOf(id);
  h.cloud.edit(note.id, `${h.cloud.words(note.id)}Dad moved his gym bag to the garage in 2009.\n`);
  await h.door.look();
  assert.equal(digsOf(h.db, id), 2);
  const told = h.asked.filter((a) => a.includes('Dad moved his gym bag'));
  assert.ok(told.length && told.every((a) => a.includes(HER_NOTE)));
  assert.equal(getCase(h.db, id, FAMILY)!.answer, 'not_owed');
  assert.ok(h.log().some((l) => /^looking again, because you wrote in the case note/.test(l)));
  assert.ok(!h.log().some((l) => l.includes('gym bag')), 'her own words are not in the open log');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM replies WHERE case_id = ?').get(id)!.n, 1, 'one draft waits, the newest');
  await h.door.look();
  assert.equal(digsOf(h.db, id), 2, 'what we wrote ourselves is not news');
});

test('with Box away an answer still stands, and the copy is made later', async (t) => {
  const h = await house(t);
  await h.door.look();
  h.drop();
  await h.copy.takeIn();
  await h.readAll();
  h.cloud.how.next = 503;
  await h.door.look();
  // The way in was closed this time, and nothing was lost.
  await h.door.look();
  assert.equal(h.cases()[0].answer, 'not_owed');
  const { id } = h.cases()[0];
  assert.ok(h.cloud.words(h.noteOf(id).id).includes('Not owed'));
});

test('with no money left today the letter waits, and is looked at another day', async (t) => {
  const h = await house(t, { day: 0.01 });
  await h.door.look();
  h.drop();
  await h.door.look();
  const [{ id, state }] = h.cases();
  assert.deepEqual([state, digsOf(h.db, id)], ['new', 0]);
  await startDoor({ db: h.db, copy: h.copy, digs: h.open({ day: 100 }), read: h.readAll }).look();
  assert.equal(h.cases()[0].answer, 'not_owed');
});

test('a letter that cannot be opened is said so once, and one the reader has not seen yet waits', async (t) => {
  let away = true;
  const h = await house(t, { read: async (bytes, name, pages) => {
    if (away) throw new Error('away');
    return name === 'shut.pdf' ? { how: 'locked' } : madeUpReader(bytes, name, pages);
  } });
  await h.door.look();
  h.drop('shut.pdf', Buffer.from('shut'));
  await h.door.look();
  assert.deepEqual(h.cases(), []);
  away = false;
  await h.door.look();
  await h.door.look();
  assert.deepEqual(h.cases(), []);
  assert.equal(h.log().filter((l) => /could not be opened/.test(l)).length, 1);
});

test('the machine is asked to stay up while a job runs and let go once after, and a job runs without it', async (t) => {
  const at = join(mkdtempSync(join(tmpdir(), 'awake-')), 'api.sock');
  const calls: string[] = [];
  assert.equal(await startAwake(at)(async () => 'done'), 'done');
  const machine = createServer((req, res) => { calls.push(`${req.method} ${req.url}`); res.end('{}'); });
  await new Promise<void>((ok) => machine.listen(at, ok));
  t.after(() => machine.close());
  const awake = startAwake(at);
  await Promise.all([awake(async () => new Promise((ok) => setTimeout(ok, 40))), awake(async () => { throw new Error('no'); }).catch(() => {})]);
  await new Promise((ok) => setTimeout(ok, 40));
  assert.deepEqual(calls, ['POST /v1/self/keep-awake', 'DELETE /v1/self/keep-awake']);
});
