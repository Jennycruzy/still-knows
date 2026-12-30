import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SAMPLES } from '../fixtures/family.ts';
import type { Ask } from '../src/connectors/model.ts';
import { ModelFailed } from '../src/connectors/model.ts';
import { MeaningAway, type Meaning } from '../src/connectors/pinecone.ts';
import { getCase, openCase } from '../src/home/cases.ts';
import { FAMILY } from '../src/home/db.ts';
import { stepsSince } from '../src/home/events.ts';
import { runLetter, type Limits } from '../src/home/run.ts';
import { caseView } from '../src/home/view.ts';
import { says } from './letters.ts';
import { letterText, PLAN, sampleModel, type Id } from './desk.ts';
import { freshDb, shelve, shelveWalter, visitArchive } from './shelf.ts';

// The whole way from a letter to an answer and a draft, with a scripted model in the middle.

const LIMITS: Limits = { steps: 25, spend: 1, seconds: 30 };
const NOW = Date.parse('2026-12-20T12:00:00Z');

function setUp(id: Id, dear = 0.01) {
  const db = freshDb();
  const papers = shelveWalter(db);
  const visit = visitArchive(db);
  const letterPaper = shelve(db, { name: 'the letter', text: letterText(id), how: 'ocr', role: 'demand', visit });
  const case_id = openCase(db, FAMILY, visit);
  db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visit, letterPaper, NOW);
  const { ask, asked } = sampleModel(db, (name) => papers.get(name)!, id, case_id, dear);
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

test('the nearest papers are found from the letter itself and the second reader sees them too', async () => {
  const s = setUp('pinefield');
  const tomato = shelve(s.db, { name: 'tomato notes.txt', text: 'Water the tomatoes twice a week.' });
  const { sha256 } = s.db.prepare('SELECT sha256 FROM papers WHERE id = ?').get(tomato) as { sha256: string };
  const asked: string[] = [];
  const meaning = { near: async (space: string, texts: string[]) => { asked.push(texts[0]); return [space === FAMILY ? [{ sha256, page: 1, char_start: 0, char_end: 40, score: 1 }] : []]; } } as unknown as Meaning;
  assert.equal((await s.go({ meaning })).state, 'judged');
  assert.equal(asked[0], letterText('pinefield'));
  assert.equal(s.state().answer, 'not_owed');
  const { papers_given } = s.db.prepare('SELECT papers_given FROM doubts').get() as { papers_given: string };
  assert.ok(JSON.parse(papers_given).includes(tomato));
});

