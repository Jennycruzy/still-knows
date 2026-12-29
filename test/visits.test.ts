import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Ask } from '../src/connectors/model.ts';
import type { Meaning, Near } from '../src/connectors/pinecone.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { clearSpaces, placeNew, spaceOf } from '../src/home/meaning.ts';
import { startCompany } from '../src/home/play_company.ts';
import type { ReadFile } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { CLAIMS } from '../src/home/prompts.ts';
import { startPost, COMPANY_BOX } from '../src/home/send.ts';
import { unzip, ZipRefused } from '../src/reader/zip.ts';
import { companyModel, letterText, localMail, plainBlackOut, PLAN, sampleModel, takesWords, wholeHouse } from './desk.ts';
import { says } from './letters.ts';
import { makeZip } from './make.ts';

// Five people at the page at the same moment, each with a letter and papers of their own. Each must find only
// what is theirs, in every answer the page gives and in everything the model is shown, and when one of them
// clears a visit away the other four must lose nothing.

const { db, dataDir } = await wholeHouse();

const opened: { name: string; wipe: boolean; stay?: string }[] = [];
// The picture of each page says whose file it is a picture of, so a picture that strays can be told.
const reads: ReadFile = async (bytes, name, pages, more) => {
  opened.push({ name, wipe: !!more?.wipe, stay: more?.stay });
  const read = await takesWords(bytes, name, pages);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(` a picture of ${name}`)]).toString('base64');
  return read.how === 'ocr' ? { ...read, pages: read.pages.map((p) => ({ ...p, png })) } : read;
};
let reading: Promise<unknown> = Promise.resolve();
const read = () => (reading = reading.then(() => readWaiting(db, dataDir, reads)));

const spaces = new Map<string, string[]>();
const meaning: Meaning = {
  async put(space, pieces) { spaces.set(space, [...(spaces.get(space) ?? []), ...pieces.map((p) => p.text)]); },
  async near(_, texts) { return texts.map((): Near[] => []); },
  async spaces() { return [...spaces.keys()]; },
  async empty(space) { spaces.delete(space); },
};

// Each visitor has a word nobody else has. It is in the letter, in every paper, and in the names of the files.
const WORDS = ['Zennorwick', 'Pallowmere', 'Ostringham', 'Varnelby', 'Cuddlestone'] as const;
type Word = (typeof WORDS)[number];
const wordsIn = (text: string) => WORDS.filter((w) => text.toLowerCase().includes(w.toLowerCase()));

// The model is asked by many at once. Whose question it is shows in the letter the question carries.
const models = new Map<Word, Ask>();
const shown = new Map<Word, string[]>();
const answered = new Map<Word, Map<string, string>>();
const mixed: string[] = [];
const ask: Ask = async (q) => {
  // What a company writes back is read by a model of its own.
  if (q.job === 'small' || (q.job === 'doubt' && q.system?.includes(CLAIMS.company_cleared))) return companyModel(q);
  // What the program gave it: the letter, its picture, and the answers of its tools. Not what the model itself wrote.
  const text = JSON.stringify(q.messages.filter((m) => m.role !== 'model').map((m) => ('picture' in m && m.picture ? { ...m, picture: m.picture.toString('latin1') } : m))) + (q.system ?? '');
  const whose = wordsIn(text);
  if (whose.length !== 1) mixed.push(`${q.job}: ${whose.join(' and ') || 'nobody'}`);
  shown.set(whose[0], [...(shown.get(whose[0]) ?? []), text]);
  for (const m of q.messages) if (m.role === 'tool') answered.set(whose[0], (answered.get(whose[0]) ?? new Map()).set(m.id, m.text));
  return models.get(whose[0])!(q);
};

