import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { atWork } from '../src/home/atwork.ts';
import { openCase, type CaseRow } from '../src/home/cases.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startSteps, stepsSince, tell } from '../src/home/events.ts';
import { keepFile, readWaiting } from '../src/home/intake.ts';
import { readerAt, wakerOf, type Reader } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { takesWords } from './desk.ts';
import { tempDir } from './tmp.ts';

const dataDir = tempDir('atwork-');
const db = openDb(dataDir);
const visit = 'v'.repeat(22);
db.prepare("INSERT INTO archives(id, kind, created) VALUES (?, 'visit', ?)").run(visit, Date.now());
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const paperOf = (id: number) => db.prepare('SELECT * FROM papers WHERE id = ?').get(id) as { id: number; archive_id: string; added: number };
const caseOf = (id: number) => db.prepare('SELECT * FROM cases WHERE id = ?').get(id) as CaseRow;

function letterFrom(archive: string, name: string) {
  const { id } = keepFile(db, dataDir, { archive_id: archive, visit_id: visit, folder: 'letters', name, bytes: Buffer.from(`Please pay. ${name}`), role: 'demand' });
  const case_id = openCase(db, archive, visit);
  db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?, ?, ?, ?)').run(case_id, visit, id, Date.now());
  return { paper_id: id, case_id };
}

test('the reader is timed as it wakes, opens and comes back clean', async () => {
  const seen: string[] = [];
  let slow = config.reader_was_asleep_ms + 60;
  const after = [429, 0, 400];
  const other = createServer(async (req, res) => {
    req.resume();
    seen.push(req.url!);
    if (req.url === '/ready') {
      await pause(slow);
      return res.end('ready');
    }
    if (req.url !== '/open?pages=0') return res.end(req.url!.includes('wipe=1') ? '{"how":"locked","closed":true}' : '{"how":"locked"}');
    const code = after.shift()!;
    if (!code) return req.destroy(); // it goes away in the middle, as a machine that is wiped does
    res.writeHead(code).end();
  });
  await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
  const read = readerAt(`http://127.0.0.1:${(other.address() as AddressInfo).port}`, 0.01);
  const first = await read(Buffer.from('x'), 'a.jpg', 1, { wipe: true });
  assert.ok(first.took!.woke! >= config.reader_was_asleep_ms);
  assert.ok(first.took!.opened < config.reader_was_asleep_ms);
  assert.deepEqual([first.took!.closed, 'closed' in first], [true, false], 'whether it was refused a way out is kept with the times');
  const clean = await read.clean!();
  assert.ok(clean! >= 200, 'it was asked until it was back');
  assert.equal(after.length, 0);
  slow = 0;
  assert.equal((await read(Buffer.from('x'), 'a.jpg', 1, { wipe: true })).took!.woke, null, 'awake already, so nothing is said of waking');
  seen.length = 0;
  await read(Buffer.from('x'), 'a.jpg', 1, { stay: 'hers' });
  assert.ok(seen.at(-1)!.includes('&stay=hers') && !seen.at(-1)!.includes('wipe'));
  // It is knocked on once, however often somebody is about to bring a letter.
  seen.length = 0;
  const wake = wakerOf(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
  for (let i = 0; i < 4; i++) wake();
  await pause(50);
  assert.deepEqual(seen, ['/ready']);
  seen.length = 0;
  assert.equal('closed' in (await read(Buffer.from('x'), 'a.jpg', 1)).took!, false, 'nothing is said of it when it was not tried');
  assert.equal(seen.length, 1, 'our own papers are not timed');
  other.close();
  other.closeAllConnections();
});

test("a visitor's letter shows what both machines did, and its answer never waits for the wipe", async () => {
  const { paper_id, case_id } = letterFrom(visit, 'mine.txt');
  let clean = (_: number) => {};
  const read: Reader = Object.assign(async (...a: Parameters<Reader>) => ({ ...(await takesWords(...a)), took: { woke: 5564, opened: 827 } }), { clean: () => new Promise<number>((ok) => { clean = ok; }) });
  assert.equal(await readWaiting(db, dataDir, read), 1);
  assert.deepEqual(atWork(db, caseOf(case_id), paperOf(paper_id)), { home: null, reader: { woke: 5564, opened: 827, wiping: true } });

  startSteps(db, case_id);
  db.prepare("UPDATE cases SET state = 'digging' WHERE id = ?").run(case_id);
  // The next file is not opened before the machine is clean.
  letterFrom(visit, 'second.txt');
  let second = false;
  const more = readWaiting(db, dataDir, read).then(() => { second = true; });
  await pause(30);
  assert.equal(second, false);
  clean(5575);
  await more;
  clean(1);
  assert.deepEqual(stepsSince(db, case_id, 0).filter((s) => s.event === 'reader').map((s) => s.data), [{ wiped: 5575 }]);
  await pause(20);
  tell(db, case_id, 'verdict', {});
  const { home, reader } = atWork(db, caseOf(case_id), paperOf(paper_id));
  assert.ok(home! >= 40 && home! < 5000);
  assert.deepEqual(reader, { woke: 5564, opened: 827, wiped: 5575, wiping: false });
  const rows = db.prepare("SELECT text, public FROM log WHERE kind = 'opened'").all() as { text: string; public: number }[];
  assert.ok(rows.length && rows.every((r) => r.public === 0 && !r.text.includes('mine')), 'nothing of the visitor is in it, and nobody else reads it');
});

test('a machine that never says it is clean is not called clean', async () => {
  const { paper_id, case_id } = letterFrom(visit, 'lost.txt');
  const read: Reader = Object.assign(async (...a: Parameters<Reader>) => ({ ...(await takesWords(...a)), took: { woke: null, opened: 500 } }), { clean: async () => null });
  await readWaiting(db, dataDir, read);
  await pause(5);
  assert.deepEqual(atWork(db, caseOf(case_id), paperOf(paper_id)).reader, { woke: null, opened: 500, wiped: null, wiping: false });
});

test('a sample letter and a run played back claim no work that was not done', () => {
  const { paper_id, case_id } = letterFrom(FAMILY, 'sample.jpg');
  const now = () => atWork(db, caseOf(case_id), paperOf(paper_id));
  assert.deepEqual(now(), { home: null, reader: null });
  startSteps(db, case_id);
  tell(db, case_id, 'recorded', { run_at: 1 });
  tell(db, case_id, 'verdict', {});
  assert.equal(now().home, null, 'played back');
  startSteps(db, case_id);
  tell(db, case_id, 'queued', { place: 1 });
  tell(db, case_id, 'verdict', {});
  assert.equal(now().home, null, 'standing in line is not work');
  startSteps(db, case_id);
  tell(db, case_id, 'verdict', {});
  assert.equal(typeof now().home, 'number');
});

test('the request that woke the machine is told how long it slept, once, and it is written down', async () => {
  let slept: number | null = 3420;
  const woke = () => { const now = slept; slept = null; return now; };
  const server = serve({ db, dataDir, woke, digs: startDigs({ db, dataDir, ask: null }), post: startPost({ db, dataDir, mailer: null }), speech: null, blackOut: null, pageDir: `${import.meta.dirname}/../page` });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const told = async () => (await fetch(at)).headers.get('server-timing');
  assert.equal(await told(), 'asleep;dur=3420000');
  assert.equal(await told(), null);
  const rows = db.prepare("SELECT text FROM log WHERE kind = 'wake' AND public = 1").all() as { text: string }[];
  assert.deepEqual(rows.map((r) => r.text), ['someone opened the page and woke me after 57 minutes asleep']);
  server.close();
});
