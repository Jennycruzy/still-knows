import { config } from '../config.ts';
import { through } from '../gate.ts';

// The only file that asks the reader to open something. What comes back is words and pictures, never the file.

type Line = { start: number; end: number; box: number[] | null };
export type ReadPage = { page: number; text: string; lines: Line[]; png: string | null };
export type ReadChunk = { page: number; char_start: number; char_end: number; box: number[] | null; text: string };
export type Read =
  | { how: 'text' | 'converted' | 'ocr' | 'salvaged'; pages: ReadPage[]; chunks: ReadChunk[]; more_pages: number }
  | { how: 'sound'; seconds: number; sound: string }
  | { how: 'locked' }
  | { how: 'unopened'; why: string };
// A stranger's file has a shorter limit on sound, and the reader can be told to wipe itself once it has answered.
export type ReadFile = (bytes: Buffer, name: string, pages: number, more?: { sound_seconds?: number; wipe?: boolean }) => Promise<Read>;

export type Unzip = (zip: Buffer) => Promise<{ files: { name: string; bytes: Buffer }[] } | { refused: string }>;

export class ReaderAway extends Error {}

export type BlackOut = (png: Buffer, boxes: number[][], wipe?: boolean) => Promise<Buffer>;

const wait = (seconds: number) => new Promise((ok) => setTimeout(ok, seconds * 1000));

export function readerAt(base: string, busyWait = config.reader_busy_wait_seconds): ReadFile {
  return async (bytes, name, pages, { sound_seconds, wipe } = {}) => {
    const asked = new URLSearchParams({ name, pages: String(pages), ...(sound_seconds ? { sound_seconds: String(sound_seconds) } : {}), ...(wipe ? { wipe: '1' } : {}) });
    const { status, body } = await handOver(`${base.replace(/\/$/, '')}/open?${asked}`, bytes, busyWait);
    return status === 200 ? (body as Read) : { how: 'unopened', why: status === 504 ? 'took too long' : 'damaged' };
  };
}

// A zip is taken apart there too, and what was in it is wiped away with it.
export function unzipAt(base: string, busyWait = config.reader_busy_wait_seconds): Unzip {
  return async (zip) => {
    const { status, body } = await handOver(`${base.replace(/\/$/, '')}/unzip?wipe=1`, zip, busyWait);
    if (status !== 200) return { refused: status === 413 ? String((body as { error?: unknown }).error) : 'damaged' };
    return { files: (body as { files: { name: string; bytes: string }[] }).files.map((f) => ({ name: f.name, bytes: Buffer.from(f.bytes, 'base64') })) };
  };
}

// While it is busy or wiping itself we wait. The first call may only wake it.
async function handOver(url: string, bytes: Buffer, busyWait: number): Promise<{ status: number; body: unknown }> {
  let away = 0;
  for (let busy = 0; busy < config.reader_busy_tries; ) {
    let status = 0;
    try {
      const res = await through(url, { method: 'POST', body: new Uint8Array(bytes), signal: AbortSignal.timeout((config.reader_seconds_per_file + 30) * 1000) });
      status = res.status;
      if (status === 200) return { status, body: await res.json() };
      if ([400, 413, 504].includes(status)) return { status, body: await res.json().catch(() => ({})) };
    } catch {}
    if (status === 429) {
      busy++;
      await wait(busyWait);
    } else if (away++ >= config.retries_on_failure) throw new ReaderAway();
  }
  throw new ReaderAway();
}

export function blackOutAt(base: string): BlackOut {
  return async (png, boxes, wipe = false) => {
    const res = await through(`${base.replace(/\/$/, '')}/redact${wipe ? '?wipe=1' : ''}`, {
      method: 'POST', body: JSON.stringify({ png: png.toString('base64'), boxes }), signal: AbortSignal.timeout(config.black_out_seconds * 1000),
    }).catch(() => null);
    if (!res?.ok) throw new ReaderAway();
    return Buffer.from(((await res.json()) as { png: string }).png, 'base64');
  };
}