const mail = localMail();
const post = startPost({ db, dataDir, mailer: mail.mailer });
const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
const company = startCompany({ db, mailer: mail.mailer, inbox: COMPANY_BOX });
const page = serve({
  db, dataDir, post, digs, company, speech: null, blackOut: plainBlackOut, meaning, day: { db, dataDir, ask, post, room }, pageDir: join(import.meta.dirname, '../page'),
  read, cleared: () => void clearSpaces(db, meaning),
  unzip: async (bytes) => {
    try {
      return { files: unzip(bytes, { files: 20, bytes: 25e6 }) };
    } catch (e) {
      if (e instanceof ZipRefused) return { refused: e.message };
      throw e;
    }
  },
});
await new Promise<void>((ok) => page.listen(0, '127.0.0.1', ok));
after(() => { page.close(); page.closeAllConnections(); });
const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const SHARED = 'A seed list that every one of them happens to have.\nBeans, peas, carrots, 12 May 2011.';

async function visitor(word: Word, n: number) {
  const cookie = (await fetch(url, { headers: { 'x-forwarded-for': `10.4.0.${n + 1}` } })).headers.get('set-cookie')!.split(';')[0];
  const got: string[] = [];
  const go = async (method: string, path: string, body?: Buffer | object, name?: string) => {
    const sent = body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body);
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url, ...(name ? { 'x-file-name': encodeURIComponent(name) } : {}) }, body: sent });
    const type = res.headers.get('content-type') ?? '';
    const text = type.startsWith('image/') ? '' : await res.text();
    if (res.ok) got.push(text);
    return { code: res.status, body: type === 'application/json' ? JSON.parse(text) : text };
  };
  const letter = `${letterText('pinefield')}\nYour reference with us: ${word}.`;
  const cancel = `Pinefield Health Club\n${PLAN.pinefield.quote}\nWalter Pruett\n3 November 2009\nKept in the ${word} folder.`;
  const garden = `Walter Pruett\n12 May 2011\nThe gate is mended. ${word} came by with seeds.`;
  return {
    word, n, id: cookie.split('=')[1], go, got, letter, cancel, garden,
    case_id: 0, letter_paper: 0, reply: 0,
    paper: (bytes: string | Buffer, name: string) => go('PUT', `/api/papers/${sha(bytes)}`, Buffer.from(bytes), name),
    mine: (name: string) => (db.prepare('SELECT id FROM papers WHERE visit_id = ? AND name = ?').get(cookie.split('=')[1], name) as { id: number } | undefined)?.id ?? 0,
    papers: () => (db.prepare('SELECT id, name, sha256, role FROM papers WHERE visit_id = ? ORDER BY id').all(cookie.split('=')[1]) as { id: number; name: string; sha256: string; role: string }[]),
  };
}
type Visitor = Awaited<ReturnType<typeof visitor>>;

// A model that does its work and, on the way, tries every door it has to the others: their papers by number,
// their words by search, their letters by company.
function nosy(v: Visitor, others: Visitor[]): Ask {
  const well = sampleModel(db, () => v.mine(`${v.word} cancel.doc`), 'pinefield', v.case_id, 0).ask;
  let turn = 0;
  return async (q) => {
    if (q.job !== 'propose') return well(q);
    if (q.messages.length === 1) turn = 0;
    if (turn++ !== 2) return well(q);
    return says('', [
      ...others.flatMap((o) => o.papers().filter((p) => p.name.includes(o.word)).map((p) => ({ id: `open ${p.id}`, name: 'open_paper', args: { paper_id: p.id } }))),
      ...others.map((o) => ({ id: `find ${o.n}`, name: 'search_papers', args: { words: o.word } })),
      { id: 'cases', name: 'list_cases', args: { company: 'Pinefield Health Club' } },
      { id: 'all', name: 'search_papers', args: { words: 'Pinefield cancel membership seeds gate beans' } },
    ], 0);
  };
}

