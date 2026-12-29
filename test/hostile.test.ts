import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { config } from '../src/config.ts';
import { openDb } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { readWaiting } from '../src/home/intake.ts';
import { readerAt, unzipAt, type ReadFile } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { startPost } from '../src/home/send.ts';
import { kindOf } from '../src/reader/kind.ts';
import { chunksOf, layOut } from '../src/reader/pages.ts';
import { htmlToText } from '../src/reader/words.ts';
import { makeZip } from './make.ts';
import { tempDir } from './tmp.ts';

// Files built to do harm, sent the way a visitor sends files: through the page, to the reader running beside it as
// its own program, and back. Every one of them is put together here, so none is kept in this repo.

const freePort = () => new Promise<number>((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => ok(port));
  });
});

// The reader as it really runs, with a command of our own where the machine would be wiped.
async function startReader(wipe?: string) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(import.meta.dirname, '../src/reader/main.ts')], { env: { ...process.env, PORT: String(port), WIPE_COMMAND: wipe ?? '' }, stdio: ['ignore', 'pipe', 'ignore'] });
  after(() => void child.kill());
  await new Promise<void>((ok, no) => {
    child.stdout.on('data', (d) => String(d).includes('reader ready') && ok());
    child.on('exit', () => no(new Error('the reader did not start')));
  });
  return `http://127.0.0.1:${port}`;
}

const dataDir = tempDir('hostile-');
const db = openDb(dataDir);
const readerUrl = await startReader();
const really = readerAt(readerUrl, 0.3);
// A file whose name starts with "words" is taken as the words in it, with the file itself as its picture. The rest go to the reader.
const reads: ReadFile = async (bytes, name, pages, more) => {
  if (!name.startsWith('words')) return really(bytes, name, pages, more);
  const sheets = layOut(bytes.toString('utf8')).map((s) => ({ ...s.page, png: bytes.toString('base64') }));
  return { how: 'ocr', pages: sheets, chunks: chunksOf(sheets), more_pages: 0 };
};
let reading: Promise<unknown> = Promise.resolve();
const read = () => (reading = reading.then(() => readWaiting(db, dataDir, reads)));
const nobody = async () => { throw new Error('no model is asked here'); };
const page = serve({
  db, dataDir, digs: startDigs({ db, dataDir, ask: nobody, day: 1 }), post: startPost({ db, dataDir, mailer: null }), speech: null, blackOut: null,
  pageDir: join(import.meta.dirname, '../page'), read, unzip: unzipAt(readerUrl, 0.3),
});
await new Promise<void>((ok) => page.listen(0, '127.0.0.1', ok));
after(() => { page.close(); page.closeAllConnections(); });
const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;

type Got = { code: number; type: string; headers: Headers; bytes: Buffer; body: any };
let callers = 0;
async function browser() {
  const cookie = (await fetch(url, { headers: { 'x-forwarded-for': `10.2.${callers >> 4}.${++callers}` } })).headers.get('set-cookie')!.split(';')[0];
  const go = async (method: string, path: string, body?: Buffer | string, name?: string, raw = false): Promise<Got> => {
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url, ...(name === undefined ? {} : { 'x-file-name': raw ? name : encodeURIComponent(name) }) }, body: body === undefined ? undefined : new Uint8Array(Buffer.from(body)) });
    const bytes = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get('content-type') ?? '';
    return { code: res.status, type, headers: res.headers, bytes, body: type === 'application/json' ? JSON.parse(bytes.toString()) : null };
  };
  const id = cookie.split('=')[1];
  return {
    id, go,
    paper: (bytes: Buffer | string, name: string) => go('PUT', `/api/papers/${createHash('sha256').update(bytes).digest('hex')}`, bytes, name),
    letter: (bytes: Buffer | string, name = 'IMG_0001.jpg') => go('POST', '/api/letters', bytes, name),
    zip: (bytes: Buffer, name = 'old computer.zip') => go('POST', '/api/zips', bytes, name),
    kept: () => db.prepare('SELECT id, folder, name, state, how, role FROM papers WHERE visit_id = ? ORDER BY id').all(id) as { id: number; folder: string; name: string; state: string; how: string | null; role: string }[],
  };
}

