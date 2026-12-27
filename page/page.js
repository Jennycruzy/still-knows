import { ask as call, follow, Refused } from './live.js';
import { button, coverLines, h, pencil, sheet } from './sheet.js';
import { BUTTONS, HEADS, LETTERS, SAYS, STAMPS, START, day, step } from './words.js';

const screen = document.getElementById('screen');
const said = document.getElementById('said');
const ask = (method, path, body) => call(method, path, SAYS.asleep, body);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((ok) => setTimeout(ok, calm.matches ? 0 : ms));

// Only one screen is alive at a time. Leaving it stops whatever it was watching.
let here = new AbortController();
function show(name, ...inside) {
  quiet();
  document.body.dataset.screen = name;
  screen.classList.remove('fresh');
  screen.replaceChildren(...inside.filter(Boolean));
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

// One sound at a time. The player is started by the tap itself, or a phone will not let it play.
const player = new Audio();
let quiet = () => {};
function soundButton(words, load, sorry) {
  const b = button(words, async () => {
    if (b.classList.contains('playing')) return quiet();
    quiet();
    let stopped = false;
    quiet = () => { stopped = true; player.pause(); b.classList.remove('playing'); b.textContent = words; };
    b.classList.add('playing');
    b.textContent = BUTTONS.quiet;
    try { await load(() => stopped); } catch { if (!stopped) { quiet(); sorry(); } }
  });
  return b;
}
player.addEventListener('ended', () => player.currentTime > 0.1 && quiet());

// Her words take a moment to come, and by then a phone has forgotten the tap. So the player starts at once, on nothing.
const nothing = () => {
  const wav = new Uint8Array(46);
  const put = (at, ...bytes) => wav.set(bytes, at);
  const write = (at, text) => put(at, ...[...text].map((c) => c.charCodeAt(0)));
  write(0, 'RIFF'); put(4, 38); write(8, 'WAVEfmt '); put(16, 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0, 2, 0, 16); write(36, 'data'); put(40, 2);
  return URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
};

async function readToHer(what, stopped) {
  player.src = nothing();
  player.play().catch(() => {});
  const sound = await (await ask('POST', '/api/speech', what)).blob();
  if (stopped()) return;
  player.src = URL.createObjectURL(sound);
  await player.play();
}

function heSaid(note) {
  const tell = h('p', { role: 'status' });
  const hear = soundButton(BUTTONS.hear, () => {
    player.src = `/api/papers/${note.paper_id}/sound#t=${note.ms_start / 1000}`;
    return player.play();
  }, () => { tell.textContent = SAYS.noSound; });
  return h('div', { class: 'heard' }, saying(SAYS.heSaid(day(note.date)), note.says), h('div', { class: 'acts' }, hear), note.made_up ? h('p', { class: 'hint' }, SAYS.madeUp) : null, tell);
}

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
  if (!end || end.event === 'verdict') return open(id, { justNow: true });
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
  const tell = h('p', { role: 'status' });
  const read = soundButton(BUTTONS.read, (stopped) => readToHer({ case_id: id }, stopped), () => { tell.textContent = SAYS.noVoice; });
  const acts = h('div', { class: 'acts' }, card.reply ? h('a', { class: 'main', href: `#letter/${id}/reply` }, BUTTONS.reply) : card.state === 'judged' && card.mine ? dealt : null, h('a', { class: 'link', href: '#' }, BUTTONS.mat));
  const words = h('section', { class: 'matched' }, h('h2', {}, HEADS.found), cleared ? why : null, saying(SAYS.letter, card.letter.says), paperSays(card.proof), paperSays(card.proof2), card.heard.map(heSaid), h('div', { class: 'acts' }, read, tell));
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

async function reply(id, card, signal, tell = '') {
  const r = card.reply;
  const byPost = r.how === 'print';
  const toPost = card.state === 'to_print';
  const [goes] = r.attached_pages;
  const src = goes && `/api/replies/${r.id}/picture?${goes.covered ?? ''}`;
  const seeAttached = () => coverLines(ask, { ...card.proof, page: goes.page }, {
    name: HEADS.attached, hint: SAYS.cover, sorry: SAYS.notCovered, covered: goes.boxes ?? [],
    keep: (boxes) => ask('PUT', `/api/replies/${r.id}`, { boxes, token: card.token }).then(() => { open(id); return true; }, (e) => e.code === 409 && (open(id, { tell: SAYS.changed }), true)),
  });
  const [letter, clipped] = await Promise.all([letterSheet(card.letter), goes && card.proof ? proofSheet({ ...card.proof, src, marks: goes.covered ? [] : card.proof.marks }, { words: false, ...(card.token && { open: BUTTONS.attached, onOpen: seeAttached }) }) : null]);
  if (signal.aborted) return;
  const body = h('div', { class: 'typed', id: 'reply-words' }, r.body.split('\n').filter(Boolean).map((p) => h('p', {}, p)));
  const note = h('p', { class: 'tell', role: 'status' }, tell || (card.late === 'ask_again' ? SAYS.askAgain : ''));
  // If a change fails the page is drawn again from what the server really has.
  const change = (method, path, fields, sorry, after) => ask(method, path, fields).then(() => open(id, { justNow: true, after }), (e) => open(id, { tell: e.code === 409 ? SAYS.changed : sorry }));
  const once = (words, kind, work) => {
    const b = button(words, async () => { b.disabled = true; await work(); b.disabled = false; }, kind);
    return b;
  };
  const behind = byPost && src ? h('img', { class: 'behind', src, alt: '' }) : null;
  const printIt = async () => { await document.querySelector('.behind')?.decode().catch(() => {}); print(); };
  const sayYes = () => change('POST', `/api/replies/${r.id}/approve`, { token: card.token }, SAYS.notSent, byPost ? printIt : undefined);
  const newWords = button(BUTTONS.change, () => {
    const box = h('textarea', { class: 'typed', 'aria-label': HEADS.reply, rows: 12 });
    box.value = r.body;
    body.replaceWith(box);
    acts.replaceChildren(
      once(BUTTONS.keep, 'main', () => change('PUT', `/api/replies/${r.id}`, { body: box.value, token: card.token }, SAYS.notKept)),
      button(BUTTONS.leave, () => { box.replaceWith(body); acts.replaceChildren(...usual); newWords.focus(); }));
    box.focus();
  });
  const read = soundButton(BUTTONS.read, (stopped) => readToHer({ reply_id: r.id }, stopped), () => { note.textContent = SAYS.noVoice; });
  const usual = toPost
    ? [once(BUTTONS.posted, 'main', () => change('POST', `/api/replies/${r.id}/posted`, {}, SAYS.unfinished)), button(BUTTONS.print, printIt)]
    : card.token ? [once(byPost ? BUTTONS.print : BUTTONS.yes, 'main', sayYes), newWords, read] : [read];
  const acts = h('div', { class: 'acts' }, usual);
  const to = byPost ? [`To: ${card.letter.sender}`] : [`To: ${r.send_to}`, h('span', {}, SAYS.fromLetter)];
  const paper = h('article', { class: 'reply' }, h('h1', {}, HEADS.reply), h('p', { class: 'to' }, to), body);
  const under = toPost ? SAYS.toPost : byPost ? SAYS.noEmail : card.inbox_at ? SAYS.demo : null;
  show('reply', h('div', { class: 'left' }, letter), h('div', { class: 'right' }, h('div', { class: 'clipped' }, h('i', { class: 'clip', 'aria-hidden': 'true' }), clipped, paper), under ? h('p', { class: 'demo' }, under) : null, note, acts, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back)), behind);
}

