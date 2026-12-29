// This takes the place of page/live.js in the backup copy. There is no server behind it: every answer was kept from a run
// that really happened, and is given back here at the pace it came.

const kept = await (await fetch(new URL('../runs/runs.json', import.meta.url))).json();

export class Refused extends Error {
  constructor(code, error, why) {
    super(error);
    this.code = code;
    this.why = why;
  }
}
export const wokenFor = () => null;

const fileOf = (path) => new URL(`../runs/${path.split('?')[0].replace('/api/', '').replaceAll('/', '-')}`, import.meta.url).pathname;
export const at = (path) => `${fileOf(path)}${path.endsWith('/sound') ? '.wav' : '.png'}`;

const shown = new Set(); // letters whose search has been played since the page was opened
let stop = () => {};
const json = (what) => new Response(JSON.stringify(what));

export async function ask(method, path, words, body) {
  const [, id, more] = /^\/api\/cases\/(\d+)(?:\/(.+))?$/.exec(path) ?? [];
  if (path === '/api/letters' && kept.letters[body?.sample]) return json({ case_id: kept.letters[body.sample] });
  if (path === '/api/speech') return fetch(`${fileOf(Object.entries(body).flat().join('-'))}.mp3`);
  if (more === 'stop') return stop(), json({});
  const run = kept.runs[id];
  if (method !== 'GET' || (id && !run)) throw new Refused(404, 'not here');
  if (run && !more) return json(shown.has(id) ? run.card : run.before);
  const page = kept.pages[path.replace(/\?soon=1$/, '')] ?? run?.more[more];
  if (!page) throw new Refused(404, 'not here');
  return json(page);
}

export async function follow(path, words, signal, onStep) {
  const id = path.split('/')[3];
  let stopped = false;
  for (const { after, event, data } of kept.runs[id].steps) {
    await new Promise((ok) => {
      const timer = setTimeout(ok, after);
      const now = () => { clearTimeout(timer); ok(); };
      stop = () => { stopped = true; now(); };
      signal.addEventListener('abort', now, { once: true });
    });
    if (signal.aborted) return;
    if (stopped) return onStep('stopped', {});
    onStep(event, data);
  }
  shown.add(id);
}
