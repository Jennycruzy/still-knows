import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { modelAt, ModelFailed, NoCredit } from '../src/connectors/model.ts';

const asked: any[] = [];
let answer: { code: number; body: unknown } = { code: 200, body: {} };
const server = createServer(async (req, res) => {
  asked.push({ path: req.url, ...JSON.parse(Buffer.concat(await req.toArray()).toString()) });
  res.writeHead(answer.code, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
after(() => server.close());
const ask = modelAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`, { read: 'a/reader none', propose: 'a/helper low', doubt: 'b/doubter', small: 'a/small none' });
const said = (message: unknown, usage?: unknown) => ({ code: 200, body: { choices: [{ message }], usage } });

test('each job goes to its own model, thinks as hard as it was told, and lets nobody keep the papers', async () => {
  answer = said({ content: 'yes' }, { cost: 0.002 });
  for (const job of ['read', 'propose', 'doubt'] as const) await ask({ job, messages: [{ role: 'user', text: 'x' }], max_tokens: 400 });
  assert.deepEqual(asked.map((a) => [a.path, a.model, a.reasoning, a.max_tokens]), [
    ['/v1/chat/completions', 'a/reader', { enabled: false }, 400],
    ['/v1/chat/completions', 'a/helper', { effort: 'low' }, 400 + config.model_tokens_to_think],
    ['/v1/chat/completions', 'b/doubter', undefined, 400 + config.model_tokens_to_think],
  ]);
  assert.ok(asked.every((a) => a.provider.data_collection === 'deny'));
});

test('tools and pictures go out and come back in the right form, and a call that hides its price is a dear one', async () => {
  answer = said({ content: null, tool_calls: [{ id: 'c1', function: { name: 'open_paper', arguments: '{"paper_id":3}' } }, { id: 'c2', function: { name: 'propose', arguments: '{"answer' } }] });
  const out = await ask({ job: 'propose', messages: [{ role: 'user', text: 'x', picture: Buffer.from([0x89, 1]) }, { role: 'model', text: '', calls: [{ id: 'c0', name: 'a', args: { b: 1 } }] }, { role: 'tool', id: 'c0', text: 'y' }], max_tokens: 10 });
  assert.deepEqual([out.calls, out.cost, out.model], [[{ id: 'c1', name: 'open_paper', args: { paper_id: 3 } }, { id: 'c2', name: 'propose', args: null }], config.cost_when_not_told, 'a/helper']);
  assert.match(asked.at(-1).messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(asked.at(-1).messages[1].tool_calls[0].function.arguments, '{"b":1}');
});

test('no answer is a failure, never an empty answer', async () => {
  answer = { code: 200, body: {} };
  await assert.rejects(ask({ job: 'small', messages: [], max_tokens: 10 }), ModelFailed);
  for (const code of [401, 402, 403]) {
    answer = { code, body: {} };
    await assert.rejects(ask({ job: 'small', messages: [], max_tokens: 10 }), NoCredit);
  }
  answer = { code: 502, body: {} };
  await assert.rejects(ask({ job: 'small', messages: [], max_tokens: 10 }), (e) => e instanceof ModelFailed && !(e instanceof NoCredit));
});
