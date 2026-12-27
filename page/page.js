import { ask as call, follow, Refused } from './live.js';
import { button, h, pencil, sheet } from './sheet.js';
import { BUTTONS, HEADS, LETTERS, SAYS, STAMPS, START, day, step } from './words.js';

const screen = document.getElementById('screen');
const said = document.getElementById('said');
const ask = (method, path, body) => call(method, path, SAYS.asleep, body);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((ok) => setTimeout(ok, calm.matches ? 0 : ms));

// Only one screen is alive at a time. Leaving it stops whatever it was watching.
let here = new AbortController();
function show(name, ...inside) {
  document.body.dataset.screen = name;
  screen.replaceChildren(...inside);
  scrollTo(0, 0);
}

const plainWords = (e) => (e instanceof Refused ? { 404: SAYS.gone, 429: SAYS.busy, 503: SAYS.resting }[e.code] ?? SAYS.unfinished : SAYS.unfinished);

function failed(words, ...buttons) {
  show('failed', h('section', { class: 'note' }, h('h1', {}, words), h('div', { class: 'acts' }, buttons, h('a', { class: 'link', href: '#' }, BUTTONS.mat))));
  screen.focus();
}

// The mat

function mat() {
  const envelope = h('div', { class: 'envelope', 'aria-hidden': 'true' }, h('div', { class: 'flap' }), h('p', { class: 'from' }, 'Brindlemoth Accounts', h('br'), 'PO Box 40, Carroway'), h('p', { class: 'window' }, 'Walter Pruett', h('br'), '118 Tamarack Road'), h('div', { class: 'post' }));
  const others = h('ul', { class: 'others', id: 'others', hidden: true }, Object.entries(LETTERS).filter(([id]) => id !== 'pinefield').map(([id, l]) =>
    h('li', {}, h('button', { type: 'button', class: 'letter-pick', onclick: () => letterCame(id) }, h('strong', {}, l.from), h('span', {}, l.about)))));
  const other = h('button', { type: 'button', class: 'link', 'aria-expanded': 'false', 'aria-controls': 'others', onclick: () => {
    others.hidden = !others.hidden;
    other.setAttribute('aria-expanded', String(!others.hidden));
  } }, START.other);
  show('mat',
    h('section', { class: 'table' }, h('h1', {}, START.heading), h('p', { class: 'line' }, START.line), h('div', { class: 'acts' }, button(START.button, () => letterCame('pinefield'), 'main'), other), others),
    h('div', { class: 'floor' }, h('div', { class: 'doormat' }, envelope)));
}

let opening = false;
async function letterCame(sample) {
  if (opening) return;
  opening = true;
  document.querySelector('.envelope')?.classList.add('opening');
  try {
    const [{ case_id }] = await Promise.all([ask('POST', '/api/letters', { sample }).then((r) => r.json()), wait(420)]);
    location.hash = `#letter/${case_id}`;
  } catch (e) {
    failed(plainWords(e), button(BUTTONS.again, () => letterCame(sample), 'main'));
  } finally {
    opening = false;
  }
}

// The dig, and then the two papers side by side

const letterSheet = (letter, more) => sheet(ask, letter, { kind: 'letter', title: HEADS.letter, alt: `Photo of the letter from ${letter.sender ?? 'a company'}. Its words are below.`, open: BUTTONS.wholeLetter, ...more });
const proofSheet = (proof, more) => sheet(ask, proof, { kind: 'proof', alt: `${proof.name}. Its words are below.`, open: BUTTONS.whole, ...more });
const saying = (who, words) => (words ? h('p', { class: 'says' }, h('b', {}, who), ` “${words}”`) : null);
const paperSays = (p) => p && saying(p.from_company ? SAYS.theirPaper : SAYS.hisPaper, p.says);

const checkLine = (c) => h('li', { class: c.passed ? 'yes' : 'no' }, h('span', { class: 'tick', 'aria-hidden': 'true' }), h('span', { class: 'unseen' }, c.passed ? 'Yes. ' : 'No. '), c.words);

