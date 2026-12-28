import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { NOTES } from '../fixtures/voices.ts';
import { NotSound, VoiceAway, voiceAt, type Voice, type Word } from '../src/connectors/deepgram.ts';
import { quoteAt } from '../src/home/decide.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { keepFile, readWaiting, soundOf } from '../src/home/intake.ts';
import { openPaper, pagesOf, searchPapers } from '../src/home/search.ts';
import { deleteVisit } from '../src/home/visits.ts';
import { askAloud, hearWaiting, readAloud, sentences } from '../src/home/voice.ts';

// Each word lasts 300 ms, with 100 ms after it.
const spoken = (text: string): Word[] => text.split(' ').map((w, i) => ({ text: w, ms_start: i * 400, ms_end: i * 400 + 300 }));
const SAYS = 'I have written to Pinefield and told them I am finished with it. I also kept the umbrella.';
const scope = { archive_id: FAMILY, visit_id: FAMILY };

function house(says = SAYS) {
  const dataDir = mkdtempSync(join(tmpdir(), 'voice-'));
  const db = openDb(dataDir);
  let asked = 0;
  const voice: Voice = {
    listen: async () => (asked++, { words: says ? spoken(says) : [], seconds: 9 }),
    speak: async (text) => (asked++, Buffer.from(`sound of ${text}`)),
  };
  const add = async (visit = FAMILY, bytes = 'a note') => {
    const { id } = keepFile(db, dataDir, { archive_id: visit, visit_id: visit, folder: 'Garden', name: 'note.wav', bytes: Buffer.from(bytes), role: 'paper' });
    await readWaiting(db, dataDir, async () => ({ how: 'sound', seconds: 9, sound: Buffer.from('plain sound').toString('base64') }));
    return id;
  };
  return { db, dataDir, voice, add, asked: () => asked, state: (id: number) => db.prepare('SELECT state, how FROM papers WHERE id = ?').get(id) as { state: string; how: string | null } };
}

test('a note becomes sentences, each with the moment it was said', () => {
  assert.deepEqual(sentences(spoken('So it is. Good.')), [{ text: 'So it is.', ms_start: 0, ms_end: 1100 }, { text: 'Good.', ms_start: 1200, ms_end: 1500 }]);
  const [a, b] = spoken('one two');
  assert.equal(sentences([a, { ...b, ms_start: 9000, ms_end: 9300 }]).length, 2, 'a long silence starts a new piece');
  assert.deepEqual(sentences([]), []);
});

test('voice-quote-plays-from-second: a found sentence points to its own words and its own moment', async () => {
  const h = house();
  const id = await h.add();
  assert.equal(h.state(id).state, 'sound_waiting');
  assert.equal(await hearWaiting(h.db, h.dataDir, h.voice), 1);
  assert.deepEqual({ ...h.state(id) }, { state: 'done', how: 'speech' });
  const [hit] = searchPapers(h.db, scope, { words: 'umbrella' });
  assert.deepEqual([hit.paper_id, hit.snippet, hit.pointer.ms_start, hit.pointer.ms_end], [id, 'I also kept the umbrella.', 13 * 400, 17 * 400 + 300]);
  assert.equal(pagesOf(h.db, id).get(1)!.slice(hit.pointer.char_start, hit.pointer.char_end), hit.snippet);
  const [gym] = searchPapers(h.db, scope, { words: 'Pinefield' });
  assert.equal(quoteAt(pagesOf(h.db, id), gym.pointer, gym.snippet, null), gym.snippet, 'it can be quoted as a clue');
  assert.equal(quoteAt(pagesOf(h.db, id), gym.pointer, 'I have written to Pinefield and paid them in full.', null), null);
  assert.deepEqual(openPaper(h.db, scope, id, { ms_start: 5200 })!.map((p) => p.text), ['I also kept the umbrella.']);
  assert.equal(readFileSync(soundOf(h.dataDir, h.db.prepare('SELECT * FROM papers WHERE id = ?').get(id) as any), 'utf8'), 'plain sound');
});

test('while the voice service is away the notes wait, and a second go hears each one once', async () => {
  const h = house();
  const id = await h.add();
  await assert.rejects(hearWaiting(h.db, h.dataDir, { ...h.voice, listen: async () => { throw new VoiceAway('away'); } }), VoiceAway);
  assert.equal(h.state(id).state, 'sound_waiting');
  await hearWaiting(h.db, h.dataDir, h.voice);
  await hearWaiting(h.db, h.dataDir, h.voice);
  assert.equal(h.asked(), 1);
});

