import { spawn } from 'node:child_process';
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http';
import { config } from '../config.ts';
import { openFile, OutOfTime, redact } from './convert.ts';
import { unzip, ZipRefused } from './zip.ts';

// Opens one stranger's file at a time, in a place with no way out and no keys.

class TooBig extends Error {}
class BadInput extends Error {}

async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) throw new TooBig();
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function answer(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}

function cap(url: URL, name: string, most: number): number {
  const n = Number(url.searchParams.get(name) ?? most);
  if (!Number.isInteger(n) || n < 1) throw new BadInput();
  return Math.min(n, most);
}

// While a stranger's file is open here we try to get out ourselves, by name and by number. Only a plain refusal counts:
// no name is found, the connection is turned down, or the gate answers in the other side's place. Silence proves nothing.
const TURNED_DOWN = ['EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'];
type Heard = { refused: boolean; said: string };
const byName = (url: string): Promise<Heard> => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(config.reader_way_out_ms) })
  .then((res) => ({ refused: res.headers.has('x-sprite-egress-error'), said: `${res.status} ${res.statusText}` }), (e: { cause?: { code?: string; message?: string } }) => ({ refused: TURNED_DOWN.includes(e.cause?.code ?? ''), said: e.cause?.message ?? '' }));
// The same page, asked for at an address that needs no name looked up. The gate says why it turns it down.
const byNumber = (host: string, name: string) => new Promise<Heard>((ok) => {
  const failed = (e: NodeJS.ErrnoException) => ok({ refused: TURNED_DOWN.includes(e.code ?? ''), said: e.message });
  get({ host, headers: { host: name }, signal: AbortSignal.timeout(config.reader_way_out_ms) }, async (res) => {
    let body = '';
    try {
      for await (const part of res) if (body.length < 4000) body += part;
    } catch {}
    const why = res.headers['x-sprite-egress-error'];
    const more = /"detail":"([^"]*)"/.exec(body)?.[1];
    ok({ refused: why !== undefined, said: `${res.statusCode} ${res.statusMessage}${why ? `, ${why}` : ''}${why && more ? `: ${more}` : ''}` });
  }).on('error', failed);
});
const TRIES: [string, () => Promise<Heard>][] = [['https://example.com/', () => byName('https://example.com/')], ['http://example.com/ at 1.1.1.1', () => byNumber('1.1.1.1', 'example.com')]];
async function noWayOut() {
  const heard = await Promise.all(TRIES.map(async ([at, go]) => ({ at, when: Date.now(), ...(await go()) })));
  return { closed: heard.every((h) => h.refused), tries: heard.map(({ refused: _, ...h }) => h) };
}

const MB = 1024 * 1024;
let busy = false;

// One visitor's letter and the old paper that goes with it may be opened in the same stay. Whoever is staying gave a word of
// their own with the first file. Until the machine is wiped nothing without that word is opened, and if they leave it
// waiting it wipes itself.
let staying: { word: string; left?: NodeJS.Timeout } | null = null;
const wipeNow = () => {
  busy = true;
  clearTimeout(staying?.left);
  spawn('/bin/sh', ['-c', process.env.WIPE_COMMAND!], { stdio: 'ignore' });
};

const jobs: Record<string, (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>> = {
  async '/open'(req, res, url) {
    const bytes = await body(req, config.file_mb.family * MB);
    const caps = {
      pages: cap(url, 'pages', config.ocr_pages_per_file.family),
      seconds: cap(url, 'seconds', config.reader_seconds_per_file),
      soundSeconds: cap(url, 'sound_seconds', config.sound_minutes.family * 60),
    };
    const tried = url.searchParams.get('wipe') === '1' || url.searchParams.has('stay') ? noWayOut() : null;
    const words = await openFile(bytes, url.searchParams.get('name') ?? '', caps);
    answer(res, 200, tried ? { ...words, ...(await tried) } : words);
  },
  async '/redact'(req, res) {
    const { png, boxes } = JSON.parse((await body(req, 40 * MB)).toString('utf8'));
    const ok = Array.isArray(boxes) && boxes.length <= 200 && boxes.every((b) => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number' && n >= 0 && n <= 1));
    if (typeof png !== 'string' || !ok) throw new BadInput();
    answer(res, 200, { png: (await redact(Buffer.from(png, 'base64'), boxes)).toString('base64') });
  },
  async '/unzip'(req, res) {
    const files = unzip(await body(req, config.zip_unpacked_mb * MB), { files: config.zip_files, bytes: config.zip_unpacked_mb * MB });
    answer(res, 200, { files: files.map((f) => ({ name: f.name, bytes: f.bytes.toString('base64') })) });
  },
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://reader');
  if (req.method === 'GET' && url.pathname === '/ready') return answer(res, 200, 'ready');
  const job = req.method === 'POST' && Object.hasOwn(jobs, url.pathname) ? jobs[url.pathname] : undefined;
  if (!job) return answer(res, 404, { error: 'not here' });
  const word = url.searchParams.get('stay');
  if (busy || (staying && staying.word !== word)) return answer(res, 429, { error: 'busy' });
  busy = true;
  clearTimeout(staying?.left);
  // Asked to wipe: this whole machine goes back to clean once the answer has left.
  const wipe = url.searchParams.get('wipe') === '1' && process.env.WIPE_COMMAND;
  if (wipe) res.on('close', wipeNow);
  else if (word && process.env.WIPE_COMMAND) staying = { word };
  try {
    await job(req, res, url);
  } catch (e) {
    if (e instanceof TooBig) answer(res, 413, { error: 'too big' });
    else if (e instanceof ZipRefused) answer(res, 413, { error: e.message });
    else if (e instanceof OutOfTime) answer(res, 504, { error: 'took too long' });
    else if (e instanceof BadInput || e instanceof SyntaxError) answer(res, 400, { error: 'bad input' });
    else {
      console.error((e as Error).name);
      answer(res, 400, { error: 'could not open' });
    }
  } finally {
    if (!wipe) busy = false;
    if (!wipe && staying) staying.left = setTimeout(wipeNow, config.reader_stay_seconds * 1000);
  }
});

server.requestTimeout = 120_000;
server.listen(Number(process.env.PORT ?? 8081), () => console.log('reader ready'));