async function dig(id, card, signal) {
  const steps = h('ol', { class: 'steps' });
  const riffle = h('div', { class: 'riffle', 'aria-hidden': 'true' });
  const pile = h('div', { class: 'pile' }, h('p', {}, h('strong', {}, HEADS.pile)), riffle);
  ask('GET', '/api/papers').then((r) => r.json()).then(({ walter }) => pile.firstChild.append(h('span', {}, SAYS.many(walter)))).catch(() => {});
  const stop = button(BUTTONS.stop, () => { stop.disabled = true; ask('POST', `/api/cases/${id}/stop`).catch(() => {}); });
  const slot = h('div', { class: 'slot' }, pile);
  const pair = h('div', { class: 'pair' }, await letterSheet(card.letter), slot);
  if (signal.aborted) return;
  show('dig', h('h1', { class: 'unseen' }, HEADS.dig), pair, h('section', { class: 'beside' }, h('h2', {}, HEADS.dig), steps, h('div', { class: 'acts' }, stop)));

  let end = null;
  let checked = false;
  // Real steps can land all at once. They are shown one after another so they can be read.
  let line = Promise.resolve();
  const inTurn = (work) => { line = line.then(() => (signal.aborted ? null : work())).catch(() => {}); };
  const add = (el) => { steps.append(el); el.scrollIntoView({ block: 'nearest' }); };

  await follow(`/api/cases/${id}/events`, SAYS.asleep, signal, (event, data) => {
    if (event === 'verdict' || event === 'stuck' || event === 'stopped') end = { event, data };
    if (event === 'paper_opened') inTurn(async () => {
      riffle.append(h('p', {}, h('strong', { class: 'file' }, data.name), day(data.doc_date)));
      while (riffle.children.length > 4) riffle.firstChild.remove();
      add(h('li', {}, step.paper_opened(data)));
      await wait(180);
    });
    else if (event === 'paper_found') inTurn(async () => {
      add(h('li', { class: 'found' }, step.paper_found(data)));
      if (slot.querySelector('.proof')) return;
      const paper = await (await ask('GET', `/api/papers/${data.paper_id}/pages/${data.pointer?.page ?? 1}`)).json();
      slot.replaceChildren(await proofSheet({ ...paper, paper_id: data.paper_id, page: data.pointer?.page ?? 1, marks: [], says: data.quote }));
      slot.firstChild.classList.add('slides');
      await wait(500);
    });
    else if (event === 'check') inTurn(async () => {
      if (!checked) add(h('li', { class: 'head' }, HEADS.checks));
      checked = true;
      add(checkLine(data));
      await wait(350);
    });
    else if (step[event]) inTurn(() => add(h('li', { class: event }, step[event](data))));
  });
  await line;
  if (signal.aborted) return;
  if (!end || end.event === 'verdict') return open(id, true);
  const again = button(BUTTONS.again, () => route(), 'main');
  failed(end.event === 'stopped' ? SAYS.stopped : end.data.words, again);
}

function caption(card) {
  if (card.answer !== 'not_owed') return null;
  if (card.said_no_before) return SAYS.refusedBefore;
  return card.reason === 'company_cleared' ? SAYS.theySaidIt : SAYS.confirm;
}

async function sideBySide(id, card, justNow, signal) {
  const near = { reach: [0.03, 0.03], words: false };
  const [letter, proof, second] = await Promise.all([letterSheet(card.letter, near), card.proof && proofSheet(card.proof, near), (card.proof2 ?? card.doubt_paper) && proofSheet(card.proof2 ?? card.doubt_paper, near)]);
  if (signal.aborted) return;
  const under = caption(card);
  const why = [h('p', { class: 'why' }, card.words), card.what_to_check ? h('p', {}, `${SAYS.check} ${card.what_to_check}`) : null];
  const cleared = card.answer === 'not_owed';
  const verdict = h('section', { class: `verdict ${card.answer}` }, h('h1', { class: 'stamp' }, STAMPS[card.answer]), h('div', {}, under ? h('p', { class: 'caption' }, under) : null, cleared ? null : why));
  const dealt = button(BUTTONS.dealt, async () => {
    dealt.disabled = true;
    try {
      await ask('POST', `/api/cases/${id}/dealt`);
      acts.replaceChildren(h('p', { class: 'done', role: 'status' }, SAYS.putAway), h('a', { class: 'link', href: '#' }, BUTTONS.mat));
    } catch (e) {
      dealt.disabled = false;
      acts.append(h('p', { role: 'alert' }, plainWords(e)));
    }
  }, card.reply ? 'plain' : 'main');
  const acts = h('div', { class: 'acts' }, card.reply ? h('a', { class: 'main', href: `#letter/${id}/reply` }, BUTTONS.reply) : card.state === 'judged' && card.mine ? dealt : null, h('a', { class: 'link', href: '#' }, BUTTONS.mat));
  const words = h('section', { class: 'matched' }, h('h2', {}, HEADS.found), cleared ? why : null, saying(SAYS.letter, card.letter.says), paperSays(card.proof), paperSays(card.proof2));
  const checks = h('section', { class: 'checks' }, h('h2', {}, HEADS.checks), h('ul', { class: 'steps' }, card.checks.map(checkLine)), card.first_ever ? h('p', {}, SAYS.first) : null);
  const pair = h('div', { class: 'pair' }, letter, h('div', { class: 'slot' }, proof ?? null, second ?? null));
  show('side', verdict, pair, acts, h('div', { class: 'reasons' }, words, checks));
  if (justNow) {
    screen.classList.add('fresh');
    said.textContent = `${STAMPS[card.answer].toLowerCase().replace(/^./, (c) => c.toUpperCase())}. ${under ?? ''} ${card.words}`;
    setTimeout(() => screen.classList.remove('fresh'), 2500);
  }
  const draw = () => pencil(pair);
  pair.addEventListener('shaped', draw);
  addEventListener('resize', draw, { signal });
  draw();
}