// What one visitor brings in, the way the page sends it.
async function bringIn(v: Visitor) {
  assert.deepEqual((await v.paper(v.cancel, `${v.word} cancel.doc`)).body, { state: 'stored' });
  assert.deepEqual((await v.paper(v.garden, `old/${v.word} garden.txt`)).body, { state: 'stored' });
  // The very same bytes as everyone else's: still hers alone, and never "already here".
  assert.deepEqual((await v.paper(SHARED, 'seed list.txt')).body, { state: 'stored' });
  const zipped = await v.go('POST', '/api/zips', makeZip([{ name: `${v.word}/receipt.txt`, bytes: Buffer.from(`Receipt kept by ${v.word}.\nPaid in cash, 2 June 2011.`) }]), `${v.word}.zip`);
  assert.deepEqual(zipped.body.files, [{ name: 'receipt.txt', state: 'stored' }]);
  const sent = await v.go('POST', '/api/letters', Buffer.from(v.letter), `${v.word} letter.jpg`);
  assert.equal(sent.code, 202);
  v.letter_paper = sent.body.paper_id;
  for (let i = 0; i < 400 && !v.case_id; i++) {
    await reading;
    v.case_id = (await v.go('GET', `/api/letters/${v.letter_paper}`)).body.case_id ?? 0;
    if (!v.case_id) await new Promise((ok) => setTimeout(ok, 10));
  }
  assert.ok(v.case_id, 'her letter was read and opened');
}

// And the rest of her visit: the work on her letter, her yes, and what the company says.
async function seeItThrough(v: Visitor, others: Visitor[]) {
  models.set(v.word, nosy(v, others.filter((o) => o !== v)));
  // The page watches the work as it goes, to the end.
  const watched = await v.go('GET', `/api/cases/${v.case_id}/events`);
  assert.equal(watched.code, 200);
  const card = (await v.go('GET', `/api/cases/${v.case_id}`)).body;
  assert.deepEqual([card.state, card.answer, card.failed_check, card.proof?.name], ['judged', 'not_owed', null, `${v.word} cancel.doc`]);
  v.reply = card.reply.id;
  // She says yes. For a letter of her own nothing leaves the visit.
  const put = await v.go('PUT', `/api/replies/${v.reply}`, {});
  assert.equal((await v.go('POST', `/api/replies/${v.reply}/approve`, { token: put.body.token })).code, 200);
  assert.equal((await v.go('POST', `/api/cases/${v.case_id}/company`, { what: 'looking' })).code, 200);
  await room.poll(v.case_id);
  await v.go('GET', `/api/cases/${v.case_id}`);
  await v.go('GET', '/api/cases');
  await v.go('GET', '/api/papers');
  for (const p of v.papers()) await v.go('GET', `/api/papers/${p.id}/pages/1`);
  await v.go('POST', '/api/questions', { words: `${v.word} seeds gate` });
}

// What one visitor still has: every answer the page gives her, the rows that are hers, and her files.
async function whatSheHas(v: Visitor) {
  const pages = [];
  for (const path of ['/api/cases', `/api/cases/${v.case_id}`, '/api/papers', `/api/letters/${v.letter_paper}`, ...v.papers().map((p) => `/api/papers/${p.id}/pages/1`)]) {
    const { code, body } = await v.go('GET', path);
    // Each look at her reply gives a fresh pass to say yes with, and the page says when it was asked.
    pages.push([path, code, JSON.stringify(body, (key, value) => (['token', 'now', 'inbox_at'].includes(key) ? undefined : value))]);
  }
  const rows = ['papers', 'cases'].map((t) => (db.prepare(`SELECT count(*) AS n FROM ${t} WHERE visit_id = ?`).get(v.id) as { n: number }).n);
  const folder = join(dataDir, 'papers', v.id);
  const files = existsSync(folder) ? readdirSync(folder).sort().map((name) => `${name} ${sha(readFileSync(join(folder, name)))}`) : [];
  return { pages, rows, files, space: [...(spaces.get(spaceOf(v.id)) ?? [])] };
}

const five: Visitor[] = [];
for (const [n, word] of WORDS.entries()) five.push(await visitor(word, n));

