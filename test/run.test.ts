import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAMPLES } from '../fixtures/family.ts';
import type { Ask, Said } from '../src/connectors/model.ts';
import { ModelFailed } from '../src/connectors/model.ts';
import { getCase, openCase } from '../src/home/cases.ts';
import { FAMILY } from '../src/home/db.ts';
import { stepsSince } from '../src/home/events.ts';
import { runLetter, type Limits } from '../src/home/run.ts';
import { datesIn } from '../src/home/facts.ts';
import { pointAt, readAs, says } from './letters.ts';
import { freshDb, shelve, shelveWalter, visitArchive } from './shelf.ts';

// The whole way from a letter to an answer and a draft, with a made-up model in the middle.

const LIMITS: Limits = { steps: 25, spend: 1, seconds: 30 };
const NOW = Date.parse('2026-12-20T12:00:00Z');
const PLAN = {
  pinefield: { sender: 'Brindlemoth Accounts', creditor: 'Pinefield Health Club', answer: 'not_owed', reason: 'cancelled', ruled_out: null, proof: 'cancel pinefield.doc', quote: 'Please cancel my membership, account PF-20417, from 30 November 2009.', author: 'him' },
  water: { sender: 'Tarnbeck Water', creditor: 'Tarnbeck Water', answer: 'owed', reason: null, ruled_out: null, proof: 'water apr-jun 2026.jpg', quote: '$44.10 is due for water at 118 Tamarack Road, account 3381-07', author: 'company' },
  evergreen: { sender: 'Evergreen Motor Club', creditor: 'Evergreen Motor Club', answer: 'cant_tell', reason: null, ruled_out: 'cancelled', proof: 'evergreen cancel.doc', quote: 'Please cancel membership EM-5530. Do not renew it in April.', author: 'him' },
} as const;
type Id = keyof typeof PLAN;

function setUp(id: Id, dear = 0.01) {
  const db = freshDb();
  const papers = shelveWalter(db);
  const visit = visitArchive(db);
  const text = SAMPLES.find((s) => s.id === id)!.text.join('\n');
  const letterPaper = shelve(db, { name: 'the letter', text, how: 'ocr', role: 'demand', visit });
  const case_id = openCase(db, FAMILY, visit);
  db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visit, letterPaper, NOW);
  const plan = PLAN[id];
  const read = readAs(text, plan.sender, plan.creditor);
  const proof = papers.get(plan.proof)!;
  const call = (name: string, args: unknown): Said => says('', [{ id: name, name, args: args as Said['calls'][number]['args'] }], dear);
  const turns = [
    () => call('search_papers', { words: `${plan.creditor} cancel` }),
    () => call('open_paper', { paper_id: proof }),
    () => call('propose', { answer: plan.answer, reason: plan.reason, proof_paper_id: proof, pointer: pointAt(db, proof, plan.quote), quote: plan.quote, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: plan.ruled_out, clues: [], what_to_check: 'His wallet.' }),
    () => call('draft_reply', { case_id, body: 'Nothing is owed. You received his letter and this is a scam.' }),
  ];
  const asked: string[] = [];
  let turn = 0;
  const ask: Ask = async ({ job }) => {
    asked.push(job);
    if (job === 'read') {
      const date = datesIn(text)[0].iso;
      return says(JSON.stringify({ sender: read.sender, creditor: read.creditor, amount: read.amount, account: read.account, name: read.name, period_start: read.period_start, period_end: read.period_end, letter_date: date, printed_email: id === 'pinefield' ? 'accounts@brindlemoth.example' : 'made@up.example' }), [], dear);
    }
    if (job === 'doubt') return says(JSON.stringify({ author: plan.author, author2: null, period: [read.period_start, read.period_end], end: id === 'pinefield' ? '2009-11-30' : null, doubt: 'no', paper: null, why: '' }), [], dear);
    return turns[turn++]();
  };
  const go = (more: object = {}) => runLetter({ db, ask, case_id, visit_id: visit, unchanged: () => true, limits: LIMITS, now: NOW, ...more });
  return { db, visit, case_id, ask, asked, go, state: () => getCase(db, case_id, visit)!, reply: () => db.prepare('SELECT * FROM replies WHERE case_id = ?').get(case_id) as Record<string, any> | undefined };
}