// The reply

async function reply(id, card, signal) {
  const r = card.reply;
  const byPost = r.how === 'print';
  const [letter, clipped] = await Promise.all([letterSheet(card.letter), r.attached_pages.length && card.proof ? proofSheet(card.proof, { words: false }) : null]);
  if (signal.aborted) return;
  const body = h('div', { class: 'typed', id: 'reply-words' }, r.body.split('\n').filter(Boolean).map((p) => h('p', {}, p)));
  const note = h('p', { class: 'tell', role: 'status' });
  const tryIt = async (path, method, sorry, fields) => {
    note.textContent = '';
    try {
      await ask(method, path, fields);
      open(id);
    } catch {
      note.textContent = sorry;
    }
  };
  const yes = byPost ? button(BUTTONS.print, () => print(), 'main') : button(BUTTONS.yes, () => tryIt(`/api/replies/${r.id}/approve`, 'POST', SAYS.notSent, {}), 'main');
  const change = button(BUTTONS.change, () => {
    const box = h('textarea', { class: 'typed', 'aria-label': HEADS.reply, rows: 12 });
    box.value = r.body;
    const back = () => { box.replaceWith(body); acts.replaceChildren(...usual); change.focus(); };
    body.replaceWith(box);
    acts.replaceChildren(button(BUTTONS.keep, async () => { await tryIt(`/api/replies/${r.id}`, 'PUT', SAYS.notKept, { body: box.value }); back(); }, 'main'), button(BUTTONS.leave, back));
    box.focus();
  });
  const read = button(BUTTONS.read, () => tryIt('/api/speech', 'POST', SAYS.noVoice, { reply_id: r.id }));
  const usual = [yes, change, read];
  const acts = h('div', { class: 'acts' }, usual);
  const paper = h('article', { class: 'reply' }, h('h1', {}, HEADS.reply), h('p', { class: 'to' }, `To: ${byPost ? card.letter.sender : r.send_to}`), body);
  show('reply', h('div', { class: 'left' }, letter), h('div', { class: 'right' }, h('div', { class: 'clipped' }, h('i', { class: 'clip', 'aria-hidden': 'true' }), clipped, paper), h('p', { class: 'demo' }, byPost ? SAYS.noEmail : SAYS.demo), acts, note, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back)));
}

// Finding the way

async function open(id, justNow = false) {
  const signal = here.signal;
  const wantsReply = /\/reply$/.test(location.hash);
  try {
    const card = await (await ask('GET', `/api/cases/${id}`)).json();
    if (signal.aborted) return;
    if (!card.answer || card.state === 'digging') await dig(id, card, signal);
    else if (wantsReply && card.reply) await reply(id, card, signal);
    else await sideBySide(id, card, justNow, signal);
    if (!signal.aborted) screen.focus({ preventScroll: true });
  } catch (e) {
    if (!signal.aborted) failed(plainWords(e), e.code === 404 ? null : button(BUTTONS.again, () => route(), 'main'));
  }
}

function route() {
  here.abort();
  here = new AbortController();
  said.textContent = '';
  const id = /^#letter\/(\d{1,12})(?:\/reply)?$/.exec(location.hash)?.[1];
  if (id) open(Number(id));
  else mat();
}

addEventListener('hashchange', route);
route();
