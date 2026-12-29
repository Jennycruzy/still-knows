import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '../src/home/inwords.ts';

// Makes the backup copy of the page: files only, with no server and no model behind them. It walks a home that has been
// started without a model, so what it keeps is what that home plays back from its own recordings, and it stops at anything else.
//   node copy/build.ts --from http://localhost:8080 --live https://the.live.page --out ../still-knows-copy

type Step = { after: number; event: string; data: Record<string, any> };
type Card = Record<string, any>;
type Run = { before: Card; card: Card; steps: Step[]; more: Record<string, unknown> };

const root = join(import.meta.dirname, '..');
export const LETTERS = ['pinefield', 'evergreen', 'trick'];
const PRIVATE = [/@(?![a-z0-9.-]+\.example\b)[a-z0-9-]+\.[a-z]/i, /\bsk-[a-z0-9-]{16,}/i, /\bBearer /, /"token":"/, /\/home\/|\/root\//];

// What belongs to one visit, or can only be done on the live page, does not go along.
function plain(card: Card): Card {
  const { token, inbox_at, keepsake, keepsake_in, ...rest } = card;
  return { ...rest, mine: false, plays: [], later: false, next: null, might_belong: null, look_again: false, bring_more: false };
}

const fileOf = (path: string) => path.split('?')[0].replace('/api/', '').replaceAll('/', '-');

export async function build({ from, live, out, say = () => {} }: { from: string; live: string; out: string; say?: (words: string) => void }) {
  if (existsSync(join(out, 'index.html')) && !existsSync(join(out, 'runs', 'runs.json'))) throw new Error(`${out} holds something else`);
  const first = await fetch(new URL('/', from));
  const cookie = first.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const ask = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(path, from), { method, body: body ? JSON.stringify(body) : undefined, headers: { cookie, origin: new URL(from).origin, ...(body ? { 'content-type': 'application/json' } : {}) } });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res;
  };
  const get = async (path: string) => (await ask('GET', path)).json();
  // A part that is still in English is not read out in another language, here as on the live page.
  const aloudIn = async (body: Record<string, number>, name: string, lang: string) => {
    const res = await fetch(new URL('/api/speech', from), { method: 'POST', body: JSON.stringify({ ...body, in: lang }), headers: { cookie, origin: new URL(from).origin, 'content-type': 'application/json' } });
    if (res.ok) return keep(`${name}-in-${lang}.mp3`, res);
    if (res.status !== 409) throw new Error(`reading ${name} out in ${lang}: ${res.status}`);
    say(`${name} is not read out in ${lang}`);
  };
  mkdirSync(join(out, 'runs'), { recursive: true });
  const keep = async (name: string, res: Response) => writeFileSync(join(out, 'runs', name), Buffer.from(await res.arrayBuffer()));

  const letters: Record<string, number> = {};
  const runs: Record<string, Run> = {};
  const pages: Record<string, unknown> = {};

  async function paper(id: number) {
    for (let n = 1, all = 1; n <= all; n++) {
      const path = `/api/papers/${id}/pages/${n}`;
      const page = (pages[path] ??= await get(path)) as { pages: number; picture: boolean };
      all = page.pages;
      if (page.picture) await keep(`${fileOf(path)}.png`, await ask('GET', `${path}?picture=1`));
    }
  }

  // Everything the page asks for around one letter: papers, sound, pictures and the other languages.
  async function around(case_id: number, card: Card, steps: Step[]) {
    const papers = [card.letter, card.proof, card.proof2, card.doubt_paper, ...card.heard, ...steps.filter((s) => s.event === 'paper_found').map((s) => s.data)];
    for (const id of new Set(papers.flatMap((p) => p?.paper_id ?? []))) await paper(id);
    for (const { paper_id } of card.heard) await keep(`papers-${paper_id}-sound.wav`, await ask('GET', `/api/papers/${paper_id}/sound`));
    await keep(`case_id-${case_id}.mp3`, await ask('POST', '/api/speech', { case_id }));
    for (const { reply_id } of card.inbox) await keep(`replies-${reply_id}-picture.png`, await ask('GET', `/api/replies/${reply_id}/picture`));
    if (card.reply) {
      await keep(`reply_id-${card.reply.id}.mp3`, await ask('POST', '/api/speech', { reply_id: card.reply.id }));
      if (card.reply.attached_pages.length) await keep(`replies-${card.reply.id}-picture.png`, await ask('GET', `/api/replies/${card.reply.id}/picture`));
    }
    for (const lang of LANGUAGES) {
      runs[case_id].more[`in/${lang}`] = await get(`/api/cases/${case_id}/in/${lang}`);
      await aloudIn({ case_id }, `case_id-${case_id}`, lang);
      if (card.reply) await aloudIn({ reply_id: card.reply.id }, `reply_id-${card.reply.id}`, lang);
    }
  }

  for (const sample of LETTERS) {
    const { case_id } = await (await ask('POST', '/api/letters', { sample })).json();
    const before = plain(await get(`/api/cases/${case_id}`));
    if (before.answer) throw new Error(`${sample} was looked into before the walk began`);
    const steps: Step[] = [];
    let last = performance.now();
    let text = '';
    for await (const part of (await ask('GET', `/api/cases/${case_id}/events`)).body!.pipeThrough(new TextDecoderStream())) {
      const now = performance.now();
      text += part;
      for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
        const said = Object.fromEntries(text.slice(0, end).split('\n').map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]));
        if (!said.data) continue;
        steps.push({ after: Math.round(now - last), event: said.event, data: JSON.parse(said.data) });
        last = now;
      }
    }
    let whole = await get(`/api/cases/${case_id}`);
    // His old file may still be open in the closed computer. The answer did not wait for that, but this does.
    while (whole.work?.again?.waiting || whole.work?.again?.wiping) {
      await new Promise((ok) => setTimeout(ok, 500));
      whole = await get(`/api/cases/${case_id}`);
    }
    if (!whole.recorded || !whole.answer || !steps.some((s) => s.event === 'recorded')) throw new Error(`${sample}: this was not played back from a recording`);
    const card = plain(whole);
    letters[sample] = case_id;
    runs[case_id] = { before, card, steps, more: {} };
    await around(case_id, card, steps);
    say(`${sample}: ${card.answer}, run of ${new Date(card.recorded).toISOString()}, ${steps.length} steps in ${(steps.reduce((ms, s) => ms + s.after, 0) / 1000).toFixed(1)} seconds`);
  }

  // The case in the pile that nobody answered, as it stands today. It has no search to play, only what was sent and what waits.
  const { lasting } = await get('/api/cases');
  const waits = lasting.find((c: Card) => c.state === 'chase_ready');
  if (waits) {
    const card = plain(await get(`/api/cases/${waits.id}`));
    Object.assign(card, { earlier: [], newer: null });
    card.reply.send_to = null;
    runs[waits.id] = { before: card, card, steps: [], more: {} };
    await around(waits.id, card, []);
    say(`nobody answered: case ${waits.id}`);
  }
  pages['/api/cases'] = { cases: [], lasting: waits ? [{ id: waits.id, state: waits.state }] : [] };
  pages['/api/papers'] = { ...(await get('/api/papers')), mine: 0, ready: 0, letters: 0, removable: false };

  const all = JSON.stringify({ letters, runs, pages });
  const leak = PRIVATE.map((mark) => mark.exec(all)).find(Boolean);
  if (leak) throw new Error(`something private would go along: ${all.slice(Math.max(0, leak.index - 40), leak.index + 40)}`);
  writeFileSync(join(out, 'runs', 'runs.json'), all);

  cpSync(join(root, 'page'), join(out, 'page'), { recursive: true, filter: (f) => !f.endsWith('index.html') });
  cpSync(join(root, 'copy', 'live.js'), join(out, 'page', 'live.js'));
  writeFileSync(join(out, 'page', 'look.css'), readFileSync(join(root, 'page', 'look.css'), 'utf8').replaceAll('url(/page/', 'url('));
  const days = [...new Set(Object.values(runs).filter((r) => r.card.recorded).map((r) => new Date(r.card.recorded).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })))];
  const index = readFileSync(join(root, 'page', 'index.html'), 'utf8')
    .replace('<html ', `<html data-recorded="${LETTERS.join(' ')}" `)
    .replace('<title>', `<meta http-equiv="content-security-policy" content="default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'">\n<title>`)
    .replaceAll('"/page/', '"page/')
    .replace(/<span id="sample">[^<]*<\/span>/, () => `<span id="sample">Walter is our sample family. This page is a recording of a real run, from ${days.join(' and ')}.</span> <a class="live" href="${live.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">Open the live page</a>`);
  if (!index.includes(' data-recorded=') || !index.includes('class="live"') || index.includes('"/page/')) throw new Error('page/index.html has changed, and this script has to follow it');
  writeFileSync(join(out, 'index.html'), index);
  writeFileSync(join(out, '.nojekyll'), '');
  return { files: readdirSync(out, { recursive: true }).length };
}

if (import.meta.main) {
  const given = (name: string) => process.argv[process.argv.indexOf(`--${name}`) + 1];
  if (!['from', 'live', 'out'].every((name) => process.argv.includes(`--${name}`))) throw new Error('--from, --live and --out are needed');
  console.log(await build({ from: given('from'), live: given('live'), out: given('out'), say: console.log }));
}
