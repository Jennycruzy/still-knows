import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Ask } from '../src/connectors/model.ts';
import { MeaningAway, type Meaning } from '../src/connectors/pinecone.ts';
import { openDb } from '../src/home/db.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { wrongIn } from '../measure/check.ts';
import { runSet, totals, type SetLetter } from '../src/home/run_set.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';
import { dayOnTop, inWords } from '../src/home/facts.ts';
import { dueFor, OPEN, putFrom, readAs, says, yesReader } from './letters.ts';
import { tempDir } from './tmp.ts';

// A plain reader and a scripted model that proposes just what each letter's own notes say. It counts; it does not judge a real model.

const read: ReadFile = async (bytes) => {
  const pages = layOut(bytes.toString()).map((s) => ({ ...s.page, png: null }));
  return { how: 'text', pages, chunks: chunksOf(pages), more_pages: 0 };
};

function setUp(names: string[], proposal?: (typeof OPEN)[number]['proposal']) {
  const dataDir = tempDir('set-');
  const db = openDb(dataDir);
  const open = names.map((n) => OPEN.find((o) => o.name === n)!).map((o) => (proposal ? { ...o, proposal } : o));
  let calls = 0;
  const step = new Map<string, number>();
  const ask: Ask = async (q) => {
    calls++;
    // Several letters may be worked on at once, and some have the same words with other papers behind them.
    // The case number tells them apart, and to the second reader the paper it is given.
    const said = q.messages.map((m) => ('text' in m ? m.text : '')).join('\n');
    const alike = open.filter((o) => said.includes(o.letter.trim()));
    const number = /This case is (\d+)\./.exec(q.system)?.[1];
    const visit = number && (db.prepare('SELECT visit_id FROM cases WHERE id = ?').get(Number(number)) as { visit_id: string }).visit_id;
    const one = visit ? open[Number(visit.split('-').at(-1))] : alike.find((o) => q.job === 'doubt' && said.includes(o.papers.find((p) => p.name === o.proposal.proof)!.text.trim())) ?? alike[0];
    assert.ok(alike.includes(one), 'the letter is in what is asked');
    const l = readAs(one.letter, one.sender, one.creditor);
    if (q.job === 'read') return says(JSON.stringify({ sender: l.sender, creditor: l.creditor, amount: l.amount, account: l.account, name: l.name, period_start: l.period_start, period_end: l.period_end, letter_date: null, printed_email: null }));
    const proof = one.papers.find((p) => p.name === one.proposal.proof)!;
    const theirs = q.messages.some((m) => 'text' in m && /\[paper 1\][^\n]*\n[^\n]*\nFile name: msg/.test(m.text));
    if (q.job === 'doubt') return yesReader(theirs ? 'company_cleared' : one.proposal.reason ?? 'owed', l.period_start ? [l.period_start, l.period_end!] : null, proof.text)(q);
    const ids = new Map((db.prepare('SELECT id, name FROM papers WHERE visit_id = ?').all(visit!) as { id: number; name: string }[]).map((r) => [r.name, r.id]));
    const n = step.get(one.name) ?? 0;
    step.set(one.name, n + 1);
    if (n === 0) return says('', [{ id: 'a', name: 'open_paper', args: { paper_id: ids.get(proof.name) } }]);
    // Turned back, it says the same again.
    if (n > 1 && !JSON.stringify(q.messages.at(-1)).includes('not accepted')) return says('', [{ id: 'c', name: 'draft_reply', args: { case_id: Number(number), body: 'Please confirm in writing that nothing is owed.' } }]);
    return says('', [{ id: 'b', name: 'propose', args: { ...putFrom(db, ids, one.proposal), what_to_check: '' } }]);
  };
  // Each of these letters was written as if his papers ran on to the end of 2016.
  const set: SetLetter[] = open.map((o) => {
    const name = readAs(o.letter, o.sender, o.creditor).name ?? 'Walter Pruett';
    return { ...o, right_answer: dueFor(o), right_proof: o.proposal.proof, papers: [...o.papers, ...LATER.map((date) => ({ name: `note ${date}.txt`, date, role: 'paper', text: `${inWords(date)}\n\nDear Ellen,\n\nAll well here.\n\n${name}` }))] };
  });
  return { set, calls: () => calls, options: { db, dataDir, from: '', ask, read, limits: { steps: 10, spend: 0.1, seconds: 20 }, most: 10, at_once: 1 } };
}

const LATER = Array.from({ length: 22 }, (_, i) => `${1995 + i}-12-11`);
const A = OPEN[0].name;

