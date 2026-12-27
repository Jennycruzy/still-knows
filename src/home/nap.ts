import { config } from '../config.ts';

// The machine sleeps when nobody needs it, and nothing here runs while it does. A gap in the ticking is a nap.

export function startNap(clock: () => number = Date.now, ms = config.tick_seconds * 1000) {
  let last = clock();
  let nap = { ended: -Infinity, seconds: 0 };
  const tick = () => {
    const now = clock();
    if (now - last > config.nap_seconds * 1000) nap = { ended: now, seconds: Math.round((now - last) / 1000) };
    last = now;
  };
  const timer = setInterval(tick, ms).unref();
  return {
    // How long it had slept, if it has only just woken. Told once.
    justWoke(): number | null {
      tick();
      const { ended, seconds } = nap;
      nap = { ended: -Infinity, seconds: 0 };
      return clock() - ended <= config.nap_seconds * 1000 ? seconds : null;
    },
    stop: () => clearInterval(timer),
  };
}

export const asleepFor = (seconds: number) => (seconds < 120 ? `${seconds} seconds` : seconds < 7200 ? `${Math.round(seconds / 60)} minutes` : `${Math.round(seconds / 3600)} hours`);
