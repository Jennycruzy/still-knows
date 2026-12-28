import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { modelAt, ModelFailed, type Ask } from '../src/connectors/model.ts';
import { meaningAt, MeaningAway } from '../src/connectors/pinecone.ts';
import { line } from '../src/gate.ts';
import { handSample } from '../src/home/intake.ts';
import { openLetter } from '../src/home/repeats.ts';
import { runLetter } from '../src/home/run.ts';
import { sampleModel, wholeHouse, type Id } from './desk.ts';
import { visitArchive } from './shelf.ts';

// The way out turns away one call too many before the service hears of it. That must never cost anyone an answer.

const nap = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// Only so many calls fit through at once, and one too many hears it straight away, in the words the real one uses.
async function narrow(room: number, slow = 25) {
  const seen = { served: 0, refused: 0, most: 0 };
  let inside = 0;
  const server = createServer(async (req, res) => {
    if (inside >= room) {
      seen.refused++;
      req.resume();
      return void res.writeHead(502, { 'content-type': 'application/json' }).end('{"error":"bridge_error: bridge stream limit exceeded"}');
    }
    seen.most = Math.max(seen.most, ++inside);
    let body = '';
    for await (const part of req) body += part;
    await nap(slow);
    inside--;
    seen.served++;
    const texts = req.url!.endsWith('/embed') ? JSON.parse(body).inputs.length : 0;
    const said = req.url!.endsWith('/chat/completions') ? { choices: [{ message: { content: 'yes' } }], usage: { cost: 0 } } : texts ? { data: Array.from({ length: texts }, () => ({ values: [1] })) } : { matches: [] };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(said));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, model: modelAt(url, { read: 'm', propose: 'm', doubt: 'm', small: 'm' }), meaning: meaningAt(url, 'papers') };
}
const QUESTION = { job: 'small', messages: [{ role: 'user', text: 'well?' }], max_tokens: 5 } as const;

test('sixty calls at once are all answered, and no more go out together than fit', async () => {
  const { seen, model, meaning } = await narrow(16);
  const all = await Promise.all([...Array.from({ length: 40 }, () => model(QUESTION)), meaning.near('family', Array.from({ length: 20 }, () => 'heron'))]);
  assert.equal(all.length, 41);
  assert.deepEqual([seen.served, seen.refused], [61, 0]);
  assert.equal(seen.most, config.gateway_at_once);
});

test('when somebody else fills the way out too, a call that is turned away waits and asks again', async () => {
  const { seen, model } = await narrow(4);
  assert.equal((await Promise.all(Array.from({ length: 12 }, () => model(QUESTION)))).length, 12);
  assert.ok(seen.refused > 0, 'some were turned away');
});

test('it does not ask for ever, and it stops waiting when it is told to', async () => {
  const { seen, model, meaning } = await narrow(0);
  const [tries, wait] = [config.gateway_tries, config.gateway_wait_ms];
  Object.assign(config, { gateway_tries: 3, gateway_wait_ms: 1 });
  try {
    await assert.rejects(model(QUESTION), ModelFailed);
    assert.equal(seen.refused, 4);
    await assert.rejects(meaning.spaces(), MeaningAway);
    Object.assign(config, { gateway_wait_ms: 60_000 });
    const hand = new AbortController();
    const asked = model({ ...QUESTION, signal: hand.signal });
    setTimeout(() => hand.abort(new Error('she pressed stop')), 50);
    await assert.rejects(asked, /she pressed stop/);
  } finally {
    Object.assign(config, { gateway_tries: tries, gateway_wait_ms: wait });
  }
});

test('the line is first come, first served, and one who leaves it does not hold up the rest', async () => {
  const stand = line(() => 1);
  const done: string[] = [];
  const hand = new AbortController();
  const first = stand(async () => { await nap(20); done.push('first'); });
  const leaver = stand(async () => void done.push('left'), hand.signal);
  const failing = stand(async () => { done.push('failed'); throw new Error('no'); });
  const last = stand(async () => void done.push('last'));
  hand.abort(new Error('gone'));
  await assert.rejects(leaver, /gone/);
  await assert.rejects(failing, /no/);
  await Promise.all([first, last]);
  assert.deepEqual(done, ['first', 'failed', 'last']);
});

test('five people open the page at the same moment and every one gets their answer', async () => {
  const { db, dataDir, proofId } = await wholeHouse();
  const { seen, model, meaning } = await narrow(6);
  const people = (['pinefield', 'water', 'evergreen', 'pinefield', 'water'] as Id[]).map((id, i) => {
    const visit = visitArchive(db, `five${i}`.padEnd(43, 'v'));
    const { case_id } = openLetter(db, handSample(db, dataDir, id, visit)!.id, visit);
    const well = sampleModel(db, proofId, id, case_id, 0).ask;
    // Every question really goes out through the narrow way. Only the answer is scripted.
    const ask: Ask = async (q) => (await model(q), well(q));
    return runLetter({ db, ask, meaning, case_id, visit_id: visit, unchanged: () => true, limits: { steps: 25, spend: 1, seconds: 60 } });
  });
  const out = await Promise.all(people);
  assert.deepEqual(out.map((o) => [o.state, o.decision?.answer]), [['judged', 'not_owed'], ['judged', 'owed'], ['judged', 'cant_tell'], ['judged', 'not_owed'], ['judged', 'owed']]);
  assert.ok(seen.refused > 0, 'some calls were turned away on the way');
});