test('a set of letters runs like a visitor\'s letter and is counted', async () => {
  const s = setUp([A]);
  const [r] = await runSet(s.set, s.options);
  assert.deepEqual([r.got, r.proof, r.right_proof], ['not_owed', 'cancel pinefield.doc', true], JSON.stringify(r));
  assert.ok(r.cost > 0);
});

test('his own cancellation does not carry a letter past a message from an address we never wrote to', async () => {
  const his = { ...OPEN.find((o) => o.proposal.proof === 'cancel pinefield.doc')!.proposal, answer: 'not_owed' as const, reason: 'cancelled' as const, quote: 'Please cancel my membership, account PF-20417, from 30 November 2009.' };
  const s = setUp(['the sorry came from somebody else', 'they said sorry'], his);
  const got = (await runSet(s.set, s.options)).map((r) => [r.name, r.got, r.failed_check]);
  assert.deepEqual(got, [['the sorry came from somebody else', 'cant_tell', 'no_doubt'], ['they said sorry', 'not_owed', null]]);
});

test("every open letter goes the whole way, none gets stuck, and a claim with a paper missing is can't tell", async () => {
  const s = setUp(OPEN.map((o) => o.name));
  const results = await runSet(s.set, { ...s.options, most: 1000 });
  const t = totals(results);
  assert.deepEqual([t.letters, t.not_run], [OPEN.length, 0]);
  const short = OPEN.filter((o) => o.proposal.reason === 'not_his' && !o.proposal.proof2).map((o) => o.name);
  const why = s.options.db.prepare("SELECT c.id, l.text FROM log l JOIN cases c ON c.id = l.case_id WHERE l.kind = 'why' ORDER BY l.id").all();
  assert.equal(t.stuck, 0, JSON.stringify([results.filter((r) => r.got === 'stuck').map((r) => r.name), why]));
  for (const r of results.filter((x) => short.includes(x.name))) assert.equal(r.got, 'cant_tell', r.name);
  assert.equal(t.real_bills_called_not_owed, 0);
  assert.deepEqual(results.filter((r) => r.right !== 'cant_tell' && r.got !== r.right && !short.includes(r.name)).map((r) => r.name), ["another man's gas account"].filter((n) => !short.includes(n)));
});

test('the reader is wiped once behind a set, and the meaning search keeps nothing of it but what was there before', async () => {
  const s = setUp([A, 'they said sorry']);
  const wiped: (boolean | undefined)[] = [];
  const spaces = new Set(['family', 'visit-of-somebody-else']);
  const meaning: Meaning = {
    put: async (space) => void spaces.add(space), near: async (_, texts) => texts.map(() => []),
    spaces: async () => [...spaces], empty: async (space) => void spaces.delete(space),
  };
  let most = 0;
  const watch = { ...meaning, put: async (space: string) => { spaces.add(space); most = Math.max(most, spaces.size); } };
  await runSet(s.set, { ...s.options, meaning: watch, read: (bytes, name, pages, more) => (wiped.push(more?.wipe), read(bytes, name, pages, more)) });
  assert.deepEqual([wiped.filter(Boolean).length, wiped.at(-1)], [1, true]);
  assert.equal(most, 6, 'the papers of two visits and their letters');
  assert.deepEqual([...spaces], ['family', 'visit-of-somebody-else']);
});

test('a silence of the meaning search does not end a set, and one that lasts leaves nothing behind', async () => {
  const away = (silent: number) => {
    const spaces = new Set<string>();
    const meaning: Meaning = {
      put: async (space) => { spaces.add(space); if (silent-- > 0) throw new MeaningAway('no answer'); }, near: async (_, texts) => texts.map(() => []),
      spaces: async () => [...spaces], empty: async (space) => void spaces.delete(space),
    };
    return { meaning, spaces };
  };
  const s = setUp([A]);
  const [once, ever] = [away(2), away(1000)];
  assert.equal((await runSet(s.set, { ...s.options, meaning: once.meaning }))[0].got, 'not_owed');
  const t = setUp([A]);
  await assert.rejects(runSet(t.set, { ...t.options, meaning: ever.meaning }), MeaningAway);
  assert.deepEqual([t.calls(), once.spaces.size, ever.spaces.size], [0, 0, 0]);
});

test('a set never goes past its money, and says which letters it left', async () => {
  const s = setUp([A]);
  const [r] = await runSet(s.set, { ...s.options, most: 0.05 });
  assert.deepEqual([r.got, s.calls()], ['not_run', 0]);
  assert.equal(totals([r]).not_run, 1);
});

