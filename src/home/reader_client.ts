import { config } from '../config.ts';
import { through } from '../gate.ts';

// The only file that asks the reader to open something. What comes back is words and pictures, never the file.

// How long it took to wake up, if it was asleep, and then to open the file. `closed` is there only when it tried to reach
// the internet while the file was open, and says whether it was turned down. `tries` is each address it tried, when, and the
// very words that came back.
export type Try = { at: string; when: number; said: string };
export type Took = { woke: number | null; opened: number; closed?: boolean; tries?: Try[] };
type Line = { start: number; end: number; box: number[] | null };
export type ReadPage = { page: number; text: string; lines: Line[]; png: string | null };
export type ReadChunk = { page: number; char_start: number; char_end: number; box: number[] | null; text: string };
export type Read =
  | { how: 'text' | 'converted' | 'ocr' | 'salvaged'; pages: ReadPage[]; chunks: ReadChunk[]; more_pages: number }
  | { how: 'sound'; seconds: number; sound: string }
  | { how: 'locked' }
  | { how: 'unopened'; why: string };
// A stranger's file has a shorter limit on sound, and the reader can be told to wipe itself once it has answered. With `stay`
// it keeps still for one more file that comes with the same word, and opens nothing else before it is wiped. With `within`
// it is asked once, for that many seconds and no longer, waking up included.
export type ReadFile = (bytes: Buffer, name: string, pages: number, more?: { sound_seconds?: number; wipe?: boolean; stay?: string; within?: number }) => Promise<Read & { took?: Took }>;
// After a stranger's file it can also be watched until it is back, clean, and we are told how long that took.
export type Reader = ReadFile & { clean?: () => Promise<number | null> };

export type Unzip = (zip: Buffer) => Promise<{ files: { name: string; bytes: Buffer }[] } | { refused: string }>;

export class ReaderAway extends Error {}

export type BlackOut = (png: Buffer, boxes: number[][], wipe?: boolean) => Promise<Buffer>;

// What anybody may read of it: only the outside addresses we know it tries, and no address of a machine of ours.
const OUTSIDE = ['https://example.com/', 'http://example.com/ at 1.1.1.1'];
export function triesIn(tried: unknown): Try[] {
  if (!Array.isArray(tried)) return [];
  return tried.filter((t) => OUTSIDE.includes(t?.at) && Number.isSafeInteger(t.when) && typeof t.said === 'string' && t.said).slice(0, OUTSIDE.length).map(({ at, when, said }) => ({
    at, when, said: said.replace(/[^\x20-\x7e]/g, ' ').replace(/\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?|(?:[0-9a-f]{0,4}:){2,}[0-9a-f]{0,4}/gi, (a: string) => (a === '1.1.1.1' ? a : '…')).slice(0, 200).trim(),
  }));
}

const wait = (seconds: number) => new Promise((ok) => setTimeout(ok, seconds * 1000));

export function readerAt(base: string, busyWait = config.reader_busy_wait_seconds): Reader {
  const at = base.replace(/\/$/, '');
  const read: Reader = async (bytes, name, pages, { sound_seconds, wipe, stay, within } = {}) => {
    const until = within && AbortSignal.timeout(within * 1000);
    const woke = wipe || stay ? await waking(at, until || undefined) : null;
    const asked = new URLSearchParams({ name, pages: String(pages), ...(sound_seconds ? { sound_seconds: String(sound_seconds) } : {}), ...(wipe ? { wipe: '1' } : {}), ...(stay ? { stay } : {}) });
    const { status, body, ms } = await (until ? askedOnce(`${at}/open?${asked}`, bytes, until) : handOver(`${at}/open?${asked}`, bytes, busyWait));
    const { closed, tries: tried, ...said } = body as Read & { closed?: unknown; tries?: unknown };
    const tries = closed === true ? triesIn(tried) : [];
    return { ...(status === 200 ? (said as Read) : { how: 'unopened', why: status === 504 ? 'took too long' : 'damaged' } as const), took: { woke, opened: ms, ...(typeof closed === 'boolean' && { closed }), ...(tries.length && { tries }) } };
  };
  read.clean = () => backClean(at);
  return read;
}