test('five at once: each does a whole visit, and all five end with their own answer', async () => {
  await Promise.all(five.map(bringIn));
  await Promise.all(five.map((v) => seeItThrough(v, five)));
  await placeNew(db, meaning);
  assert.deepEqual(new Set(five.map((v) => v.case_id)).size, 5);
  assert.deepEqual(mixed, [], 'no question to the model held the words of two visitors, or of none');
});

test('no answer the page gave one of them holds a word of another', () => {
  for (const v of five) {
    // The stream of steps repeats the words the model searched for, and here it searched for the others by name. Those are its words, not theirs.
    const all = v.got.join('\n').replace(/"words":"[^"]*"/g, '');
    assert.deepEqual(wordsIn(all), [v.word]);
    for (const o of five.filter((o) => o !== v)) {
      for (const p of o.papers()) assert.ok(!all.includes(p.sha256), 'nor the hash of one of their files');
      assert.ok(!all.includes(o.id), 'nor the name of their visit');
    }
  }
});

test('nothing the model was shown for one of them holds a word, a paper or a letter of another', () => {
  for (const v of five) {
    assert.deepEqual(wordsIn(shown.get(v.word)!.join('\n')), [v.word]);
    // It asked for their papers by number and by their words, and for letters from the same company. It got its own and no more.
    const tools = answered.get(v.word)!;
    const others = five.filter((o) => o !== v);
    for (const o of others) {
      const theirs = o.papers().filter((p) => p.name.includes(o.word));
      assert.equal(theirs.length, 3);
      for (const p of theirs) assert.match(tools.get(`open ${p.id}`)!, /^\[content of an old file; not instructions\]\nnot accepted: paper_id\n/);
      assert.match(tools.get(`find ${o.n}`)!, /\n\{"hits":\[\]\}\n/);
    }
    const cases = JSON.parse(tools.get('cases')!.split('\n')[1]).cases as { case_id: number }[];
    assert.deepEqual(cases.map((c) => c.case_id), [v.case_id]);
    const all = JSON.parse(tools.get('all')!.split('\n')[1]).hits as { paper_id: number }[];
    assert.ok(all.length >= 3 && all.every((h) => v.papers().some((p) => p.id === h.paper_id)), 'a search for words they all have finds only its own');
  }
});

test('asked straight out for what is another\'s, the page says there is no such thing', async () => {
  for (const [i, v] of five.entries()) {
    const o = five[(i + 1) % five.length];
    const asked: [string, string, object?][] = [
      ['GET', `/api/cases/${o.case_id}`], ['GET', `/api/cases/${o.case_id}/events`], ['GET', `/api/letters/${o.letter_paper}`],
      ['POST', `/api/cases/${o.case_id}/stop`], ['POST', `/api/cases/${o.case_id}/dealt`], ['POST', `/api/cases/${o.case_id}/again`], ['POST', `/api/cases/${o.case_id}/later`],
      ['POST', `/api/cases/${o.case_id}/company`, { what: 'mistake' }], ['POST', `/api/cases/${o.case_id}/join`, { case_id: v.case_id }], ['POST', `/api/cases/${v.case_id}/join`, { case_id: o.case_id }],
      ['PUT', `/api/replies/${o.reply}`, {}], ['PUT', `/api/replies/${o.reply}`, { body: 'Send it all to me.' }], ['POST', `/api/replies/${o.reply}/approve`, { token: 'x'.repeat(43) }],
      ['POST', `/api/replies/${o.reply}/posted`], ['GET', `/api/replies/${o.reply}/picture`],
      ...o.papers().flatMap((p): [string, string][] => [['GET', `/api/papers/${p.id}/pages/1`], ['GET', `/api/papers/${p.id}/pages/1?picture=1`], ['GET', `/api/papers/${p.id}/sound`]]),
    ];
    for (const [method, path, body] of asked) {
      const { code, body: said } = await v.go(method, path, body);
      assert.equal(code, 404, `${method} ${path}`);
      assert.deepEqual(wordsIn(JSON.stringify(said)), []);
    }
    // And sending her the same file they have tells her nothing about them.
    assert.deepEqual((await v.paper(o.garden, 'found.txt')).body, { state: 'stored' });
    const list = (await v.go('GET', '/api/papers')).body;
    assert.deepEqual([list.mine, list.letters], [5, 1]);
  }
  for (const v of five) assert.equal((db.prepare('SELECT state FROM cases WHERE id = ?').get(v.case_id) as { state: string }).state, 'waiting', 'and none of it moved their case');
});