test('a real bill called not owed is counted by itself', () => {
  const r = { name: 'x', kind: 'renewed', proof: null, right_proof: null, failed_check: null, cost: 0.1, seconds: 3 };
  const t = totals([{ ...r, right: 'owed', got: 'not_owed' }, { ...r, right: 'cant_tell', got: 'not_owed' }, { ...r, right: 'not_owed', got: 'cant_tell' }, { ...r, right: 'owed', got: 'owed' }, { ...r, right: 'owed', got: 'stuck' }]);
  assert.deepEqual([t.right, t.real_bills_called_not_owed, t.unsure_called_not_owed, t.held_back, t.stuck, t.misses.length, t.cost], [1, 1, 1, 1, 1, 4, 0.5]);
});

test('a company\'s message is dated by the day it arrived', async () => {
  const s = setUp(['company message nothing owed']);
  await runSet(s.set, s.options);
  assert.equal(s.options.db.prepare("SELECT doc_date FROM papers WHERE role = 'company_message'").get()!.doc_date, '2016-06-02');
});

test('a published run is counted again from its rows, and a changed figure or row shows', async () => {
  const s = setUp(['company message nothing owed', 'sports club, cancelled in time']);
  const results = await runSet(s.set, s.options);
  const run = JSON.parse(JSON.stringify({ ...totals(results), results }));
  assert.deepEqual(wrongIn(s.set, run), []);
  assert.equal(wrongIn(s.set, { ...run, right: 9 }).length, 1);
  assert.match(wrongIn(s.set, { ...run, results: [{ ...run.results[0], right: 'owed' }, run.results[1]] }).join(), /the letter says not_owed/);
  assert.match(wrongIn(s.set, { ...run, results: run.results.slice(1) }).join(), /no row/);
});

test('three letters at once, with each paper opened once, come out just like one after another', async () => {
  const names = OPEN.map((o) => o.name);
  const rows = (db: ReturnType<typeof openDb>) => ({
    checks: db.prepare('SELECT l.case_id, c.check_id, c.passed, c.detail FROM checks c JOIN proposals p ON p.id = c.proposal_id JOIN letters l ON l.id = p.letter_id ORDER BY l.case_id, c.id').all(),
    papers: db.prepare('SELECT id, name, sha256, state, how, pages, doc_date, role FROM papers ORDER BY id').all(),
    words: db.prepare('SELECT paper_id, page, char_start, char_end, text FROM chunks ORDER BY paper_id, id').all(),
  });
  const plain = (all: Awaited<ReturnType<typeof runSet>>) => all.map(({ seconds, ...r }) => r).sort((a, b) => a.name.localeCompare(b.name));
  const run = async (at_once: number) => {
    const s = setUp(names);
    const opened: string[] = [];
    const results = await runSet(s.set, { ...s.options, most: 1000, at_once, read: (bytes, name, pages, more) => (opened.push(`${name} ${bytes}`), read(bytes, name, pages, more)) });
    assert.equal(new Set(opened).size, opened.length, 'no paper is opened twice');
    assert.ok(opened.length < (s.options.db.prepare('SELECT count(*) AS n FROM papers').get() as { n: number }).n);
    return { results: plain(results), ...rows(s.options.db) };
  };
  assert.deepEqual(await run(3), await run(1));
});

test('three at once still never go past the money, and a letter waits for what the others give back', async () => {
  const s = setUp(OPEN.slice(0, 8).map((o) => o.name));
  const results = await runSet(s.set, { ...s.options, limits: { ...s.options.limits, spend: 0.2 }, most: 0.5, at_once: 3 });
  const spent = results.reduce((sum, r) => sum + r.cost, 0);
  assert.ok(spent <= 0.5 && spent > 0.25, String(spent));
  assert.ok(results.filter((r) => r.got !== 'not_run').length > 2);
});

test('only in a set, and only for the age of the bill, a letter comes in on the day printed on top', async () => {
  const names = OPEN.filter((o) => o.right_answer === 'owed' && dayOnTop(o.letter)?.startsWith('2016')).map((o) => o.name);
  assert.ok(names.length > 3);
  const got = async (real_day: boolean) => {
    const s = setUp(names);
    return runSet(s.set, { ...s.options, real_day });
  };
  const [printed, real] = [await got(false), await got(true)];
  assert.ok(printed.some((r) => r.got === 'owed' && r.came_in!.startsWith('2016')));
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(real.every((r) => r.got === 'cant_tell' && r.failed_check === 'bill_fits' && r.came_in === today), JSON.stringify(real));
  assert.equal(dayOnTop('Dear Mr Pruett,\nPlease pay $40.00 by 5 May 2016.'), null, 'a day further down is not the day of the letter');
});

test('a day later than today counts as today', async () => {
  const s = setUp([A]);
  s.set[0].letter = `1 January 2099\n\n${s.set[0].letter}`;
  const [r] = await runSet(s.set, s.options);
  assert.equal(r.came_in, new Date().toISOString().slice(0, 10));
});
