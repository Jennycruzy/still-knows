import { config } from '../config.ts';

// The only file that asks the reader to open something. What comes back is words and pictures, never the file.

type Line = { start: number; end: number; box: number[] | null };
export type ReadPage = { page: number; text: string; lines: Line[]; png: string | null };
export type ReadChunk = { page: number; char_start: number; char_end: number; box: number[] | null; text: string };
export type Read =
  | { how: 'text' | 'converted' | 'ocr' | 'salvaged'; pages: ReadPage[]; chunks: ReadChunk[]; more_pages: number }
  | { how: 'sound'; seconds: number; sound: string }
  | { how: 'locked' }
  | { how: 'unopened'; why: string };
export type ReadFile = (bytes: Buffer, name: string, pages: number) => Promise<Read>;

export class ReaderAway extends Error {}

export type BlackOut = (png: Buffer, boxes: number[][]) => Promise<Buffer>;

const wait = (seconds: number) => new Promise((ok) => setTimeout(ok, seconds * 1000));

export function readerAt(base: string, busyWait = config.reader_busy_wait_seconds): ReadFile {
  return async (bytes, name, pages) => {
    const url = `${base.replace(/\/$/, '')}/open?${new URLSearchParams({ name, pages: String(pages) })}`;
    let away = 0;
    for (let busy = 0; busy < config.reader_busy_tries; ) {
      let res: Response;
      try {
        res = await fetch(url, { method: 'POST', body: new Uint8Array(bytes), signal: AbortSignal.timeout((config.reader_seconds_per_file + 30) * 1000) });
        if (res.ok) return (await res.json()) as Read;
      } catch {
        // The first call may only wake it.
        if (away++ >= config.retries_on_failure) throw new ReaderAway();
        continue;
      }
      if (res.status === 429) {
        busy++;
        await wait(busyWait);
      } else if ([400, 413, 504].includes(res.status)) return { how: 'unopened', why: res.status === 504 ? 'took too long' : 'damaged' };
      else if (away++ >= config.retries_on_failure) throw new ReaderAway();
    }
    throw new ReaderAway();
  };
}

export function blackOutAt(base: string): BlackOut {
  return async (png, boxes) => {
    const res = await fetch(`${base.replace(/\/$/, '')}/redact`, {
      method: 'POST', body: JSON.stringify({ png: png.toString('base64'), boxes }), signal: AbortSignal.timeout(config.black_out_seconds * 1000),
    }).catch(() => null);
    if (!res?.ok) throw new ReaderAway();
    return Buffer.from(((await res.json()) as { png: string }).png, 'base64');
  };
}
