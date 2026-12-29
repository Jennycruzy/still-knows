import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { MeaningAway, meaningAt, type Meaning, type Near } from '../src/connectors/pinecone.ts';
import { FAMILY } from '../src/home/db.ts';
import { clearSpaces, placeNew, searchBoth, searchMeaning, spaceOf, together } from '../src/home/meaning.ts';
import { freshDb, shelve, visitArchive } from './shelf.ts';

const GYM = 'Please cancel my membership of Pinefield Health Club from 30 November 2009.';
const WATER = 'Tarnbeck Water. Your new account number is 3381-07.';
const family = { archive_id: FAMILY, visit_id: FAMILY };

// Stands in for meaning: two texts are near when they share an idea from this short list.
const IDEAS = [/gym|fitness|health club|exercise/i, /water|taps|mains/i, /tomato/i];
const ideas = (t: string) => IDEAS.map((i) => (i.test(t) ? 1 : 0));
function localMeaning() {
  const spaces = new Map<string, Map<string, Near & { of: number[] }>>();
  const asked: string[] = [];
  const meaning: Meaning = {
    async put(space, pieces) {
      const s = spaces.get(space) ?? new Map();
      spaces.set(space, s);
      for (const { text, ...place } of pieces) s.set(`${place.sha256}:${place.page}:${place.char_start}`, { ...place, score: 0, of: ideas(text) });
    },
    async near(space, texts) {
      asked.push(space);
      return texts.map((t) => [...(spaces.get(space)?.values() ?? [])].map(({ of, ...n }) => ({ ...n, score: of.reduce((sum, v, i) => sum + v * ideas(t)[i], 0) })).filter((n) => n.score > 0).sort((a, b) => b.score - a.score));
    },
    spaces: async () => [...spaces.keys()],
    empty: async (space) => void spaces.delete(space),
  };
  return { meaning, spaces, asked };
}

test('a letter that uses none of his words still finds his paper, and points to the very place', async () => {
  const db = freshDb();
  const gym = shelve(db, { name: 'cancel.doc', text: GYM });
  shelve(db, { name: 'water.tif', text: WATER });
  const { meaning } = localMeaning();
  assert.equal(await placeNew(db, meaning), 2);
  assert.equal(await placeNew(db, meaning), 0, 'nothing is placed twice');
  const { hits, meaning_used } = await searchBoth(db, family, meaning, 'fitness arrears');
  assert.deepEqual([hits.map((h) => h.paper_id), meaning_used], [[gym], true]);
  assert.equal(hits[0].snippet, GYM);
  assert.equal(GYM.slice(hits[0].pointer.char_start, hits[0].pointer.char_end), GYM);
  assert.deepEqual((await searchBoth(db, family, null, 'fitness arrears')).hits, [], 'his words alone would miss it');
});

test('when it is away, his words are still searched', async () => {
  const db = freshDb();
  const id = shelve(db, { name: 'cancel.doc', text: GYM });
  const away = { ...localMeaning().meaning, near: async () => { throw new MeaningAway('away'); } };
  const { hits, meaning_used } = await searchBoth(db, family, away, 'Pinefield');
  assert.deepEqual([hits.map((h) => h.paper_id), meaning_used], [[id], false]);
});

test('demands never go in, and what comes back must still be on the shelf', async () => {
  const db = freshDb();
  shelve(db, { name: 'demand.jpg', text: 'You owe the gym $89.', role: 'demand' });
  const gym = shelve(db, { name: 'cancel.doc', text: GYM });
  const { meaning, spaces } = localMeaning();
  assert.equal(await placeNew(db, meaning), 1);
  assert.equal(spaces.get(FAMILY)!.size, 1);
  db.prepare('DELETE FROM papers WHERE id = ?').run(gym);
  assert.deepEqual(await searchMeaning(db, family, meaning, 'gym'), []);
});

test("one visit never sees another's papers, and all of it goes when the visit goes", async () => {
  const db = freshDb();
  const [a, b] = [visitArchive(db, 'a'.repeat(43)), visitArchive(db, 'b'.repeat(43))];
  const mine = shelve(db, { name: 'mine.txt', text: GYM, archive: a });
  shelve(db, { name: 'ours.txt', text: GYM });
  const { meaning, spaces, asked } = localMeaning();
  await placeNew(db, meaning);
  assert.deepEqual((await searchMeaning(db, { archive_id: a, visit_id: a }, meaning, 'gym')).map((h) => h.paper_id), [mine]);
  assert.deepEqual(await searchMeaning(db, { archive_id: b, visit_id: b }, meaning, 'gym'), []);
  assert.deepEqual(asked, [spaceOf(a), spaceOf(b)]);
  for (const s of spaces.keys()) assert.ok(!s.includes(a), 'the name that lets a browser in stays here');
  assert.equal(await clearSpaces(db, meaning), 0);
  await meaning.put(`${spaceOf(a)}-letters`, [{ sha256: 'x', page: 1, char_start: 0, char_end: 3, text: 'gym' }]);
  assert.equal(await clearSpaces(db, meaning), 0, 'her letters stay as long as her papers do');
  db.prepare('DELETE FROM archives WHERE id = ?').run(a);
  assert.equal(await clearSpaces(db, meaning), 2);
  assert.deepEqual([...spaces.keys()], [FAMILY]);
});