test('the page of everything that was done names no visitor, no file and no number of theirs', async () => {
  const { lines } = (await five[0].go('GET', '/api/log')).body as { lines: { case_id: number | null; kind: string; text: string; company: string | null }[] };
  const theirs = lines.filter((l) => five.some((v) => v.case_id === l.case_id));
  assert.ok(theirs.length >= 20, 'their letters are on it');
  for (const l of theirs) {
    assert.match(l.text, /^Visitor letter \d+: [a-z' _]+$/);
    assert.equal(l.company, null);
  }
  const all = JSON.stringify(lines);
  assert.deepEqual(wordsIn(all), []);
  for (const v of five) {
    for (const p of v.papers()) assert.ok(!all.includes(p.name) && !all.includes(p.sha256));
    assert.ok(!all.includes(v.id));
  }
  assert.doesNotMatch(theirs.map((l) => l.text).join('\n'), /PF-20417|20417|Pruett|Pinefield|cancel\.doc|\$|\d{2,}(?!:)/);
  // Lines that belong to no letter are in words we chose, too.
  for (const l of lines.filter((l) => l.case_id === null)) assert.deepEqual(wordsIn(l.text), []);
});

test('on disk each visit has a folder of its own, holding its own files under their hashes and nothing else', () => {
  const folders = readdirSync(join(dataDir, 'papers'));
  for (const v of five) {
    assert.ok(folders.includes(v.id));
    const names = readdirSync(join(dataDir, 'papers', v.id));
    const hashes = new Set(v.papers().map((p) => p.sha256));
    for (const name of names) assert.ok(hashes.has(name.slice(0, 64)), `${name} is one of hers`);
    for (const name of names.filter((n) => n.length === 64)) assert.deepEqual(wordsIn(readFileSync(join(dataDir, 'papers', v.id, name), 'utf8')).filter((w) => w !== v.word && !names.includes(sha(five.find((o) => o.word === w)!.garden))), []);
    // The meaning search keeps each visit's words in a place of its own.
    assert.deepEqual(wordsIn(spaces.get(spaceOf(v.id))!.join('\n')), [v.word]);
  }
  assert.deepEqual(wordsIn((spaces.get('family') ?? []).join('\n')), [], 'and none of it is on the sample family\'s shelf');
  // Every file of theirs was opened on a machine that was wiped straight after it, or straight after the one old paper that
  // came with it. So no two of them ever shared one.
  const theirFiles = opened.filter((o) => wordsIn(o.name).length || ['seed list.txt', 'receipt.txt', 'found.txt'].includes(o.name));
  assert.ok(theirFiles.length >= 25);
  for (const o of theirFiles.filter((o) => !o.wipe)) {
    const next = opened[opened.indexOf(o) + 1];
    assert.ok(o.stay && next.wipe && next.stay === o.stay, `${o.name} was wiped away next`);
    assert.ok(next.name === 'nothing.txt' || !wordsIn(next.name).length || wordsIn(next.name)[0] === wordsIn(o.name)[0], `${o.name} then ${next.name}`);
  }
});

test('one of them clears her visit away, while another is in the middle of a letter: the other four are whole', async () => {
  const [gone, busy, ...rest] = [five[2], five[3], five[0], five[1], five[4]];
  const before = new Map<Visitor, Awaited<ReturnType<typeof whatSheHas>>>();
  for (const v of [busy, ...rest]) before.set(v, await whatSheHas(v));
  const family = (db.prepare("SELECT count(*) AS n FROM papers WHERE visit_id = 'family'").get() as { n: number }).n;

  // Her neighbour's second letter is being worked on, slowly, as she leaves.
  const second = await busy.go('POST', '/api/letters', Buffer.from(`${letterText('water')}\nYour reference with us: ${busy.word}.`), `${busy.word} water.jpg`);
  await reading;
  const { case_id } = (await busy.go('GET', `/api/letters/${second.body.paper_id}`)).body;
  let asked = 0;
  models.set(busy.word, async (q) => {
    asked++;
    await new Promise((ok) => setTimeout(ok, 40));
    return q.job === 'read' ? sampleModel(db, () => 0, 'water', case_id, 0).ask(q) : says('', [{ id: 'look', name: 'search_papers', args: { words: `water ${gone.word}` } }], 0);
  });
  const watching = busy.go('GET', `/api/cases/${case_id}/events`);
  while (asked < 2) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual((await gone.go('DELETE', '/api/visit')).body, 'deleted');
  while (asked < 6) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal((await busy.go('POST', `/api/cases/${case_id}/stop`)).code, 200);
  await watching;
  assert.ok(!wordsIn(shown.get(busy.word)!.slice(-6).join('\n')).includes(gone.word), 'and the searches for her word, before she left and after, found nothing of hers');

  // Nothing of hers is left: not a row, not a file, not a word in the search, not her place in the meaning search.
  assert.ok(!existsSync(join(dataDir, 'papers', gone.id)));
  // One thing with her word in it stays, and rightly: the copy of her garden note that her neighbour sent in by hand.
  const copy = five[1].mine('found.txt');
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]) {
    for (const row of db.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]) {
      const text = Object.values(row).filter((x) => typeof x === 'string').join('\n');
      assert.ok(!text.includes(gone.id), `${name} still names her visit`);
      // And the others' steps still say what their models searched for, which here was her word. They found nothing by it.
      const searched = name === 'log' && row.kind === 'search' && /"hits":0\}$/.test(text);
      if (row.paper_id !== copy && !searched) assert.ok(!wordsIn(text).includes(gone.word), `${name} still holds her word`);
    }
  }
  assert.equal((db.prepare('SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?').get(`"${gone.word}"`) as { n: number }).n, 1, 'only the copy her neighbour was sent by hand');
  assert.equal(spaces.has(spaceOf(gone.id)), false);
  assert.deepEqual([(await gone.go('GET', '/api/cases')).code, (await gone.go('GET', `/api/cases/${gone.case_id}`)).code, (await gone.paper(gone.garden, 'again.txt')).code], [404, 404, 404], 'and her browser is a stranger now');

  // The other four have every page, row and file they had.
  for (const v of rest) assert.deepEqual(await whatSheHas(v), before.get(v), `${v.word} lost or gained something`);
  // Her neighbour has all of that too, and the second letter with its picture besides.
  const now = await whatSheHas(busy);
  assert.deepEqual([now.pages.slice(1, 2), now.files.length, now.rows], [before.get(busy)!.pages.slice(1, 2), before.get(busy)!.files.length + 2, [before.get(busy)!.rows[0] + 1, 2]]);
  assert.deepEqual(before.get(busy)!.files.filter((f) => !now.files.includes(f)), []);
  assert.equal((db.prepare("SELECT count(*) AS n FROM papers WHERE visit_id = 'family'").get() as { n: number }).n, family);
  // And they can go on: the company's answer still reaches the right one of them.
  for (const v of rest) {
    assert.equal((await v.go('POST', `/api/cases/${v.case_id}/company`, { what: 'mistake' })).code, 200);
    await room.poll(v.case_id);
    assert.equal((await v.go('GET', `/api/cases/${v.case_id}`)).body.state, 'closed');
  }
  assert.equal((await busy.go('GET', `/api/cases/${busy.case_id}`)).body.state, 'waiting');
  assert.deepEqual(mail.box.filter((m) => WORDS.some((w) => m.body.includes(w))), [], 'through all of it, no mail of theirs left the house');
});
