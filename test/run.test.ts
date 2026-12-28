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