test('a paper that both searches name comes before one that only one of them names', () => {
  const hit = (paper_id: number) => ({ paper_id, name: '', doc_date: null, snippet: '', pointer: { paper_id } });
  assert.deepEqual(together([[hit(1), hit(2)], [hit(3), hit(2)]]).map((h) => h.paper_id), [2, 1, 3]);
});

test('the meaning search: what we send, and what its answers mean', async () => {
  let status = 200;
  const seen: { path: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    const body = JSON.parse(Buffer.concat(parts).toString());
    seen.push({ path: req.url!, body });
    res.writeHead(status);
    res.end(JSON.stringify(req.url === '/embed' ? { data: body.inputs.map(() => ({ values: [1, 0] })) } : { matches: [{ score: 0.9, metadata: { sha256: 'x', page: 1, char_start: 0, char_end: 5 } }], namespaces: { family: {}, 'visit-1': {} } }));
  }).listen(0);
  const m = meaningAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 'papers');
  await m.put('family', [{ sha256: 'x', page: 1, char_start: 0, char_end: 5, text: 'secret words' }]);
  assert.deepEqual(seen.map((s) => s.path), ['/embed', '/indexes/papers/vectors/upsert']);
  assert.ok(!JSON.stringify(seen[1].body).includes('secret words'), 'his words are not kept there');
  assert.deepEqual(await m.near('family', ['a']), [[{ sha256: 'x', page: 1, char_start: 0, char_end: 5, score: 0.9 }]]);
  assert.deepEqual(await m.spaces(), ['family', 'visit-1']);
  status = 503;
  await assert.rejects(m.near('family', ['a']), MeaningAway);
  server.close();
  await assert.rejects(m.spaces(), MeaningAway);
});

test('a call that goes out on a dead line after a sleep is made again, once', async (t) => {
  let calls = 0;
  let cut = 1;
  const server = createServer((req, res) => (calls++ < cut ? void req.socket.destroy() : void res.end(JSON.stringify({ namespaces: { family: {} } })))).listen(0);
  t.after(() => server.close());
  const m = meaningAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'papers');
  assert.deepEqual([await m.spaces(), calls], [['family'], 2]);
  [calls, cut] = [0, 9];
  await assert.rejects(m.spaces(), MeaningAway);
  assert.equal(calls, 2);
});

test('someone is waiting: a look that hangs is asked once more and answered, and two that hang end it in time', async (t) => {
  let calls = 0;
  let hang = 1;
  let slow = 0;
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    if (calls++ < hang) return; // it takes the question and says nothing
    await new Promise((ok) => setTimeout(ok, slow));
    res.end(JSON.stringify(req.url === '/embed' ? { data: [{ values: [1] }] } : { matches: [] }));
  }).listen(0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const m = meaningAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'papers');
  const { meaning_seconds_to_look: look, meaning_at_once: many } = config;
  t.after(() => Object.assign(config, { meaning_seconds_to_look: look, meaning_at_once: many }));
  config.meaning_seconds_to_look = 0.3;
  assert.deepEqual(await m.near('family', ['a']), [[]]);
  assert.equal(calls, 3, 'the words twice, then the look');
  [calls, hang] = [0, 9];
  const from = Date.now();
  await assert.rejects(m.near('family', ['a']), MeaningAway);
  assert.equal(calls, 2);
  assert.ok(Date.now() - from < 2000);
  // Standing in line does not count against it: eight looks through one door, together far over the time of one.
  [calls, hang, slow] = [0, 0, 60];
  config.meaning_at_once = 1;
  assert.equal((await Promise.all(Array.from({ length: 8 }, () => m.near('family', ['a'])))).length, 8);
});

test('one bad answer is asked again, and a second one is the end of it', async (t) => {
  const says = [500, 200, 200, 504, 502];
  const server = createServer((req, res) => void res.writeHead(says.shift()!).end(JSON.stringify(req.url === '/embed' ? { data: [{ values: [1] }] } : { matches: [] }))).listen(0);
  t.after(() => server.close());
  const m = meaningAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'papers');
  assert.deepEqual(await m.near('family', ['a']), [[]]);
  await assert.rejects(m.near('family', ['a']), /answered 502/);
});