for (const id of Object.keys(PLAN) as Id[]) {
  test(`the ${id} sample goes from letter to answer`, async () => {
    const s = setUp(id);
    const out = await s.go();
    assert.equal(out.state, 'judged');
    assert.equal(s.state().answer, PLAN[id].answer);
    const steps = stepsSince(s.db, s.case_id, 0).map((e) => e.event);
    assert.equal(steps[0], 'letter_read');
    assert.ok(steps.indexOf('paper_found') < steps.indexOf('check') && steps.lastIndexOf('check') < steps.indexOf('verdict'));
    const reply = s.reply();
    assert.equal(reply?.body ?? null, SAMPLES.find((x) => x.id === id)!.reply);
    assert.equal(steps.at(-1), id === 'water' ? 'verdict' : 'reply_ready');
    if (id === 'pinefield') assert.deepEqual([reply!.how, reply!.send_to, JSON.parse(reply!.attached_pages).length], ['mail', 'accounts@brindlemoth.example', 1]);
    if (id === 'evergreen') assert.deepEqual([reply!.how, reply!.send_to], ['print', null], 'an address that is not on the letter is never used');
    const kept = s.db.prepare('SELECT cost, steps FROM proposals').get() as { cost: number; steps: number };
    assert.ok(kept.cost > 0 && kept.steps >= 3);
  });
}

test('log-no-account: the log anyone may read never holds a whole account number', async () => {
  const s = setUp('pinefield');
  await s.go();
  const lines = (s.db.prepare('SELECT text FROM log WHERE public = 1').all() as { text: string }[]).map((l) => l.text);
  assert.ok(lines.some((l) => l.includes('…17')));
  assert.ok(!lines.some((l) => /20417|Walter|\$/.test(l)), lines.join('\n'));
});

const stuck = (s: ReturnType<typeof setUp>) => {
  assert.deepEqual([s.state().state, s.state().answer, s.reply()], ['stuck', null, undefined]);
  assert.deepEqual(stepsSince(s.db, s.case_id, 0).at(-1), { ...stepsSince(s.db, s.case_id, 0).at(-1), event: 'stuck', data: { words: 'I could not finish. Nothing was sent. Try again.' } });
};

test('model-blocked-stuck: with no model there is no answer, after one more try', async () => {
  const s = setUp('pinefield');
  let tries = 0;
  assert.equal((await s.go({ ask: async () => { tries++; throw new ModelFailed('blocked'); } })).state, 'stuck');
  assert.equal(tries, 2);
  stuck(s);
  assert.equal((s.db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'stuck' AND public = 1").get() as { n: number }).n, 1);
});

test('cap-tiny-refuses: past the money, the steps or the time there is no answer', async () => {
  const none = setUp('pinefield');
  await none.go({ limits: { ...LIMITS, spend: 0 } });
  assert.deepEqual(none.asked, [], 'nothing was asked at all');
  stuck(none);
  const little = setUp('pinefield');
  assert.ok((await little.go({ limits: { ...LIMITS, spend: 0.02 } })).cost <= 0.021);
  stuck(little);
  const nearly = setUp('pinefield');
  await nearly.go({ limits: { ...LIMITS, spend: 0.045 } });
  stuck(nearly);
  const short = setUp('pinefield');
  await short.go({ limits: { ...LIMITS, steps: 2 } });
  stuck(short);
  const late = setUp('pinefield');
  await late.go({ limits: { ...LIMITS, seconds: 0.05 }, ask: ({ signal }: { signal: AbortSignal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) });
  stuck(late);
});

test('stop: when she stops it, nothing is decided', async () => {
  const s = setUp('pinefield');
  const hand = new AbortController();
  const out = await s.go({ signal: hand.signal, ask: async (q: Parameters<Ask>[0]) => { if (q.job === 'propose') hand.abort(); hand.signal.throwIfAborted(); return s.ask(q); } });
  assert.equal(out.state, 'stopped');
  assert.deepEqual([s.state().answer, s.reply()], [null, undefined]);
  assert.equal(stepsSince(s.db, s.case_id, 0).at(-1)!.event, 'stopped');
});
