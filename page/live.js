// Talks to the server. A slow or lost answer means it is waking up, so we wait and ask again.

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const asleep = document.getElementById('asleep');

export class Refused extends Error {
  constructor(code, said, why) {
    super(said);
    this.code = code;
    this.why = why;
  }
}

// When a question woke the machine, the answer says how long it had slept. The browser knows how long the answer took.
let woken = null;
const watch = new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    const nap = e.serverTiming?.find((t) => t.name === 'asleep');
    if (nap) woken = { slept: Math.round(nap.duration / 1000), ms: e.responseStart - e.requestStart };
  }
});
for (const type of ['navigation', 'resource']) watch.observe({ type, buffered: true });
// It belongs to the first letter that is looked into after it, and to no other.
export function wokenFor(id) {
  if (woken) woken.id ??= id;
  return woken?.id === id ? woken : null;
}

let waiting = 0;
async function whileSlow(words, work) {
  let shown = false;
  const timer = setTimeout(() => {
    shown = true;
    waiting++;
    asleep.textContent = words;
    asleep.hidden = false;
  }, 900);
  try {
    return await work();
  } finally {
    clearTimeout(timer);
    if (shown && --waiting === 0) asleep.hidden = true;
  }
}

async function once(method, path, body, more) {
  const raw = body instanceof Blob;
  const res = await fetch(path, { method, body: raw ? body : body && JSON.stringify(body), headers: { ...(body && !raw && { 'content-type': 'application/json' }), ...more?.headers }, signal: more?.signal });
  if (res.ok) return res;
  const { error, why } = await res.json().catch(() => ({ error: 'waking' }));
  throw new Refused(res.status, error, why);
}

// These are known by what is in them, so the same one twice is still one.
const repeats = (path) => /^\/api\/(letters|zips|papers\/\w+)$/.test(path);
const isAsleep = (e) => (e instanceof Refused ? e.message === 'waking' : e instanceof TypeError);

// Asking is safe to repeat. A change is only repeated when the server never took it.
export async function ask(method, path, words, body, more) {
  return whileSlow(words, async () => {
    for (let turn = 0, visited = false; ; turn++) {
      try {
        return await once(method, path, body, more);
      } catch (e) {
        if (more?.signal?.aborted) throw e;
        if (e.code === 404 && method !== 'GET' && repeats(path) && !visited) {
          visited = true;
          await fetch('/');
        } else if (isAsleep(e) && (method === 'GET' || repeats(path))) await wait(Math.min(1000 + turn * 500, 4000));
        else throw e;
      }
    }
  });
}

// Follows a letter while it is worked on. If the line drops it joins again where it left off.
export async function follow(path, words, signal, onStep) {
  let last = 0;
  for (;;) {
    let ended = false;
    try {
      const res = await ask('GET', path, words, undefined, { signal, headers: last ? { 'last-event-id': String(last) } : {} });
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let text = ''; ; ) {
        const { value, done } = await reader.read();
        if (done) break;
        text += value;
        for (let at; (at = text.indexOf('\n\n')) >= 0; text = text.slice(at + 2)) {
          const line = (name) => text.slice(0, at).split('\n').find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
          if (!line('data')) continue;
          last = Number(line('id'));
          onStep(line('event'), JSON.parse(line('data')));
        }
      }
      ended = true;
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof Refused) throw e;
    }
    if (ended) return;
    await wait(500);
  }
}

// Where a picture or a sound is.
export const at = (path) => path;