test('when the meaning search is away, his words are searched, the log says so once and it is not asked again', async () => {
  const s = setUp('pinefield');
  let asked = 0;
  const meaning = { near: async () => { asked++; throw new MeaningAway('away'); } } as unknown as Meaning;
  assert.equal((await s.go({ meaning })).state, 'judged');
  assert.equal(s.state().answer, 'not_owed');
  assert.equal(asked, 3, 'his papers, the visit and the earlier letters, for the first look only');
  assert.equal((s.db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'away' AND public = 1").get() as { n: number }).n, 1);
});

test('how old his bill is goes by the real day, and nothing printed on a letter changes that', async () => {
  const s = setUp('water');
  await s.go({ now: Date.UTC(2029, 0, 5) });
  const failed = s.db.prepare("SELECT check_id FROM checks WHERE passed = 0").all().map((c) => c.check_id);
  assert.deepEqual([s.state().answer, failed], ['cant_tell', ['bill_fits']]);
  // Only a set of letters can name another day.
  const home = join(import.meta.dirname, '../src');
  const naming = readdirSync(home, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && /came_in/.test(readFileSync(join(home, f), 'utf8')));
  assert.deepEqual(naming.sort(), ['home/decide.ts', 'home/run.ts', 'home/run_set.ts']);
});

test('why a letter got stuck is kept, and is on neither the page nor the public log', async () => {
  const s = setUp('water');
  await s.go({ ask: async (q: Parameters<Ask>[0]) => (q.job === 'propose' ? says('', [{ id: 'a', name: 'propose', args: { answer: 'Walter owes 4471' } }]) : s.ask(q)) });
  stuck(s);
  const why = s.db.prepare("SELECT text, public FROM log WHERE kind = 'why' ORDER BY id").all() as { text: string; public: number }[];
  assert.deepEqual([why.length, why.at(-1)!.text], [4, 'stuck: no proposal was in the right form']);
  assert.ok(why.every((w) => w.public === 0 && !/Walter|4471/.test(w.text)));
  assert.ok(!stepsSince(s.db, s.case_id, 0).some((e) => (e.event as string) === 'why'));
});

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
  await nearly.go({ limits: { ...LIMITS, spend: 0.035 } });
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

// A claim about the right paper with the wrong number on it, the way it came once: the words are right, but no paper has that number.
const NO_PAPER = 10056;
function clumsy(id: Id, times: number, then?: Ask, given: object = {}) {
  const s = setUp(id);
  const paper_id = (s.db.prepare('SELECT id FROM papers WHERE name = ?').get(PLAN[id].proof) as { id: number }).id;
  const { answer, reason, quote } = PLAN[id];
  const claim = { answer, reason, proof_paper_id: NO_PAPER, pointer: { paper_id: NO_PAPER }, quote: `"${quote}"`, proof2_paper_id: null, pointer2: null, quote2: null, ruled_out: null, clues: [{ paper_id, pointer: { paper_id: NO_PAPER }, quote }], what_to_check: 'None', ...given };
  const asked: Parameters<Ask>[0][] = [];
  const cleanStarts = () => asked.filter((q) => q.job === 'propose' && q.messages.length === 1).length;
  let put = 0;
  const ask: Ask = async (q) => {
    asked.push({ ...q, messages: [...q.messages] });
    return q.job !== 'propose' ? s.ask(q) : put++ < times ? says('', [{ id: 'put', name: 'propose', args: claim }], 0.01) : (then ?? s.ask)(q);
  };
  const events = () => stepsSince(s.db, s.case_id, 0);
  const verdict = () => events().find((e) => e.event === 'verdict')!.data as Record<string, any>;
  const why = () => (s.db.prepare("SELECT text FROM log WHERE kind = 'why' ORDER BY id").all() as { text: string }[]).map((w) => w.text);
  const count = (table: string) => (s.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { ...s, paper_id, asked, cleanStarts, events, verdict, why, count, run: (more: object = {}) => s.go({ ask, ...more }) };
}
const EXACTLY = 'I could not copy the proof exactly from this paper. Look at the paper itself.';

test('a proof copied badly three times is looked for once more from a clean start, and then it is owed', async () => {
  const s = clumsy('water', 3);
  let again = 0;
  const out = await s.run({ again: () => again++ });
  assert.deepEqual([s.state().answer, out.inexact, again, s.cleanStarts()], ['owed', false, 1, 2]);
  assert.ok(!JSON.stringify(s.asked.filter((q) => q.job === 'propose')[3].messages).includes('not accepted'), 'nothing of the first look is said in the second');
  // She sees one search and one stamp, and only the answer that counts is kept.
  const seen = s.events();
  for (const event of ['letter_read', 'paper_found', 'verdict']) assert.equal(seen.filter((e) => e.event === event).length, 1, event);
  const opened = seen.filter((e) => e.event === 'paper_opened').map((e) => e.data.paper_id);
  assert.equal(new Set(opened).size, opened.length);
  assert.equal(seen.at(-1)!.event, 'verdict');
  assert.deepEqual([s.verdict().answer, s.verdict().proof_paper_id, 'look_at' in s.verdict()], ['owed', s.paper_id, false]);
  const kept = s.db.prepare('SELECT answer, steps, cost FROM proposals').all() as { answer: string; steps: number; cost: number }[];
  assert.deepEqual([kept.length, kept[0].answer, kept[0].steps], [1, 'owed', 6]);
  assert.ok(Math.abs(out.cost - s.asked.length * 0.01) < 1e-9 && Math.abs(kept[0].cost - out.cost) < 1e-9, 'both looks are paid for');
});

test('it holds for every letter: his cancellation is found on the second look and its reply is ready', async () => {
  const s = clumsy('pinefield', 3);
  await s.run();
  assert.deepEqual([s.state().answer, s.reply()!.body], ['not_owed', SAMPLES.find((x) => x.id === 'pinefield')!.reply]);
});

test("a proof copied badly in both looks is can't tell, said truly, with the paper beside it", async () => {
  const s = clumsy('water', Infinity);
  const out = await s.run();
  assert.deepEqual([s.state().answer, out.inexact, s.cleanStarts(), s.asked.filter((q) => q.job === 'propose').length], ['cant_tell', true, 2, 6]);
  assert.deepEqual([s.verdict().words, s.verdict().look_at, s.verdict().proof_paper_id], [EXACTLY, { paper_id: s.paper_id, page: 1 }, null]);
  const card = caseView(s.db, s.state());
  assert.deepEqual([card.words, card.look_at!.name, card.look_at!.marks, card.look_at!.says, card.proof], [EXACTLY, PLAN.water.proof, [], null, null]);
  assert.equal(s.count('proposals'), 1);

  const none = clumsy('water', Infinity, undefined, { clues: [] });
  await none.run();
  assert.deepEqual([none.verdict().words, 'look_at' in none.verdict(), caseView(none.db, none.state()).look_at], ['I could not copy the proof exactly. Look through his papers yourself.', false, null]);
});

test('the model that says it cannot tell is not asked again, however badly it says it', async () => {
  for (const given of [{ answer: 'cant_tell', ruled_out: 'cancelled', reason: null }, { answer: 'cant_tell', proof_paper_id: null, pointer: null, quote: null, reason: null }]) {
    const s = clumsy('water', Infinity, undefined, given);
    const out = await s.run();
    assert.deepEqual([s.state().answer, out.inexact, s.cleanStarts(), s.verdict().words], ['cant_tell', false, 1, 'His papers do not settle this.']);
  }
});

test('an answer that a check stopped is not asked again', async () => {
  const s = clumsy('pinefield', 0);
  const out = await s.run({ unchanged: () => false });
  assert.deepEqual([s.state().answer, out.inexact, s.cleanStarts(), out.decision!.failed_check], ['cant_tell', false, 1, 'proof_exists']);
  // A letter that could not be read for sure is the reason by itself, whatever was claimed.
  const unread = clumsy('water', Infinity);
  unread.db.prepare("UPDATE letters SET sender = 'Tarnbeck Water', creditor = 'Tarnbeck Water', amount = '$999.00', account = '0000-00', name = 'Walter Pruett'").run();
  const no = await unread.run();
  assert.deepEqual([no.decision!.failed_check, no.inexact, unread.cleanStarts()], ['letter_read', false, 1]);
});

test('with no money, no time or no steps left the first answer stands', async () => {
  const waits: Ask = ({ signal }) => new Promise((_, no) => signal!.addEventListener('abort', () => no(signal!.reason)));
  for (const [limits, then] of [[{ spend: 0.04 }, undefined], [{ spend: 0.055 }, undefined], [{ seconds: 0.5 }, waits], [{ steps: 3 }, undefined], [{ steps: 4 }, undefined]] as const) {
    const s = clumsy('water', 3, then);
    const out = await s.run({ limits: { ...LIMITS, ...limits } });
    const told = JSON.stringify([limits, s.why()]);
    assert.deepEqual([out.state, s.state().answer, s.verdict().words, s.count('proposals')], ['judged', 'cant_tell', EXACTLY, 1], told);
    assert.equal(s.events().filter((e) => e.event === 'verdict').length, 1);
    assert.ok(out.cost <= (('spend' in limits && limits.spend) || 1) + 0.011 && out.seconds < 5, told);
  }
});

test('her "Stop" in the second look stops it, and nothing is decided', async () => {
  const hand = new AbortController();
  const s = clumsy('water', 3, async () => { hand.abort(); throw hand.signal.reason; });
  assert.equal((await s.run({ signal: hand.signal })).state, 'stopped');
  assert.deepEqual([s.state().answer, s.events().at(-1)!.event], [null, 'stopped']);
});

// The letter prints "Carroway". Once the first model copied it as "Carrowway", and all else it said was right. These are its answers.
const ONE_W = { sender: 'Brindlemoth Accounts, PO Box 40, Carroway', creditor: 'Pinefield Health Club', amount: '89.00', account: 'PF-20417', name: 'Walter Pruett', period_start: '2010-01-01', period_end: '2010-03-31', letter_date: '2026-12-02', printed_email: 'accounts@brindlemoth.example' };
const TWO_WS = { ...ONE_W, sender: 'Brindlemoth Accounts, PO Box 40, Carrowway' };
function reads(...answers: (object | string)[]) {
  const s = setUp('pinefield');
  const asked: Parameters<Ask>[0][] = [];
  const ask: Ask = async (q) => {
    if (q.job !== 'read') return s.ask(q);
    asked.push(q);
    const one = answers[Math.min(asked.length, answers.length) - 1];
    return says(typeof one === 'string' ? one : JSON.stringify(one), [], 0.01);
  };
  const failed = () => s.db.prepare('SELECT check_id FROM checks WHERE passed = 0').all().map((c) => c.check_id);
  const kept = () => s.db.prepare('SELECT * FROM letters').get() as Record<string, unknown>;
  const count = (event: string) => stepsSince(s.db, s.case_id, 0).filter((e) => e.event === event).length;
  return { ...s, asked, failed, kept, count, run: (more: object = {}) => s.go({ ask, ...more }) };
}

test('a sender copied with one letter wrong is read once more, and the right reading is what counts', async () => {
  const s = reads(TWO_WS, ONE_W);
  const out = await s.run();
  assert.deepEqual([s.state().answer, s.failed(), out.inexact, s.asked.length], ['not_owed', [], false, 2]);
  assert.equal(s.kept().sender, ONE_W.sender);
  assert.deepEqual([s.count('letter_read'), s.count('verdict')], [1, 1], 'she sees one letter read and one stamp');
  assert.ok(!JSON.stringify(s.asked[1].messages).includes('Carrowway'), 'what it said before is not said to it again');
  assert.equal(s.state().company, 'Pinefield Health Club');
});

test("the same slip twice is can't tell, and the letter is not read a third time", async () => {
  const s = reads(TWO_WS, TWO_WS, ONE_W);
  const out = await s.run();
  assert.deepEqual([s.state().answer, s.failed(), s.asked.length], ['cant_tell', ['letter_read'], 2]);
  assert.equal(out.inexact, true, 'it is not kept to be played back');
  assert.equal(s.count('verdict'), 1);
});

test('a sender, a company, a name or an account that is not in the letter is never let through', async () => {
  for (const wrong of [{ sender: 'Keystone Recovery' }, { creditor: 'Pinefield Golf Club' }, { name: 'Walter Pruitt' }, { account: 'PF-20471' }]) {
    const s = reads({ ...ONE_W, ...wrong });
    await s.run();
    assert.deepEqual([s.state().answer, s.failed().includes('letter_read'), s.asked.length], ['cant_tell', true, 2], JSON.stringify(wrong));
  }
  // Another slip in the second reading, a field left out of it, or no form at all is no better.
  for (const second of [{ ...ONE_W, name: 'Walter Pruitt' }, { ...ONE_W, sender: null }, { ...ONE_W, period_start: 'January' }, 'I read it again.']) {
    const s = reads(TWO_WS, second);
    await s.run();
    assert.deepEqual([s.state().answer, s.failed().includes('letter_read'), s.kept().sender], ['cant_tell', true, TWO_WS.sender], JSON.stringify(second));
  }
  // The rest of a second reading is checked as strictly as a first one.
  const s = reads(TWO_WS, { ...ONE_W, amount: '98.00' });
  await s.run();
  assert.deepEqual([s.state().answer, s.failed().includes('letter_read')], ['cant_tell', true]);
});

test('a right first reading is not read twice, and neither is one that leaves out what it cannot read', async () => {
  const s = reads(ONE_W);
  assert.equal((await s.run()).inexact, false);
  assert.deepEqual([s.state().answer, s.asked.length], ['not_owed', 1]);
  const none = reads({ ...ONE_W, account: null });
  await none.run();
  assert.deepEqual([none.state().answer, none.asked.length], ['cant_tell', 1]);
});

test('the second reading is paid for, and shares the one limit of money and time', async () => {
  const [once, twice] = [reads(ONE_W), reads(TWO_WS, ONE_W)];
  const more = (await twice.run()).cost - (await once.run()).cost;
  assert.ok(Math.abs(more - 0.01) < 1e-9);
  const poor = reads(TWO_WS, ONE_W);
  await poor.run({ limits: { ...LIMITS, spend: 0.01 } });
  assert.equal(poor.asked.length, 1);
  stuck(poor);
});