// Someone is about to bring a letter, so it is woken now and not when the letter is there. Asked often, it knocks once.
export function wakerOf(base: string): () => void {
  let last = 0;
  return () => {
    if (Date.now() - last < config.reader_wake_seconds * 1000) return;
    last = Date.now();
    void waking(base.replace(/\/$/, ''));
  };
}

// The first question after a sleep is answered only once it is up. One that is awake answers at once.
async function waking(at: string, until = AbortSignal.timeout(config.reader_wake_seconds * 1000)): Promise<number | null> {
  const from = Date.now();
  const res = await through(`${at}/ready`, { signal: until }).catch(() => null);
  const ms = Date.now() - from;
  return res?.ok && ms >= config.reader_was_asleep_ms ? ms : null;
}

// Once it has been told to wipe itself it says it is busy until it is gone. The first other answer comes from a clean one.
async function backClean(at: string): Promise<number | null> {
  const from = Date.now();
  const ms = () => Date.now() - from;
  while (ms() < config.reader_wake_seconds * 1000) {
    const res = await through(`${at}/open?pages=0`, { method: 'POST', body: '', signal: AbortSignal.timeout(config.reader_wake_seconds * 1000) }).catch(() => null);
    if (res?.status === 400) return ms() < config.reader_wake_seconds * 1000 ? ms() : null;
    await wait(0.1);
  }
  return null;
}

// A zip is taken apart there too, and what was in it is wiped away with it.
export function unzipAt(base: string, busyWait = config.reader_busy_wait_seconds): Unzip {
  return async (zip) => {
    const { status, body } = await handOver(`${base.replace(/\/$/, '')}/unzip?wipe=1`, zip, busyWait);
    if (status !== 200) return { refused: status === 413 ? String((body as { error?: unknown }).error) : 'damaged' };
    return { files: (body as { files: { name: string; bytes: string }[] }).files.map((f) => ({ name: f.name, bytes: Buffer.from(f.bytes, 'base64') })) };
  };
}

async function askedOnce(url: string, bytes: Buffer, signal: AbortSignal): Promise<{ status: number; body: unknown; ms: number }> {
  const from = Date.now();
  const res = await through(url, { method: 'POST', body: new Uint8Array(bytes), signal }).catch(() => null);
  const body = res?.status === 200 && (await res.json().catch(() => null));
  if (!body) throw new ReaderAway();
  return { status: 200, body, ms: Date.now() - from };
}

// While it is busy or wiping itself we wait. The first call may only wake it.
async function handOver(url: string, bytes: Buffer, busyWait: number): Promise<{ status: number; body: unknown; ms: number }> {
  let away = 0;
  for (let busy = 0; busy < config.reader_busy_tries; ) {
    let status = 0;
    const from = Date.now();
    try {
      const res = await through(url, { method: 'POST', body: new Uint8Array(bytes), signal: AbortSignal.timeout((config.reader_seconds_per_file + 30) * 1000) });
      status = res.status;
      if (status === 200) return { status, body: await res.json(), ms: Date.now() - from };
      if ([400, 413, 504].includes(status)) return { status, body: await res.json().catch(() => ({})), ms: Date.now() - from };
    } catch {}
    if (status === 429) {
      busy++;
      await wait(busyWait);
    } else if (away++ >= config.retries_on_failure) throw new ReaderAway();
  }
  throw new ReaderAway();
}

// `clean` is waited for first. If it is busy with another file she waits a moment, and still gets her page.
export function blackOutAt(base: string, clean: () => Promise<void> | null = () => null, busyWait = config.reader_busy_wait_seconds): BlackOut {
  return async (png, boxes, wipe = false) => {
    const until = AbortSignal.timeout(config.black_out_seconds * 1000);
    await clean();
    const cover = () => through(`${base.replace(/\/$/, '')}/redact${wipe ? '?wipe=1' : ''}`, {
      method: 'POST', body: JSON.stringify({ png: png.toString('base64'), boxes }), signal: until,
    }).catch(() => null);
    let res = await cover();
    while (res?.status === 429 && !until.aborted) {
      await wait(busyWait);
      await clean();
      res = await cover();
    }
    if (!res?.ok) throw new ReaderAway();
    return Buffer.from(((await res.json()) as { png: string }).png, 'base64');
  };
}
