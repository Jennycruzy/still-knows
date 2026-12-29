import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { atWork } from '../src/home/atwork.ts';
import type { CaseRow } from '../src/home/cases.ts';
import { diary } from '../src/home/diary.ts';
import { startDigs } from '../src/home/digs.ts';
import { stepsSince, tell } from '../src/home/events.ts';
import { askBeside, comingClean, handSample, keepFile, openBeside } from '../src/home/intake.ts';
import { blackOutAt, readerAt, ReaderAway, type Reader } from '../src/home/reader_client.ts';
import { openLetter } from '../src/home/repeats.ts';
import { serve } from '../src/home/routes.ts';
import type { PaperRow } from '../src/home/search.ts';
import { startPost } from '../src/home/send.ts';
import { localMail, plainReader, wholeHouse } from './desk.ts';

const house = await wholeHouse();
const { db, dataDir } = house;
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// Here his papers are read as plain words. On home the closed machine turned his Word files into words.
db.prepare("UPDATE papers SET how = 'converted' WHERE name LIKE '%.doc'").run();
const old = db.prepare('SELECT * FROM papers WHERE name = ?').get('cancel pinefield.doc') as PaperRow;
const reads = (id: number) => (db.prepare('SELECT * FROM chunks WHERE paper_id = ? ORDER BY id').all(id) as { page: number; char_start: number; char_end: number; text: string }[]).map((c) => ({ ...c, box: null }));

// The other machine, as home sees it: what it was asked to open, in order, and what it says.
function machine(more: { slow?: number; away?: boolean; words?: (all: ReturnType<typeof reads>) => ReturnType<typeof reads>; wipes?: number } = {}) {
  const opened: string[] = [];
  let open = 0;
  const read: Reader = Object.assign(async (...a: Parameters<Reader>) => {
    assert.equal(open++, 0, 'one file at a time');
    await pause(more.slow ?? 5);
    open--;
    if (more.away) throw new ReaderAway();
    opened.push(a[1]);
    if (a[1] !== old.name) return { ...(await plainReader(...a)), took: { woke: null, opened: 400, closed: true } };
    assert.ok(a[3]?.wipe && a[3].within === config.beside_seconds, 'wiped after, and never waited for longer than that');
    return { how: 'converted' as const, pages: [], chunks: (more.words ?? ((c) => c))(reads(old.id)), more_pages: 0, took: { woke: 5512, opened: 812, closed: true } };
  }, { clean: async () => { await pause(more.wipes ?? 5); return 5204; } });
  return { read, opened };
}

let visitors = 0;
function lives() {
  const id = `beside${visitors++}`.padEnd(22, 'v');
  db.prepare("INSERT INTO archives(id, kind, created) VALUES (?, 'visit', ?)").run(id, Date.now());
  return id;
}
function taps(sample: 'pinefield' | 'water' = 'pinefield') {
  const visit_id = lives();
  const { case_id } = openLetter(db, handSample(db, dataDir, sample, visit_id)!.id, visit_id) as { case_id: number };
  return { visit_id, case_id };
}
const workOf = (case_id: number, now?: number) => {
  const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(case_id) as CaseRow;
  const paper = db.prepare('SELECT p.* FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = ?').get(case_id) as PaperRow & { added: number };
  return atWork(db, row, paper, now);
};
const again = (case_id: number) => stepsSince(db, case_id, 0).filter((s) => s.event === 'again').map((s) => s.data);
const nobody = () => ({ writeHead() {}, write() {}, end() {}, on() {} }) as any;
async function through(read: Reader) {
  while (await openBeside(db, dataDir, read));
  await comingClean();
}
const digsWith = (beside?: (case_id: number, paper: PaperRow) => void) => startDigs({ db, dataDir, ask: house.ask, day: 100, limits: { steps: 25, spend: 0.2, seconds: 120 }, beside });
async function judged(case_id: number) {
  while (!stepsSince(db, case_id, 0).some((s) => s.event === 'reply_ready')) await pause(10);
}

test('the search picks his old Word file, and the closed machine opens it again in that very run', async () => {
  const { read, opened } = machine();
  const { visit_id, case_id } = taps();
  const digs = digsWith((id, paper) => void askBeside(db, id, paper));
  await digs.watch(case_id, visit_id, true, 0, nobody());
  await judged(case_id);
  assert.equal(workOf(case_id).again!.waiting, true, 'the answer is there already, and did not wait for it');
  await through(read);
  assert.deepEqual(opened, [old.name]);
  assert.deepEqual(workOf(case_id).again, { name: old.name, woke: 5512, opened: 812, closed: true, same: true, wiped: 5204, waiting: false, wiping: false });
  assert.ok(diary(db).every((w) => w.did.every((d) => d.what !== 'wiped')), 'it is not told as a file of a visitor');
  // The line to the page was lost, and what came after the answer does not start the letter again.
  const last = stepsSince(db, case_id, 0).at(-1)!;
  assert.equal(last.event, 'again');
  db.prepare("UPDATE cases SET state = 'stuck' WHERE id = ?").run(case_id);
  await digs.watch(case_id, visit_id, true, last.seq, nobody());
  assert.equal(stepsSince(db, case_id, last.seq).length, 0);
});