// It has gone, and the inbox it went to is right there

function inTheInbox(mail) {
  return h('li', {}, h('h3', {}, mail.subject), h('p', { class: 'to' }, day(new Date(mail.at).toISOString())),
    h('div', { class: 'typed' }, mail.body.split('\n').filter(Boolean).map((p) => h('p', {}, p))),
    mail.page ? h('img', { src: `/api/replies/${mail.reply_id}/picture`, alt: HEADS.attached }) : null);
}

function sent(id, card, justNow) {
  const [head, words] = SAYS[card.late ?? 'sent'];
  const envelope = h('div', { class: 'post-out', 'aria-hidden': 'true' }, h('div', { class: 'folded' }), h('div', { class: 'env' }, h('p', {}, card.reply.how === 'print' ? card.letter.sender : card.reply.send_to.split(/(?<=@)/).flatMap((part) => [part, h('wbr')])), h('div', { class: 'post' })));
  const inbox = card.reply.how === 'mail' && card.inbox_at
    ? h('section', { class: 'inbox' }, h('h2', {}, HEADS.inbox), h('p', { class: 'to' }, card.inbox_at), card.inbox.length ? h('ul', {}, card.inbox.map(inTheInbox)) : h('p', {}, SAYS.emptyInbox)) : null;
  show('sent',
    h('section', { class: 'gone' }, envelope, h('h1', { role: 'status' }, head), h('p', { class: 'line' }, words), h('div', { class: 'acts' }, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back), h('a', { class: 'link', href: '#' }, BUTTONS.mat))),
    inbox);
  screen.classList.toggle('fresh', justNow && !card.late);
}

// Finding the way

async function open(id, { justNow = false, tell, after } = {}) {
  const signal = here.signal;
  const wantsReply = /\/reply$/.test(location.hash);
  try {
    const card = await (await ask('GET', `/api/cases/${id}`)).json();
    if (signal.aborted) return;
    if (!card.answer || card.state === 'digging') await dig(id, card, signal);
    else if (wantsReply && card.reply && (card.state === 'waiting' || ['late', 'unsure'].includes(card.late))) sent(id, card, justNow);
    else if (wantsReply && card.reply) await reply(id, card, signal, tell);
    else await sideBySide(id, card, justNow, signal);
    if (signal.aborted) return;
    screen.focus({ preventScroll: true });
    after?.();
  } catch (e) {
    // She may have said yes already, so this must not claim that nothing was sent.
    if (!signal.aborted) failed(wantsReply && !(e instanceof Refused) ? SAYS.notShown : plainWords(e), e.code === 404 ? null : button(BUTTONS.again, () => route(), 'main'));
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
