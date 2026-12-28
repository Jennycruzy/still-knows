import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Ask } from '../src/connectors/model.ts';
import type { Meaning } from '../src/connectors/pinecone.ts';
import { openDb } from '../src/home/db.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { wrongIn } from '../measure/check.ts';
import { runSet, totals, type SetLetter } from '../src/home/run_set.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';
import { inWords } from '../src/home/facts.ts';
import { dueFor, OPEN, putFrom, readAs, says, yesReader } from './letters.ts';

// A plain reader and a scripted model that proposes just what each letter's own notes say. It counts; it does not judge a real model.

const read: ReadFile = async (bytes) => {
  const pages = layOut(bytes.toString()).map((s) => ({ ...s.page, png: null }));
  return { how: 'text', pages, chunks: chunksOf(pages), more_pages: 0 };
};

function setUp(names: string[], proposal?: (typeof OPEN)[number]['proposal']) {
  const dataDir = mkdtempSync(join(tmpdir(), 'set-'));
  const db = openDb(dataDir);
  const open = names.map((n) => OPEN.find((o) => o.name === n)!).map((o) => (proposal ? { ...o, proposal } : o));
  let calls = 0;
  const step = new Map<string, number>();
  const ask: Ask = async (q) => {
    calls++;
    const now = db.prepare("SELECT id, visit_id FROM cases WHERE state = 'digging'").get() as { id: number; visit_id: string };
    const one = open[Number(now.visit_id.split('-').at(-1))];
    const l = readAs(one.letter, one.sender, one.creditor);
    if (q.job === 'read') return says(JSON.stringify({ sender: l.sender, creditor: l.creditor, amount: l.amount, account: l.account, name: l.name, period_start: l.period_start, period_end: l.period_end, letter_date: null, printed_email: null }));
    const proof = one.papers.find((p) => p.name === one.proposal.proof)!;
    const theirs = q.messages.some((m) => 'text' in m && /\[paper 1\][^\n]*\n[^\n]*\nFile name: msg/.test(m.text));
    if (q.job === 'doubt') return yesReader(theirs ? 'company_cleared' : one.proposal.reason ?? 'owed', l.period_start ? [l.period_start, l.period_end!] : null, proof.text)(q);
    const ids = new Map((db.prepare('SELECT id, name FROM papers WHERE visit_id = ?').all(now.visit_id) as { id: number; name: string }[]).map((r) => [r.name, r.id]));
    const n = step.get(one.name) ?? 0;
    step.set(one.name, n + 1);
    if (n === 0) return says('', [{ id: 'a', name: 'open_paper', args: { paper_id: ids.get(proof.name) } }]);
    if (n > 1) return says('', [{ id: 'c', name: 'draft_reply', args: { case_id: now.id, body: 'Please confirm in writing that nothing is owed.' } }]);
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

test('every open letter goes the whole way, and only a claim with a paper missing gets stuck', async () => {
  const s = setUp(OPEN.map((o) => o.name));
  const results = await runSet(s.set, { ...s.options, most: 1000 });
  const t = totals(results);
  assert.deepEqual([t.letters, t.not_run], [OPEN.length, 0]);
  const short = OPEN.filter((o) => o.proposal.reason === 'not_his' && !o.proposal.proof2).map((o) => o.name);
  assert.deepEqual(results.filter((r) => r.got === 'stuck').map((r) => r.name), short);
  assert.equal(t.real_bills_called_not_owed, 0);
  assert.deepEqual(results.filter((r) => r.right !== 'cant_tell' && r.got !== r.right && r.got !== 'stuck').map((r) => r.name), ["another man's gas account"].filter((n) => !short.includes(n)));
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