test('three people tap at once: one opening serves all three, and each is told', async () => {
  const { read, opened } = machine({ slow: 60 });
  const three = [taps(), taps(), taps()];
  for (const { case_id } of three) askBeside(db, case_id, old);
  const late = taps();
  const busy = openBeside(db, dataDir, read);
  await pause(20);
  askBeside(db, late.case_id, old); // it asked after that opening had begun, so it is not told that one was for it
  await busy;
  for (const { case_id } of three) assert.equal(workOf(case_id).again!.opened, 812);
  assert.equal(workOf(late.case_id).again!.waiting, true);
  await through(read);
  assert.deepEqual(opened, [old.name, old.name]);
  for (const { case_id } of [...three, late]) assert.deepEqual([workOf(case_id).again!.same, workOf(case_id).again!.wiped], [true, 5204]);
});

test("a visitor's own letter goes first", async () => {
  const { read, opened } = machine();
  const { case_id } = taps();
  askBeside(db, case_id, old);
  const visit = lives();
  keepFile(db, dataDir, { archive_id: visit, visit_id: visit, folder: 'letters', name: 'hers.txt', bytes: Buffer.from('Please pay us $12.00 by Friday.'), role: 'demand' });
  await through(read);
  assert.deepEqual(opened.filter((n) => n !== 'nothing.txt'), ['hers.txt', old.name]);
  assert.equal(workOf(case_id).again!.same, true);
});

test('away, busy or late, it is left out, and only what was asked is dropped', async () => {
  const { case_id } = taps();
  askBeside(db, case_id, old);
  await through(machine({ away: true }).read);
  assert.deepEqual(again(case_id).at(-1), { left: true });
  assert.equal(workOf(case_id).again, undefined);

  const slow = taps();
  askBeside(db, slow.case_id, old);
  const { read, opened } = machine();
  const real = Date.now;
  Date.now = () => real() + (config.beside_waits_seconds + 1) * 1000;
  await through(read).finally(() => { Date.now = real; });
  assert.deepEqual([opened, workOf(slow.case_id).again], [[], undefined]);

  // Home went to sleep in the middle. The page does not wait for ever.
  const cut = taps();
  tell(db, cut.case_id, 'again', { name: old.name });
  assert.equal(workOf(cut.case_id).again!.waiting, true);
  assert.equal(workOf(cut.case_id, Date.now() + 10 * 60_000).again, undefined);
});

test('words that are not the same are never called the same', async () => {
  const { case_id } = taps();
  askBeside(db, case_id, old);
  const error = console.error;
  const said: string[] = [];
  console.error = (words) => said.push(String(words));
  await through(machine({ words: (all) => all.map((c, i) => (i ? c : { ...c, text: `${c.text} ` })) }).read).finally(() => { console.error = error; });
  assert.equal(workOf(case_id).again!.same, false);
  assert.match(said.join('\n'), /are not the ones that were kept/);
});

test('only his own old Word files are opened again', () => {
  const { case_id, visit_id } = taps();
  for (const other of [{ ...old, name: 'cancel pinefield.pdf' }, { ...old, how: 'text' }, { ...old, visit_id }, { ...old, archive_id: visit_id }, { ...old, role: 'demand' }]) assert.equal(askBeside(db, case_id, other as PaperRow), false);
  assert.deepEqual(again(case_id), []);
});

test('the other machine is asked once and no longer than it may take, and a page being covered waits its turn', async () => {
  const seen: string[] = [];
  let says = 429;
  let holds = 0;
  const other = createServer(async (req, res) => {
    req.resume();
    seen.push(req.url!.split('?')[0]);
    if (req.url === '/ready') return res.end('ready');
    await pause(holds);
    if (says === 200) return res.end(req.url!.startsWith('/redact') ? '{"png":"Zm9v"}' : '{"how":"locked"}');
    res.writeHead(says).end('{}');
  });
  await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const read = readerAt(at, 0.01);
  await assert.rejects(read(Buffer.from('x'), 'a.doc', 1, { wipe: true, within: 5 }), ReaderAway);
  assert.deepEqual(seen, ['/ready', '/open']);
  [says, holds] = [200, 2000];
  const from = Date.now();
  await assert.rejects(read(Buffer.from('x'), 'a.doc', 1, { wipe: true, within: 0.2 }), ReaderAway);
  assert.ok(Date.now() - from < 1000);

  [says, holds, seen.length] = [429, 0, 0];
  setTimeout(() => { says = 200; }, 80);
  assert.equal((await blackOutAt(at, () => null, 0.02)(Buffer.from('png'), [[0, 0, 1, 1]])).toString(), 'foo');
  assert.ok(seen.length > 1);
  says = 500;
  await assert.rejects(blackOutAt(at, () => null, 0.02)(Buffer.from('png'), []), ReaderAway);
  other.close();
  other.closeAllConnections();
});

test('the other machine is told to get up when a letter is tapped, and the tap does not wait for that', async () => {
  let woken = 0;
  const post = startPost({ db, dataDir, mailer: localMail().mailer });
  const server = serve({ db, dataDir, post, digs: startDigs({ db, dataDir, ask: house.ask }), wake: () => { woken++; }, blackOut: null, pageDir: join(import.meta.dirname, '../page') } as Parameters<typeof serve>[0]);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cookie = (await fetch(at)).headers.getSetCookie()[0].split(';')[0];
  const tap = async () => (await fetch(`${at}/api/letters`, { method: 'POST', headers: { cookie, origin: at }, body: JSON.stringify({ sample: 'pinefield' }) })).status;
  assert.deepEqual([await tap(), woken], [200, 1]);
  assert.deepEqual([await tap(), woken], [200, 1], 'a letter that is already looked into asks for nothing');
  server.close();
  server.closeAllConnections();
});