// Everything on disk. A visitor's file is only ever kept under the hash of what is in it, in that visit's own folder.
const onDisk = () => readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dataDir.length + 1));
const KEPT = /^papers\/[A-Za-z0-9_-]{43}\/[0-9a-f]{64}(\.\d+\.png|\.wav)?$/;
function nothingStrays() {
  for (const path of onDisk().filter((p) => p.includes('/'))) assert.match(path, KEPT);
  assert.deepEqual(readdirSync(dataDir).filter((n) => !/^(papers|[\w.-]+\.(db|sqlite)(-wal|-shm)?)$/.test(n)), []);
}
const refusals = () => (db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'refused' AND public = 1").get() as { n: number }).n;
const words = Buffer.from('Tarnbeck Water\nA letter about water, account 3381-07.');

test('a zip whose names point outside lands inside the visit, under names that point nowhere', async () => {
  const a = await browser();
  const names = ['../../../etc/cron.d/run-me', '..\\..\\Windows\\win.ini', '/root/.ssh/authorized_keys', 'ok/./../../up.txt', 'C:/Users/x/startup.bat', './.profile', 'a/b/../../../../../../tmp/out.txt'];
  const said = await a.zip(makeZip(names.map((name, i) => ({ name, bytes: Buffer.from(`file ${i} of a zip that points outside`) }))));
  await reading;
  assert.equal(said.code, 200);
  assert.deepEqual(said.body.files.map((f: { name: string; state: string }) => [f.name, f.state]), [['run-me', 'stored'], ['win.ini', 'stored'], ['authorized_keys', 'stored'], ['up.txt', 'stored'], ['startup.bat', 'stored'], ['profile', 'stored'], ['out.txt', 'stored']]);
  for (const p of a.kept()) assert.deepEqual([p.folder, /[\\/]|^\./.test(p.name)], ['brought in', false]);
  nothingStrays();
  for (const place of ['etc', 'Windows', 'root', 'tmp', 'ok', 'a']) assert.ok(!existsSync(join(dataDir, place)) && !existsSync(join(dataDir, 'papers', place)) && !existsSync(join(dataDir, 'papers', a.id, place)));
});

test('a link inside a zip is left out, and what lies beside it is kept', async () => {
  const a = await browser();
  const said = await a.zip(makeZip([
    { name: 'passwords', bytes: Buffer.from('/etc/passwd'), link: true },
    { name: 'Letters/key', bytes: Buffer.from('../../../../proc/self/environ'), link: true },
    { name: 'Letters/water.txt', bytes: words },
  ]));
  await reading;
  assert.deepEqual(said.body.files, [{ name: 'water.txt', state: 'stored' }]);
  assert.deepEqual(a.kept().map((p) => p.name), ['water.txt']);
  nothingStrays();
});

test('a zip that would grow past the limit, lies about its size, holds another zip, is cut short or is no zip is refused whole', async () => {
  const a = await browser();
  const inner = makeZip([{ name: 'a.txt', bytes: words }]);
  const whole = makeZip([{ name: 'a.txt', bytes: words }, { name: 'b.txt', bytes: Buffer.from('second') }]);
  // A little over the limit of zeros packs to about a thousandth of its size.
  const grows = makeZip([{ name: 'zeros.txt', bytes: Buffer.alloc(config.zip_unpacked_mb * 1024 * 1024 + 1) }]);
  assert.ok(grows.length < 100_000);
  const refused: [string, Buffer, string][] = [
    ['grows past the limit', grows, 'too big when unpacked'],
    ['many small ones that add up', makeZip(Array.from({ length: 6 }, (_, i) => ({ name: `${i}.txt`, bytes: Buffer.alloc(5 * 1024 * 1024, i) }))), 'too big when unpacked'],
    ['says it is ten bytes', makeZip([{ name: 'small.txt', bytes: Buffer.alloc(30_000_000), claimedSize: 10 }]), 'damaged'],
    ['more files than we take', makeZip(Array.from({ length: config.zip_files + 1 }, (_, i) => ({ name: `${i}.txt`, bytes: Buffer.from(`${i}`) }))), 'too many files'],
    ['a zip inside', makeZip([{ name: 'in.zip', bytes: inner }]), 'a zip inside a zip'],
    ['a zip inside under another name', makeZip([{ name: 'holiday.jpg', bytes: inner }, { name: 'a.txt', bytes: words }]), 'a zip inside a zip'],
    ['a zip in a zip in a zip', makeZip([{ name: 'x.zip', bytes: makeZip([{ name: 'y.zip', bytes: inner }]) }]), 'a zip inside a zip'],
    ['cut in the middle', whole.subarray(0, whole.length >> 1), 'not a whole zip'],
    ['its list of files cut away', Buffer.concat([whole.subarray(0, 40), whole.subarray(whole.length - 22)]), 'damaged list of files'],
    ['no zip at all', Buffer.from('<html><script>alert(1)</script></html>'), 'not a whole zip'],
  ];
  for (const [what, zip, why] of refused) {
    const before = refusals();
    const said = await a.zip(zip);
    assert.deepEqual([said.code, said.body, refusals() - before], [413, { error: 'refused', why }, 1], what);
    assert.deepEqual(a.kept(), [], what);
  }
  await reading;
  assert.ok(!existsSync(join(dataDir, 'papers', a.id)) || readdirSync(join(dataDir, 'papers', a.id)).length === 0);
  // The reader is still there for the next one.
  assert.equal((await a.zip(whole)).code, 200);
  await reading;
});

test('a file is opened by what is in it and never by its name, or it is not opened at all', async () => {
  const script = '<script>alert(document.cookie)</script><img src=x onerror="alert(2)">';
  const sent: [string, Buffer][] = [
    ['holiday.jpg', makeZip([{ name: 'a.txt', bytes: words }])],
    ['notes.txt', Buffer.concat([Buffer.from('MZ\x90\0'), Buffer.alloc(400, 7)])],
    ['statement.pdf', Buffer.from(`<!doctype html><html><body><p>Dear Walter, account 3381-07 is due.</p>${script}</body></html>`)],
    ['drawing.svg', Buffer.from(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">${script}<text>A bill for water</text></svg>`)],
    ['cut.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog')],
    ['cut.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])],
    ['cut.docx', makeZip([{ name: '[Content_Types].xml', bytes: Buffer.from('<Types/>') }]).subarray(0, 60)],
    ['photo.png', Buffer.from('\x89PNG\r\n\x1a\n not a picture after all', 'latin1')],
    ['song.mp3', Buffer.from('ID3 and then nothing that is sound')],
    ['nothing but noise.doc', Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 73) % 256))],
  ];
  const a = await browser();
  for (const [name, bytes] of sent) assert.deepEqual((await a.paper(bytes, name)).body, { state: 'stored' }, name);
  await reading;
  const kept = a.kept();
  assert.equal(kept.length, sent.length);
  for (const p of kept) {
    assert.ok(['unopened', 'locked', 'done'].includes(p.state), `${p.name} is ${p.state}`);
    const text = (db.prepare('SELECT text FROM chunks WHERE paper_id = ?').all(p.id) as { text: string }[]).map((c) => c.text).join('\n');
    assert.doesNotMatch(text, /<script|onerror|onload|alert\(/, p.name);
  }
  // Nothing built to look like one thing was taken for it.
  for (const name of ['holiday.jpg', 'notes.txt', 'cut.jpg', 'cut.pdf', 'photo.png', 'song.mp3', 'nothing but noise.doc']) assert.equal(kept.find((p) => p.name === name)!.state, 'unopened', name);
  const listed = (await a.go('GET', '/api/papers')).body;
  assert.deepEqual([listed.mine, listed.waiting, listed.unopened.length + listed.ready], [sent.length, 0, sent.length]);
  nothingStrays();

  assert.deepEqual(sent.slice(0, 4).map(([name, bytes]) => kindOf(bytes, name).is), ['unknown', 'unknown', 'html', 'text']);
  assert.deepEqual([kindOf(Buffer.alloc(0), 'empty.pdf').is, kindOf(Buffer.from('%PDF-1.4'), 'holiday.jpg').is, kindOf(Buffer.from('GIF89a'), 'letter.doc').is], ['unknown', 'pdf', 'image']);
  // When a web page is opened, only its words are taken.
  const taken = htmlToText(`<html><head><title>t</title><style>p{}</style></head><body><p>Dear Walter</p>${script}<a href="javascript:alert(3)">Pay now</a></body></html>`);
  assert.deepEqual([/Dear Walter/.test(taken), /Pay now/.test(taken), /[<>]|alert|onerror|javascript:/.test(taken)], [true, true, false]);
});

test('her letter can be none of these either: one that will not open makes no case', async () => {
  const a = await browser();
  const sent = await a.letter(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>'), 'letter.svg');
  await reading;
  assert.equal(sent.code, 202);
  assert.deepEqual((await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body, { failed: true });
  assert.deepEqual([(await a.go('GET', '/api/cases')).body.cases.length, a.kept().map((p) => [p.role, p.state])], [0, [['demand', 'unopened']]]);
});

test('empty, too big, or with a name that is no name: turned away at the door with nothing kept', async () => {
  const a = await browser();
  const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
  const over = (mb: number) => Buffer.alloc(mb * 1e6 + 1, 'a');
  const tries: [string, () => Promise<Got>, number][] = [
    ['an empty paper', () => a.paper('', 'empty.txt'), 400],
    ['an empty letter', () => a.letter(''), 400],
    ['an empty zip', () => a.zip(Buffer.alloc(0)), 400],
    ['a paper over the limit', () => a.paper(over(config.file_mb.visit), 'big.txt'), 413],
    ['a letter over the limit', () => a.letter(over(config.letter_photo_mb)), 413],
    ['a zip over the limit', () => a.zip(over(config.zip_unpacked_mb)), 413],
    ['a paper with no name', () => a.go('PUT', `/api/papers/${sha(words)}`, words), 400],
    ['a zip with no name', () => a.go('POST', '/api/zips', makeZip([{ name: 'a.txt', bytes: words }])), 400],
    ['a name that is only a way out', () => a.paper(words, '../../..'), 400],
    ['a name that is only dots and blanks', () => a.paper(words, ' . / .. / '), 400],
    ['a name that is only marks nobody can see', () => a.paper(words, '\x00\x07\x1f\x7f'), 400],
    ['a name that cannot be read', () => a.go('PUT', `/api/papers/${sha(words)}`, words, '%E0%A4%A', true), 400],
    ['a hash that is not the hash of the file', () => a.go('PUT', `/api/papers/${'c'.repeat(64)}`, words, 'water.txt'), 400],
    ['a hash that is no hash', () => a.go('PUT', '/api/papers/..%2F..%2Fetc%2Fpasswd', words, 'water.txt'), 404],
  ];
  for (const [what, send, code] of tries) {
    const said = await send();
    assert.equal(said.code, code, what);
    assert.equal(said.type, 'application/json', what);
  }
  await reading;
  assert.deepEqual(a.kept(), []);
  assert.ok(!existsSync(join(dataDir, 'papers', a.id)) || readdirSync(join(dataDir, 'papers', a.id)).length === 0);
  nothingStrays();
});

const ODD = [
  'CON', 'NUL.txt', 'a'.repeat(300) + '.txt', 'tab\there\nand a new line.txt', '-rf --no-preserve-root.txt', '$(touch pwned).txt', '`id`;rm -rf ~.txt', '%2e%2e%2fup.txt',
  '<img src=x onerror=alert(1)>.txt', '"><script>alert(1)</script>.txt', "'; DROP TABLE papers; --.txt", 'bill\u202egpj.exe', '名前のない手紙.txt', 'e\u0301te\u0301 2009.txt', '  spaces round it  .txt', 'file:///etc/passwd', 'x.txt\x00.png',
];

test('odd names are kept as plain names, are never a place on disk, and come back only as text', async () => {
  const [a, b] = [await browser(), await browser()];
  for (const [i, name] of ODD.entries()) assert.deepEqual((await a.paper(`words ${i} for a file with an odd name`, name)).body, { state: 'stored' }, name);
  const zipped = await b.zip(makeZip(ODD.map((name, i) => ({ name, bytes: Buffer.from(`zipped ${i} with an odd name`) }))), ODD[9]);
  assert.equal(zipped.code, 200);
  await reading;
  for (const p of [...a.kept(), ...b.kept()]) {
    assert.ok(p.name.length > 0 && p.name.length <= 120, p.name);
    assert.doesNotMatch(p.name, /[\x00-\x1f\x7f\\/]/);
    assert.ok(p.folder.length <= 200 && !/[\x00-\x1f\x7f\\]|\.\.(\/|$)/.test(p.folder), p.folder);
  }
  assert.equal(a.kept().length, ODD.length);
  nothingStrays();
  assert.ok(!existsSync('pwned') && !existsSync(join(dataDir, 'pwned')));
  // Asked for, the names are words in a list. No answer is a page of its own.
  for (const who of [a, b]) {
    const listed = await who.go('GET', '/api/papers');
    assert.deepEqual([listed.code, listed.type, listed.headers.get('x-content-type-options')], [200, 'application/json', 'nosniff']);
  }
  // A name that looks like a page is still only a name: kept as it came, and shown by the page as text.
  assert.ok(a.kept().some((p) => p.name === '<img src=x onerror=alert(1)>.txt'));
});

test('a name cannot carry the marks that turn its letters round', async () => {
  const a = await browser();
  await a.paper('words for a file whose name reads backwards', 'bill\u202egpj.exe');
  await a.zip(makeZip([{ name: 'bill\u2066\u202egpj.exe', bytes: Buffer.from('zipped, and its name reads backwards') }]));
  await reading;
  for (const p of a.kept()) assert.doesNotMatch(p.name, /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
});

const SAFE = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

test('what the page serves from a hostile file cannot run: words come as data, pictures as pictures, and every answer forbids script of its own', async () => {
  const a = await browser();
  const hostile = '<!doctype html><html><body onload="alert(1)"><script>fetch("/api/visit",{method:"DELETE"})</script><svg onload="alert(2)"></svg>Dear Walter, account 3381-07 is due.</body></html>';
  await a.paper(hostile, 'words of a web page <script>alert(3)<.html');
  await reading;
  const [paper] = a.kept();
  assert.equal(paper.state, 'done');
  const asked: [string, string, number][] = [
    ['/', 'text/html; charset=utf-8', 200],
    ['/page/page.js', 'text/javascript; charset=utf-8', 200],
    ['/page/look.css', 'text/css; charset=utf-8', 200],
    ['/page/nothing.html', 'application/json', 404],
    ['/page/..%2F..%2Fsrc%2Fconfig.ts', 'application/json', 404],
    ['/api/papers', 'application/json', 200],
    [`/api/papers/${paper.id}/pages/1`, 'application/json', 200],
    [`/api/papers/${paper.id}/pages/1?picture=1`, 'image/png', 200],
    [`/api/papers/${paper.id}/pages/9`, 'application/json', 404],
    [`/api/papers/${paper.id}/sound`, 'application/json', 404],
    [`/api/papers/${paper.id}`, 'application/json', 404],
    ['/api/log', 'application/json', 200],
    ['/api/cases', 'application/json', 200],
    ['/<script>alert(1)</script>', 'application/json', 404],
  ];
  for (const [path, type, code] of asked) {
    const got = await a.go('GET', path);
    assert.deepEqual([got.code, got.type], [code, type], path);
    assert.deepEqual([got.headers.get('content-security-policy'), got.headers.get('x-content-type-options'), got.headers.get('referrer-policy')], [SAFE, 'nosniff', 'no-referrer'], path);
    if (type === 'application/json') assert.doesNotThrow(() => JSON.parse(got.bytes.toString()), path);
  }
  assert.doesNotMatch(SAFE, /unsafe-inline|unsafe-eval|\*|https?:/);
  // The very bytes of the file go out as a picture, marked as one, with the browser told not to guess otherwise.
  const picture = await a.go('GET', `/api/papers/${paper.id}/pages/1?picture=1`);
  assert.equal(picture.bytes.toString(), hostile);
  const said = await a.go('POST', '/api/questions', JSON.stringify({ words: 'account 3381-07 <script>' }));
  assert.deepEqual([said.code, said.type, Array.isArray(said.body.papers)], [200, 'application/json', true]);
  // A refusal is as plain as an answer.
  const no = await a.go('POST', '/api/letters', JSON.stringify({ sample: '<script>alert(1)</script>' }));
  assert.deepEqual([no.code, no.type, no.body], [400, 'application/json', { error: 'refused' }]);
  // No other visit can ask for any of it.
  const b = await browser();
  for (const path of [`/api/papers/${paper.id}/pages/1`, `/api/papers/${paper.id}/pages/1?picture=1`]) assert.equal((await b.go('GET', path)).code, 404);
});

test('the page itself builds what it shows from text: no script written in the page, and none made from words', () => {
  const dir = join(import.meta.dirname, '../page');
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc="\/page\/[a-z0-9._-]+")[^>]*>|\son[a-z]+\s*=|javascript:|<iframe|<object|<embed|<base\b/i);
  const sinks = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc|createContextualFragment|DOMParser|setHTMLUnsafe)\b|\beval\s*\(|new Function\b|set(Timeout|Interval)\s*\(\s*['"`]/;
  const scripts = readdirSync(dir).filter((n) => n.endsWith('.js'));
  assert.ok(scripts.length >= 4);
  for (const name of scripts) {
    const code = readFileSync(join(dir, name), 'utf8');
    assert.doesNotMatch(code, sinks, name);
    // A link or a picture is only ever pointed at our own page.
    for (const [, to] of code.matchAll(/\b(?:href|src|action)\s*[:=]\s*(['"`][^'"`]*)/g)) assert.match(to, /^['"`](#|\/api\/|\/page\/|blob:|$)/, `${name}: ${to}`);
    for (const [, to] of code.matchAll(/(?<![.\w])at\((?!path\))(.{6})/g)) assert.match(to, /^['"`]\/api\//, `${name}: ${to}`);
  }
});

test('the reader wipes itself when asked, after the answer has left, and opens nothing more until it is clean', async () => {
  const mark = join(tempDir('wiped-'), 'wiped');
  const at = await startReader(`echo wiped >> ${mark}`);
  const zip = new Uint8Array(makeZip([{ name: 'a.txt', bytes: words }]));
  const plain = await fetch(`${at}/unzip`, { method: 'POST', body: zip });
  assert.deepEqual([plain.status, existsSync(mark)], [200, false], 'not asked, so nothing is wiped');
  const asked = await fetch(`${at}/unzip?wipe=1`, { method: 'POST', body: zip });
  assert.equal(((await asked.json()) as { files: unknown[] }).files.length, 1);
  for (let i = 0; i < 100 && !existsSync(mark); i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(readFileSync(mark, 'utf8'), 'wiped\n');
  assert.equal((await fetch(`${at}/unzip`, { method: 'POST', body: zip })).status, 429, 'it stays shut until the machine is clean again');
  // A file that is refused is wiped away just the same.
  const second = await startReader(`echo wiped >> ${mark}`);
  assert.equal((await fetch(`${second}/unzip?wipe=1`, { method: 'POST', body: new Uint8Array(Buffer.from('no zip')) })).status, 413);
  for (let i = 0; i < 100 && readFileSync(mark, 'utf8') === 'wiped\n'; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(readFileSync(mark, 'utf8'), 'wiped\nwiped\n');
});

test('a letter waits there for its own paper alone, and the machine wipes itself when none comes', async () => {
  const mark = join(tempDir('stay-'), 'wiped');
  const open = (at: string, more: string) => fetch(`${at}/open?name=a.txt&pages=1${more}`, { method: 'POST', body: new Uint8Array(words) });
  const gone = async (times: number) => {
    for (let i = 0; i < 400 && (!existsSync(mark) || readFileSync(mark, 'utf8').length < 6 * times); i++) await new Promise((ok) => setTimeout(ok, 20));
    return readFileSync(mark, 'utf8');
  };
  const at = await startReader(`echo wiped >> ${mark}`);
  const first = await open(at, '&stay=hers');
  assert.equal(first.status, 200);
  assert.equal('closed' in ((await first.json()) as object), true, 'it tried for a way out, as for every file of a visitor');
  for (const other of ['', '&wipe=1', '&stay=theirs', '&stay=theirs&wipe=1', '&stay=']) assert.equal((await open(at, other)).status, 429, `nobody else comes in: ${other}`);
  assert.equal((await fetch(`${at}/unzip`, { method: 'POST', body: new Uint8Array(makeZip([{ name: 'a.txt', bytes: words }])) })).status, 429);
  assert.equal(existsSync(mark), false);
  assert.equal((await open(at, '&stay=hers&wipe=1')).status, 200);
  assert.equal(await gone(1), 'wiped\n', 'one wipe for the two of them');
  assert.equal((await open(at, '&stay=hers')).status, 429, 'and it is shut to her too until it is clean');

  const left = await startReader(`echo wiped >> ${mark}`);
  assert.equal((await open(left, '&stay=hers')).status, 200);
  const from = Date.now();
  assert.equal(await gone(2), 'wiped\nwiped\n');
  assert.ok(Date.now() - from < (config.reader_stay_seconds + 2) * 1000);
  assert.equal((await open(left, '&stay=hers&wipe=1')).status, 429);
});

test('two visitors at once: each letter shares the machine with a paper of its own visit, or with nothing', async () => {
  const dir = tempDir('two-');
  const own = openDb(dir);
  const { keepFile } = await import('../src/home/intake.ts');
  const { TRICK_FOLDER } = await import('../src/home/tricks.ts');
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(43));
  for (const visit of [a, b, c]) own.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', 1, 9e12)").run(visit);
  const bring = (visit: string, name: string, role: 'demand' | 'paper', folder = 'brought in') => keepFile(own, dir, { archive_id: visit, visit_id: visit, folder, name, bytes: Buffer.from(name), role });
  bring(b, 'b paper.txt', 'paper');
  bring(a, 'a paper 1.txt', 'paper');
  bring(a, 'a paper 2.txt', 'paper');
  bring(a, 'a letter.txt', 'demand');
  bring(b, 'b letter.txt', 'demand');
  bring(c, 'c trick.txt', 'demand', TRICK_FOLDER);
  bring(c, 'c letter.txt', 'demand');
  bring('family', 'his own.txt', 'paper');
  const stays: string[][] = [[]];
  const words = new Set<string>();
  const watches: ReadFile = async (_, name, __, more) => {
    stays.at(-1)!.push(name);
    if (more?.stay) words.add(more.stay);
    if (more?.wipe) stays.push([]);
    return { how: 'unopened', why: 'damaged' };
  };
  await readWaiting(own, dir, watches);
  assert.deepEqual(stays, [
    ['a letter.txt', 'a paper 1.txt'], ['b letter.txt', 'b paper.txt'], ['c trick.txt'], ['c letter.txt', 'nothing.txt'], ['a paper 2.txt'], ['his own.txt'],
  ]);
  assert.equal(words.size, 3, 'each visit there has a word of its own');

  // The letter is open, and the paper that was to go with it breaks the machine: it is wiped, and the paper goes in alone.
  bring(a, 'a letter 2.txt', 'demand');
  bring(a, 'a breaks.txt', 'paper');
  bring(b, 'b more.txt', 'paper');
  stays.splice(0, stays.length, []);
  let broken = true;
  const breaks: ReadFile = async (bytes, name, pages, more) => {
    if (broken && name === 'a breaks.txt') {
      stays.at(-1)!.push(name);
      throw new Error('the line dropped');
    }
    return watches(bytes, name, pages, more);
  };
  await assert.rejects(readWaiting(own, dir, breaks));
  broken = false;
  await readWaiting(own, dir, breaks);
  assert.deepEqual(stays, [['a letter 2.txt', 'a breaks.txt', 'nothing.txt'], ['a breaks.txt'], ['b more.txt'], []]);

  // She takes everything away while her letter is being opened: nothing of hers is left there for the next one.
  bring(a, 'a letter 3.txt', 'demand');
  bring(b, 'b last.txt', 'paper');
  stays.splice(0, stays.length, []);
  await readWaiting(own, dir, async (bytes, name, pages, more) => {
    if (name === 'a letter 3.txt') own.prepare("DELETE FROM papers WHERE visit_id = ?").run(a);
    return watches(bytes, name, pages, more);
  });
  assert.deepEqual(stays, [['a letter 3.txt', 'nothing.txt'], ['b last.txt'], []]);
});

test("a visitor's file that breaks the reader half way is wiped away before anything else is opened there", async () => {
  const dir = tempDir('broke-');
  const own = openDb(dir);
  const { keepFile } = await import('../src/home/intake.ts');
  const visit = 'b'.repeat(43);
  own.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', 1, 9e12)").run(visit);
  keepFile(own, dir, { archive_id: visit, visit_id: visit, folder: 'brought in', name: 'breaks it.pdf', bytes: Buffer.from('a file that breaks the reader'), role: 'paper' });
  keepFile(own, dir, { archive_id: 'family', visit_id: 'family', folder: 'Letters', name: 'his own.txt', bytes: Buffer.from('one of his own'), role: 'paper' });
  const calls: [string, boolean][] = [];
  let broken = true;
  const breaks: ReadFile = async (bytes, name, pages, more) => {
    calls.push([name, !!more?.wipe]);
    if (broken && name === 'breaks it.pdf') throw new Error('the line dropped');
    return { how: 'unopened', why: 'damaged' };
  };
  await assert.rejects(readWaiting(own, dir, breaks));
  broken = false;
  await readWaiting(own, dir, breaks);
  assert.deepEqual(calls, [['breaks it.pdf', true], ['nothing.txt', true], ['breaks it.pdf', true], ['his own.txt', false]]);
});
