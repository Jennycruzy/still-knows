import { config } from './config.ts';

// Every call to a service leaves this machine by the same door, and only so many fit through it at once. One too many
// is turned away at the door, before the service was asked anything. So we stand in line, and if we are turned away
// all the same we wait a little, then a little longer, and ask again. How long in all is up to whoever asks.

export function line(most: () => number) {
  const waiting: (() => void)[] = [];
  let inside = 0;
  const next = () => {
    while (inside < most() && waiting.length) {
      inside++;
      waiting.shift()!();
    }
  };
  return async <T>(go: () => Promise<T>, signal?: AbortSignal | null): Promise<T> => {
    signal?.throwIfAborted();
    await new Promise<void>((ok, no) => {
      const mine = () => {
        signal?.removeEventListener('abort', leave);
        ok();
      };
      const leave = () => {
        waiting.splice(waiting.indexOf(mine), 1);
        no(signal!.reason);
      };
      signal?.addEventListener('abort', leave, { once: true });
      waiting.push(mine);
      next();
    });
    try {
      return await go();
    } finally {
      inside--;
      next();
    }
  };
}

const door = line(() => config.gateway_at_once);

const pause = (ms: number, signal?: AbortSignal | null) => new Promise<void>((ok, no) => {
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  const stop = () => { clearTimeout(timer); no(signal!.reason); };
  signal?.addEventListener('abort', stop, { once: true });
});

// "again" names the answers that mean "too busy, nothing was done". Being turned away at the door always means that.
// "seconds" is for one call on its own, and its clock starts when the call has its place, however long that took.
export async function through(url: string, init: RequestInit, again: number[] = [], seconds?: number): Promise<Response> {
  const { signal } = init;
  for (let turn = 0; ; turn++) {
    // The place in the door is ours until the whole answer is in, so it is read to the end before the next one goes.
    const { res, text } = await door(async () => {
      const mine = seconds === undefined ? null : AbortSignal.timeout(seconds * 1000);
      const res = await fetch(url, mine ? { ...init, signal: signal ? AbortSignal.any([signal, mine]) : mine } : init);
      const body = await res.arrayBuffer();
      const whole = new Response(body.byteLength ? body : null, { status: res.status, headers: res.headers });
      return { res: whole, text: res.status === 502 ? new TextDecoder().decode(body) : '' };
    }, signal);
    if (turn >= config.gateway_tries || !(again.includes(res.status) || text.includes('stream limit'))) return res;
    await pause(config.gateway_wait_ms * 2 ** turn * (0.75 + Math.random() / 2), signal);
  }
}