test('a note with no words in it, or that cannot be used, is listed as not opened', async () => {
  const quiet = house('');
  const a = await quiet.add();
  await hearWaiting(quiet.db, quiet.dataDir, quiet.voice);
  assert.equal(quiet.state(a).state, 'unopened');
  const broken = house();
  const b = await broken.add();
  await hearWaiting(broken.db, broken.dataDir, { ...broken.voice, listen: async () => { throw new NotSound('no'); } });
  assert.equal(broken.state(b).state, 'unopened');
});

test('a visit takes its sound with it when it goes, even while it is being listened to', async () => {
  const h = house();
  const visit = 'v'.repeat(43);
  h.db.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', 1, 9e12)").run(visit);
  const id = await h.add(visit);
  const file = soundOf(h.dataDir, h.db.prepare('SELECT * FROM papers WHERE id = ?').get(id) as any);
  assert.ok(existsSync(file));
  await hearWaiting(h.db, h.dataDir, { ...h.voice, listen: async (s) => { deleteVisit(h.db, h.dataDir, visit); return h.voice.listen(s); } });
  assert.ok(!existsSync(file));
  assert.equal((h.db.prepare('SELECT count(*) AS n FROM chunks').get() as { n: number }).n, 0);
});

test('a spoken question comes back as words, and a long one is turned away', async () => {
  const h = house('Did Dad ever cancel the gym?');
  assert.equal(await askAloud(h.voice, Buffer.from('x')), 'Did Dad ever cancel the gym?');
  await assert.rejects(askAloud({ ...h.voice, listen: async () => ({ words: spoken('on and on'), seconds: 600 }) }, Buffer.from('x')), NotSound);
});

test('the same words are read aloud from the kept sound the second time', async () => {
  const h = house();
  const first = await readAloud(h.voice, h.dataDir, FAMILY, 'He cancelled this in 2009.');
  assert.deepEqual(await readAloud(h.voice, h.dataDir, FAMILY, 'He cancelled this in 2009.'), first);
  assert.equal(h.asked(), 1);
});

test('the voice service: what we ask it, and what its answers mean', async () => {
  let status = 200;
  let sound: [string, string] = ['audio/mpeg', 'mp3'];
  const seen: { path: string; body: string }[] = [];
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    seen.push({ path: req.url!, body: Buffer.concat(parts).toString() });
    if (status === 200 && req.url!.startsWith('/v1/speak')) return void res.writeHead(200, { 'content-type': sound[0] }).end(sound[1]);
    res.writeHead(status);
    res.end(JSON.stringify({ metadata: { duration: 1.5 }, results: { channels: [{ alternatives: [{ words: [{ word: 'hello', punctuated_word: 'Hello.', start: 0.12, end: 0.5 }] }] }] } }));
  }).listen(0);
  const voice = voiceAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  assert.deepEqual(await voice.listen(Buffer.from('snd')), { words: [{ text: 'Hello.', ms_start: 120, ms_end: 500 }], seconds: 1.5 });
  assert.equal((await voice.speak('Hello')).toString(), 'mp3');
  assert.match(seen[0].path, /^\/v1\/listen\?model=nova-3/);
  assert.match(seen[1].path, /^\/v1\/speak\?/);
  for (const s of seen) assert.match(s.path, /mip_opt_out=true/, 'nobody keeps his voice');
  for (const not of [['text/html', '<html>busy</html>'], ['audio/mpeg', '']] as [string, string][]) {
    sound = not;
    await assert.rejects(voice.speak('Hello'), VoiceAway, `${not[0]}, ${not[1].length} long`);
  }
  status = 400;
  await assert.rejects(voice.listen(Buffer.from('x')), NotSound);
  status = 402;
  await assert.rejects(voice.listen(Buffer.from('x')), VoiceAway);
  server.close();
  await assert.rejects(voice.speak('x'), VoiceAway);
});

test('every one of his notes is in the box of papers', () => {
  for (const n of NOTES) {
    const bytes = readFileSync(join(import.meta.dirname, '../fixtures/walter', n.path));
    assert.equal(bytes.toString('latin1', 0, 4), 'RIFF', n.path);
    assert.ok(bytes.length > 40_000, n.path);
  }
});
