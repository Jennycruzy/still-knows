import { ask as call, at, follow, Refused, wokenFor } from './live.js';
import { explain, leave, spokenIn } from './family.js';
import { dropped, hisPapers, lookWhatIsHeld, nextPaper, ownLetter, startHolding, trickSlip } from './own.js';
import { hush, sound } from './sound.js';
import { button, coverLines, h, pencil, sheet } from './sheet.js';
import { about, atWork, BUTTONS, closedRoom, HEADS, helpedBy, LETTERS, SAYS, SILENT, STAMPS, START, WHERE, day, diaryWords, logWords, openedAgain, ranOn, recorded, step, theirs, whyClosed, wokeToo } from './words.js';

const screen = document.getElementById('screen');
const said = document.getElementById('said');
const ask = (method, path, body) => call(method, path, SAYS.asleep, body);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const onDay = (at) => day(new Date(at).toISOString());
const wait = (ms) => new Promise((ok) => setTimeout(ok, calm.matches ? 0 : ms));

// Only one screen is alive at a time. Leaving it stops whatever it was watching.
let here = new AbortController();
function show(name, ...inside) {
  quiet();
  leave();
  document.body.dataset.screen = name;
  screen.classList.remove('fresh');
  screen.replaceChildren(...inside.filter(Boolean));
  scrollTo(0, 0);
}

const plainWords = (e) => (e instanceof Refused ? { 404: SAYS.gone, 429: SAYS.busy, 503: e.message === 'resting' ? SAYS.resting : SAYS.waking }[e.code] ?? SAYS.notDone : SAYS.notDone);

// A new letter that has no answer of its own says so, whatever went wrong.
let unjudged = null;
function failed(words, ...buttons) {
  show('failed', h('section', { class: 'note' }, h('h1', {}, words), unjudged && h('p', {}, SAYS.unjudged), h('div', { class: 'acts' }, buttons, h('a', { class: 'link', href: '#' }, BUTTONS.mat))), unjudged && earlierLetters(unjudged));
  screen.focus();
}

// A letter played back from an earlier run says so on the magnet, on every screen it has.
const magnet = document.getElementById('sample');
const live = theirs ? SAYS.onMagnet : magnet.textContent;
const onMagnet = (at, ours) => { magnet.textContent = at ? `${ours ? SAYS.samples.these : SAYS.sample} ${ranOn(at)}` : live; };

// The mat

const onTheMat = (from, to) => h('div', { class: 'floor' }, h('div', { class: 'doormat' }, h('span', { class: 'christmas robin', 'aria-hidden': 'true' }), h('span', { class: 'christmas tree', 'aria-hidden': 'true' }), h('div', { class: 'envelope', 'aria-hidden': 'true' }, h('div', { class: 'flap' }), from, to, h('div', { class: 'post' }))));

// On a family's own copy she starts with her own letter, and with what waits for her.
function ownMat() {
  const { signal } = here;
  const waits = h('p', { class: 'line', hidden: true });
  const acts = h('div', { class: 'acts' }, h('a', { class: 'main', href: '#own' }, START.button), h('a', { class: 'plain', href: '#papers' }, BUTTONS.papers), toAsk());
  show('mat', h('section', { class: 'table' }, h('h1', {}, START.heading), h('p', { class: 'line' }, START.line), waits, acts), onTheMat(null, h('p', { class: 'window' }, h('br'), h('br'))));
  call('GET', '/api/cases', '').then((r) => r.json()).then(({ cases }) => {
    if (signal.aborted || !cases.length) return;
    const count = cases.filter((c) => ['judged', 'chase_ready', 'needs_you', 'to_print'].includes(c.state)).length;
    waits.hidden = !count;
    waits.textContent = SAYS.forYou(count);
    acts.append(toPile());
  }, () => {});
}

function mat() {
  const others = h('ul', { class: 'others', id: 'others', hidden: true }, Object.entries(LETTERS).filter(([id]) => id !== 'pinefield' && (!recorded || recorded.includes(id))).map(([id, l]) =>
    h('li', {}, h('button', { type: 'button', class: 'letter-pick', onclick: () => letterCame(id) }, h('strong', {}, l.from), h('span', {}, l.about)))));
  const other = h('button', { type: 'button', class: 'link', 'aria-expanded': 'false', 'aria-controls': 'others', onclick: () => {
    others.hidden = !others.hidden;
    other.setAttribute('aria-expanded', String(!others.hidden));
  } }, START.other);
  const acts = h('div', { class: 'acts' }, button(START.button, () => letterCame('pinefield'), 'main'), other, !recorded && h('a', { class: 'link', href: '#own' }, BUTTONS.own));
  show('mat',
    h('section', { class: 'table' }, h('h1', {}, START.heading), h('p', { class: 'line' }, START.line), acts, others),
    onTheMat(h('p', { class: 'from' }, 'Brindlemoth Accounts', h('br'), 'PO Box 40, Carroway'), h('p', { class: 'window' }, 'Walter Pruett', h('br'), '118 Tamarack Road')));
  call('GET', '/api/cases', '').then((r) => r.json()).then(({ cases, lasting }) => {
    const silent = lasting.find((c) => c.state === 'chase_ready');
    if (silent) others.append(h('li', {}, h('button', { type: 'button', class: 'letter-pick', onclick: () => { location.hash = `#letter/${silent.id}/reply`; } }, h('strong', {}, SILENT.from), h('span', {}, SILENT.about))));
    // Someone who has opened letters before can find them again.
    if (cases.length) acts.append(toPile());
  }, () => {});
}

// A letter dropped anywhere on the mat is picked up from there.
const canDrop = () => ['mat', 'own'].includes(document.body.dataset.screen);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const [file] = e.dataTransfer.files;
  if (file && canDrop()) dropped(file);
});

let opening = false;
async function letterCame(sample) {
  if (opening) return;
  opening = true;
  document.querySelector('.envelope')?.classList.add('opening');
  sound('drop');
  try {
    const [{ case_id }] = await Promise.all([ask('POST', '/api/letters', { sample }).then((r) => r.json()), wait(420)]);
    location.hash = `#letter/${case_id}`;
  } catch (e) {
    failed(plainWords(e), button(BUTTONS.again, () => letterCame(sample), 'main'));
  } finally {
    opening = false;
  }
}

// A case from the pile that everybody can read: the first letter went, nobody answered, and the second one waits.
function silent(id, card, signal) {
  const r = card.reply;
  const first = card.inbox.at(-1);
  const note = h('p', { class: 'tell', role: 'status' });
  const read = soundButton(BUTTONS.read, (stopped) => readToHer({ reply_id: r.id, ...spokenIn() }, stopped), () => { note.textContent = SAYS.noVoice; });
  const leave = button(BUTTONS.notNow, () => { note.textContent = SAYS.silent.left; leave.remove(); }, 'main');
  show('silent',
    h('section', { class: 'closed' }, h('h1', {}, SAYS.silent.head), ticked(SAYS.silent.days(onDay(first.at), onDay(r.drafted))), h('p', { class: 'time' }, SAYS.silent.time)),
    h('div', { class: 'right' }, h('div', { class: 'clipped' }, h('article', { class: 'reply' }, h('h2', {}, HEADS.second), h('p', { class: 'to' }, `To: ${card.letter.sender}`), h('div', { class: 'typed' }, lines(r.body)))),
      note, h('div', { class: 'acts' }, leave, read), h('div', { class: 'acts' }, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back), toDiary(), toMat())),
    h('section', { class: 'inbox' }, h('h2', {}, SAYS.weWrote(onDay(first.at))), h('ul', {}, inTheInbox(first))));
  explain(card, null, { signal, read, quiet: () => quiet() });
}

// The dig, and then the two papers side by side

const letterSheet = (letter, more) => sheet(ask, letter, { kind: 'letter', title: HEADS.letter, alt: `Photo of the letter from ${letter.sender ?? 'a company'}. Its words are below.`, open: BUTTONS.wholeLetter, ...more });
const proofSheet = (proof, more) => sheet(ask, proof, { kind: 'proof', alt: `${proof.name}. Its words are below.`, open: BUTTONS.whole, ...more });
const saying = (who, words) => (words ? h('p', { class: 'says' }, h('b', {}, who), ' ', h('span', { translate: 'no' }, `“${words}”`)) : null);
const paperSays = (p, own) => p && saying(p.from_company ? SAYS.theirPaper : about(own).hisPaper, p.says);

// One sound at a time. The player is started by the tap itself, or a phone will not let it play.
const player = new Audio();
let quiet = () => {};
function soundButton(words, load, sorry) {
  const b = button(words, async () => {
    if (b.classList.contains('playing')) return quiet();
    quiet();
    hush();
    let stopped = false;
    quiet = () => { stopped = true; player.pause(); b.classList.remove('playing'); b.textContent = words; };
    b.classList.add('playing');
    b.textContent = BUTTONS.moment;
    try {
      await load(() => stopped);
      if (!stopped) b.textContent = BUTTONS.quiet;
    } catch { if (!stopped) { quiet(); sorry(); } }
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

// Her answer read out loud is one more thing somebody helped with.
async function nowHelped(id, card, signal) {
  const now = await ask('GET', `/api/cases/${id}`).then((r) => r.json(), () => null);
  if (signal.aborted || !now?.helped) return;
  card.helped = now.helped;
  screen.querySelector('.work')?.replaceWith(twoAtWork(id, card));
}

async function readToHer(what, stopped) {
  player.src = nothing();
  player.play().catch(() => {});
  const sound = await (await ask('POST', '/api/speech', what)).blob();
  if (stopped()) return;
  player.src = URL.createObjectURL(sound);
  await player.play();
}

function heSaid(note, own) {
  const tell = h('p', { role: 'status' });
  const hear = soundButton(BUTTONS.hear, () => {
    player.src = at(`/api/papers/${note.paper_id}/sound`) + `#t=${note.ms_start / 1000}`;
    return player.play();
  }, () => { tell.textContent = about(own).noSound; });
  return h('div', { class: 'heard' }, saying(about(own).heSaid(day(note.date)), note.says), h('div', { class: 'acts' }, hear), note.sample ? h('p', { class: 'hint' }, SAYS.voiceBy) : null, tell);
}

const checkLine = (c) => h('li', { class: c.passed ? 'yes' : 'no' }, h('span', { class: 'tick', 'aria-hidden': 'true' }), h('span', { class: 'unseen' }, c.passed ? 'Yes. ' : 'No. '), c.words);

// What the closed computer did with a visitor's own trick, line by line as this run left it. Null for any other letter.
function closedRoomSlip(card) {
  const reader = card.work?.reader;
  if (!reader || !(card.trick ? card.trick.own && card.trick.found : card.letter.order)) return null;
  const said = closedRoom(reader, { order: true, trick: card.trick, stamp: STAMPS[card.answer] });
  return h('section', { class: 'closed' }, h('h2', {}, HEADS.closed), ticked(said));
}
const ticked = (said) => h('ol', {}, said.map(([head, more, now, tries]) => h('li', { class: now }, h('span', { class: 'tick', 'aria-hidden': 'true' }), h('div', {}, h('p', {}, h('strong', {}, head), ' ', h('span', {}, more)), tries?.length ? theTry(tries) : null))));
// The address it asked for, when, and the very words that came back.
const theTry = (tries) => h('details', { class: 'try' }, h('summary', {}, SAYS.theTry.open), tries.map((t) => h('dl', {}, [[SAYS.theTry.at, t.at], [SAYS.theTry.when, `${new Date(t.when).toISOString().slice(0, 19).replace('T', ' ')} UTC`], [SAYS.theTry.said, t.said]].flatMap(([what, is]) => [h('dt', {}, what), h('dd', { translate: 'no' }, is)]))));

// His own old file, opened in the closed computer again beside this very search: one line, and the rest under it. Null when that was left out.
function againSlip({ work }) {
  const again = work?.again;
  return again ? h('section', { class: 'closed' }, h('details', { class: 'why-closed' }, h('summary', {}, whyClosed(again)), h('p', { class: 'file' }, again.name), ticked(openedAgain(again)))) : null;
}

// It can end after the answer is there, or be left out after all.
// What somebody has opened to read stays open when the slip is drawn anew.
function stillOpen(before, now) {
  const [was, is] = [before, now].map((slip) => [...slip.querySelectorAll('details')]);
  is.forEach((one, i) => { one.open = !!was[i]?.open; });
  const at = was.findIndex((one) => one.firstChild === document.activeElement);
  if (at >= 0) queueMicrotask(() => is[at]?.firstChild.focus({ preventScroll: true }));
  return now;
}
async function untilOpened(id, card, slip, signal) {
  const busy = () => card.work.again?.waiting || card.work.again?.wiping;
  for (let turn = 0; busy() && turn < 70; turn++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    if (signal.aborted) return;
    const now = await ask('GET', `/api/cases/${id}`).then((r) => r.json(), () => null);
    if (signal.aborted) return;
    if (!now?.work || JSON.stringify(now.work.again) === JSON.stringify(card.work.again)) continue;
    Object.assign(card.work, { again: now.work.again, left: now.work.left });
    const slipNow = againSlip(card);
    if (slipNow) slip.replaceWith(stillOpen(slip, slipNow));
    else slip.remove();
    screen.querySelector('.work')?.replaceWith(twoAtWork(id, card));
    slip = slipNow;
    if (!slip) return;
  }
}

// The wipe can end after the answer is there. The answer never waits for it.
async function untilClean(id, card, slip, signal) {
  for (let turn = 0; card.work.reader.wiping && turn < 25; turn++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    if (signal.aborted) return;
    const now = await ask('GET', `/api/cases/${id}`).then((r) => r.json(), () => null);
    if (signal.aborted) return;
    if (now?.work?.reader) card.work.reader = now.work.reader;
  }
  slip.replaceWith(closedRoomSlip(card));
}

// The two computers, in small print under everything else.
function twoAtWork(id, card, digging = false) {
  const told = card.work && atWork(card.work, { digging, woke: wokenFor(id), sample: !card.kept && !theirs });
  const rows = Object.entries(told ?? {}).filter(([name, said]) => said.length && !(name === 'reader' && closedRoomSlip(card)));
  const helped = helpedBy(digging ? undefined : card.helped ?? undefined);
  return h('section', { class: 'work', hidden: !rows.length && !helped.length }, h('h2', {}, HEADS.work), rows.map(([name, said]) => h('p', {}, h('b', {}, name), ' ', said.join(' It '))),
    helped.length ? h('p', { class: 'helped' }, h('b', {}, SAYS.helped), ...helped.flatMap((one) => [' ', h('span', {}, one)])) : null, digging ? null : toDiary());
}

async function dig(id, card, signal) {
  const steps = h('ol', { class: 'steps' });
  const its = about(card.own);
  const riffle = h('div', { class: 'riffle', 'aria-hidden': 'true' });
  const pile = h('div', { class: 'pile' }, h('p', {}, h('strong', {}, its.pile)), riffle);
  ask('GET', '/api/papers').then((r) => r.json()).then(({ walter, ready }) => pile.firstChild.append(h('span', {}, card.ours ? SAYS.samples.these : card.own ? SAYS.mine(ready) : SAYS.many(walter)))).catch(() => {});
  const stop = button(BUTTONS.stop, () => { stop.disabled = true; ask('POST', `/api/cases/${id}/stop`).catch(() => {}); });
  const slot = h('div', { class: 'slot' }, pile);
  const pair = h('div', { class: 'pair' }, await letterSheet(card.letter), slot);
  if (signal.aborted) return;
  let work = twoAtWork(id, card, true);
  let closed = closedRoomSlip(card);
  let reopened = null;
  const wroteBefore = card.earlier.length ? h('section', { class: 'slip' }, h('p', {}, SAYS.byItself)) : null;
  show('dig', h('h1', { class: 'unseen' }, its.dig), wroteBefore, closed, pair, h('section', { class: 'beside' }, h('h2', {}, its.dig), steps, h('div', { class: 'acts' }, stop)), work, earlierLetters(card));

  let end = null;
  let checked = false;
  // Real steps can land all at once. They are shown one after another so they can be read.
  let line = Promise.resolve();
  const inTurn = (work) => { line = line.then(() => (signal.aborted ? null : work())).catch(() => {}); };
  const add = (el) => { steps.append(el); el.scrollIntoView({ block: 'nearest' }); };

  await follow(`/api/cases/${id}/events`, SAYS.asleep, signal, (event, data) => {
    if (event === 'verdict' || event === 'stuck' || event === 'stopped') end = { event, data };
    if (event === 'reader') {
      card.work.reader = { ...card.work.reader, ...data, wiping: false };
      const now = twoAtWork(id, card, true);
      work.replaceWith(now);
      work = now;
      if (closed) closed.replaceWith(closed = closedRoomSlip(card));
    } else if (event === 'again') inTurn(() => {
      const did = { ...card.work.again, ...data };
      card.work.left = data.left;
      card.work.again = data.left ? undefined : { ...did, waiting: did.opened === undefined, wiping: did.opened !== undefined && did.wiped === undefined };
      const now = againSlip(card);
      if (!now) reopened?.remove();
      else if (reopened) reopened.replaceWith(stillOpen(reopened, now));
      else {
        steps.parentNode.append(now);
        now.scrollIntoView({ block: 'nearest' });
      }
      reopened = now;
      const strip = twoAtWork(id, card, true);
      work.replaceWith(strip);
      work = strip;
    });
    else if (event === 'paper_opened') inTurn(async () => {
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
      sound('drop');
      await wait(500);
    });
    else if (event === 'check') inTurn(async () => {
      if (!checked) add(h('li', { class: 'head' }, HEADS.checks));
      checked = true;
      add(checkLine(data));
      await wait(350);
    });
    else if (step[event]) inTurn(() => {
      if (event === 'recorded') onMagnet(data.run_at, card.ours);
      add(h('li', { class: event }, step[event](data)));
    });
  });
  await line;
  if (signal.aborted) return;
  if (!end || end.event === 'verdict') return open(id, { justNow: true });
  const again = button(BUTTONS.again, () => route(), 'main');
  failed(end.event === 'stopped' ? SAYS.stopped : end.data.words, again);
}

// Something she can do about this letter. If it cannot be done she can try again.
function doing(words, kind, sorry, work) {
  const b = button(words, async () => {
    b.disabled = true;
    try {
      await work();
    } catch (e) {
      b.disabled = false;
      sorry(plainWords(e));
    }
  }, kind);
  return b;
}
const lines = (words) => words.split('\n').filter(Boolean).map((p) => h('p', {}, p));
const toMat = () => h('a', { class: 'link', href: '#' }, BUTTONS.mat);
const toAsk = () => !recorded && h('a', { class: 'link', href: '#ask' }, BUTTONS.aloud);
const toLog = () => !recorded && h('a', { class: 'link', href: '#log' }, BUTTONS.log);
const toDiary = () => !recorded && h('a', { class: 'link', href: '#diary' }, BUTTONS.diary);
const toPile = () => !recorded && h('a', { class: 'link', href: '#pile' }, BUTTONS.pile);

// Putting it away. What it says then takes the place of the buttons.
function dealtButton(id, kind, acts, more = []) {
  const b = doing(BUTTONS.dealt, kind, (words) => acts().append(h('p', { role: 'alert' }, words)), async () => {
    await ask('POST', `/api/cases/${id}/dealt`);
    acts().replaceChildren(h('p', { class: 'done', role: 'status' }, SAYS.putAway), ...more);
  });
  return b;
}

// They may have written about this before under another name. She knows better than we do.
function belongs(id, { case_id, company, opened }) {
  const tell = h('p', { role: 'alert' });
  return h('section', { class: 'slip' }, h('p', {}, SAYS.belong(company, onDay(opened))), doing(BUTTONS.join, 'plain', (words) => { tell.textContent = words; }, async () => {
    await ask('POST', `/api/cases/${id}/join`, { case_id });
    await open(id);
  }), tell);
}

// She brought in more of his papers after this one was looked into.
function newPapers(id) {
  const tell = h('p', { role: 'alert' });
  return h('section', { class: 'slip' }, h('p', {}, SAYS.newPapers), doing(BUTTONS.lookAgain, 'plain', (words) => { tell.textContent = words; }, async () => {
    await ask('POST', `/api/cases/${id}/again`);
    await open(id);
  }), tell);
}

// Her own letter, and her papers do not settle it. One more paper, and the same letter is looked into again.
function lookFor(id, card, signal) {
  if (!card.own || !card.mine || card.answer !== 'cant_tell' || card.trick || !card.bring_more || card.failed_check === 'letter_read') return null;
  return nextPaper(card, plainWords, signal, async () => {
    await ask('POST', `/api/cases/${id}/again`);
    await open(id);
  });
}

// Which letter it is, in one line: the day it came, who it is from, the sum and the months.
const whichLetter = (l) => [SAYS.came(onDay(l.received)), l.sender, l.amount && `$${l.amount}`, l.months && SAYS.forMonths(l.months)].filter(Boolean).join(', ');
const waitsAt = (state) => (/^(waiting|chase_ready|needs_you|to_print|approved_not_sent)$/.test(state) ? '/reply' : '');
const whereItIs = (l) => (l.state === 'judged' && l.answer === 'owed' ? SAYS.looksRight : l.stayed && l.state === 'waiting' ? SAYS.stayed : WHERE[l.state]);

// What they wrote before stays under the new letter, each with its own answer and what we sent about it.
function earlierLetters({ earlier }) {
  if (!earlier.length) return null;
  return h('section', { class: 'history' }, h('h2', {}, HEADS.history), h('ol', {}, earlier.map((l) => h('li', {}, h('p', {}, h('strong', {}, whichLetter(l))),
    h('p', {}, l.answer ? SAYS.answered(STAMPS[l.answer]) : SAYS.noAnswerYet, ' ', whereItIs(l)),
    l.sent.map((s) => h('details', {}, h('summary', {}, (l.stayed ? SAYS.weKept : SAYS.weWrote)(onDay(s.at))), h('div', { class: 'typed' }, lines(s.body)))),
    l.back ? h('p', {}, `${onDay(l.back.at)}: ${SAYS.they[l.back.class]}`) : null,
    h('a', { class: 'link', href: `#letter/${l.case_id}${waitsAt(l.state)}` }, BUTTONS.earlier)))));
}

// They have written again since, so whatever is shown here is about an earlier letter. That comes first.
function wroteSince({ newer, letter }) {
  if (!newer) return null;
  return h('section', { class: 'slip since', role: 'note' }, h('p', {}, SAYS.since(onDay(letter.received))), h('p', { class: 'plainly' }, `${HEADS.newer}: ${whichLetter(newer)}. ${newer.answer ? SAYS.answered(STAMPS[newer.answer]) : SAYS.noAnswerYet}`), h('a', { class: 'plain', href: `#letter/${newer.case_id}${waitsAt(newer.state)}` }, BUTTONS.newer));
}

function caption(card) {
  if (card.answer !== 'not_owed') return null;
  if (card.said_no_before) return SAYS.refusedBefore;
  return card.reason === 'company_cleared' ? SAYS.theySaidIt : about(card.own).confirm;
}

async function sideBySide(id, card, justNow, signal) {
  const near = { reach: [0.03, 0.03], words: false };
  const [letter, proof, second] = await Promise.all([letterSheet(card.letter, near), card.proof && proofSheet(card.proof, near), (card.proof2 ?? card.doubt_paper ?? card.look_at) && proofSheet(card.proof2 ?? card.doubt_paper ?? card.look_at, near)]);
  if (signal.aborted) return;
  const under = caption(card);
  const why = [h('p', { class: 'why' }, card.words), card.what_to_check ? h('p', {}, `${SAYS.check} ${card.what_to_check}`) : null];
  const cleared = card.answer === 'not_owed';
  const verdict = h('section', { class: `verdict ${card.answer}` }, h('h1', { class: 'stamp' }, STAMPS[card.answer]), h('div', {}, under ? h('p', { class: 'caption' }, under) : null, card.ours ? h('p', {}, SAYS.samples.these) : null, cleared ? null : why));
  const dealt = dealtButton(id, card.reply ? 'plain' : 'main', () => acts, [toPile(), toMat()]);
  const tell = h('p', { role: 'status' });
  const read = soundButton(BUTTONS.read, (stopped) => readToHer({ case_id: id, ...spokenIn() }, stopped).then(() => nowHelped(id, card, signal)), () => { tell.textContent = SAYS.noVoice; });
  const acts = h('div', { class: 'acts' }, card.reply ? h('a', { class: 'main', href: `#letter/${id}/reply` }, card.messages.length ? BUTTONS.answer : BUTTONS.reply) : card.state === 'judged' && card.mine ? dealt : null, toMat());
  const words = h('section', { class: 'matched' }, h('h2', {}, HEADS.found), cleared ? why : null, saying(SAYS.letter, card.letter.says), paperSays(card.proof, card.own), paperSays(card.proof2, card.own), card.heard.map((n) => heSaid(n, card.own)), h('div', { class: 'acts' }, read, card.own ? h('a', { class: 'link', href: '#papers' }, BUTTONS.more) : toAsk(), tell));
  const checks = h('section', { class: 'checks' }, h('h2', {}, HEADS.checks), h('ul', { class: 'steps' }, card.checks.map(checkLine)), card.first_ever ? h('p', {}, SAYS.first) : null, toLog());
  const trick = card.trick ? trickSlip(card.trick, STAMPS[card.answer], plainWords, signal) : null;
  const closed = closedRoomSlip(card);
  const [again, work] = [againSlip(card), twoAtWork(id, card)];
  // With no paper to lay beside the letter, the word about its orders lies there.
  const pair = h('div', { class: 'pair' }, letter, h('div', { class: 'slot' }, proof ?? trick, second ?? null));
  show('side', wroteSince(card), verdict, card.mine && card.might_belong ? belongs(id, card.might_belong) : null, card.look_again ? newPapers(id) : lookFor(id, card, signal), closed, pair, proof ? trick : null, acts, again, h('div', { class: 'reasons' }, words, checks), work, earlierLetters(card));
  explain(card, STAMPS[card.answer], { signal, read, quiet: () => quiet() });
  if (closed && card.work.reader.wiping) untilClean(id, card, closed, signal);
  if (again) untilOpened(id, card, again, signal);
  if (justNow) {
    screen.classList.add('fresh');
    sound('stamp', calm.matches ? 0 : 1.15);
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
  const src = goes && at(`/api/replies/${r.id}/picture?${goes.covered ?? ''}`);
  const seeAttached = () => coverLines(ask, { ...card.proof, page: goes.page }, {
    name: HEADS.attached, hint: SAYS.cover, sorry: SAYS.notCovered, covered: goes.boxes ?? [],
    keep: (boxes) => ask('PUT', `/api/replies/${r.id}`, { boxes, token: card.token }).then(() => { open(id); return true; }, (e) => e.code === 409 && (open(id, { tell: SAYS.changed }), true)),
  });
  const [letter, clipped] = await Promise.all([letterSheet(card.letter), goes && card.proof ? proofSheet({ ...card.proof, src, marks: goes.covered ? [] : card.proof.marks }, { words: false, ...(card.token && { open: BUTTONS.attached, onOpen: seeAttached }) }) : null]);
  if (signal.aborted) return;
  const body = h('div', { class: 'typed', id: 'reply-words' }, lines(r.body));
  const chase = card.state === 'chase_ready' ? h('p', { class: 'slip', role: 'status' }, SAYS.chase(card.messages.some((m) => m.class === 'stalling'))) : null;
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
  const read = soundButton(BUTTONS.read, (stopped) => readToHer({ reply_id: r.id, ...spokenIn() }, stopped), () => { note.textContent = SAYS.noVoice; });
  const usual = toPost
    ? [once(BUTTONS.posted, 'main', () => change('POST', `/api/replies/${r.id}/posted`, {}, SAYS.notDone)), button(BUTTONS.print, printIt)]
    : card.token ? [once(byPost ? BUTTONS.print : card.kept ? BUTTONS.keepIt : BUTTONS.yes, 'main', sayYes), newWords, read] : [read];
  const acts = h('div', { class: 'acts' }, usual);
  const to = byPost ? [`To: ${card.letter.sender}`] : [`To: ${r.send_to}`, h('span', {}, SAYS.fromLetter)];
  const paper = h('article', { class: 'reply' }, h('h1', {}, HEADS.reply), h('p', { class: 'to' }, to), body);
  const under = toPost ? SAYS.toPost : byPost ? SAYS.noEmail : card.kept ? SAYS.keptHere : card.inbox_at ? SAYS.goesTo : null;
  show('reply', h('div', { class: 'left' }, letter), h('div', { class: 'right' }, wroteSince(card), chase, /\bCarol\b/.test(r.body) ? h('p', { class: 'who' }, SAYS.carol) : null, h('div', { class: 'clipped' }, h('i', { class: 'clip', 'aria-hidden': 'true' }), clipped, paper), under ? h('p', { class: 'goes-to' }, under) : null, note, acts, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back)), behind);
  explain(card, null, { signal, read, quiet: () => quiet() });
}

// It has gone, and the inbox it went to is right there

function inTheInbox(mail) {
  return h('li', {}, h('h3', {}, mail.subject), h('p', { class: 'to' }, onDay(mail.at)), h('div', { class: 'typed' }, lines(mail.body)),
    mail.page ? h('img', { src: at(`/api/replies/${mail.reply_id}/picture`), alt: HEADS.attached }) : null);
}

// What the company wrote, with the words that settle it underlined.
function fromThem(m) {
  const at = m.quote ? m.body.indexOf(m.quote) : -1;
  const words = at < 0 ? lines(m.body) : h('p', {}, m.body.slice(0, at), h('mark', {}, m.quote), m.body.slice(at + m.quote.length));
  return h('li', { class: 'theirs' }, h('h3', {}, HEADS.wrote), h('p', { class: 'to' }, onDay(m.received)), h('div', { class: 'typed' }, words), m.class ? h('p', { class: 'means' }, SAYS.they[m.class]) : null);
}

function inbox(card) {
  if (!card.inbox.length && !card.messages.length && !card.inbox_at) return null;
  const post = [...card.inbox.map((m) => [m.id, inTheInbox(m)]), ...card.messages.map((m) => [m.id, fromThem(m)])].sort(([a], [b]) => a - b).map(([, el]) => el);
  return h('section', { class: 'inbox' }, h('h2', {}, HEADS.inbox), card.inbox_at && !card.kept ? h('p', { class: 'to' }, card.inbox_at) : null, post.length ? h('ul', {}, post) : h('p', {}, SAYS.emptyInbox));
}

// The visitor answers for the company, or lets the two weeks go by.
let expected = { id: 0, until: 0 };
function playing(id, card) {
  if (!card.plays.length && !card.later) return null;
  const tell = h('p', { role: 'status' });
  const sorry = () => { tell.textContent = SAYS.notPlayed; };
  const all = () => played.querySelectorAll('button');
  const later = doing(BUTTONS.later, 'plain', sorry, async () => {
    tell.textContent = SAYS.running;
    await ask('POST', `/api/cases/${id}/later`);
    await open(id, { justNow: true });
  });
  const play = (what) => doing(BUTTONS[what], 'plain', sorry, async () => {
    for (const b of all()) b.disabled = true;
    try {
      await ask('POST', `/api/cases/${id}/company`, { what });
      if (what !== 'ignore') expected = { id, until: Date.now() + 60_000 };
      tell.textContent = what === 'ignore' ? SAYS.ignored : SAYS.posting;
    } finally {
      for (const b of all()) b.disabled = false;
    }
    if (what !== 'ignore') return listen(id, card, here.signal, tell);
    later.className = 'main';
    later.focus();
  });
  const played = h('section', { class: 'play' }, h('h2', {}, HEADS.play), h('p', {}, card.kept ? SAYS.playKept : SAYS.play), h('div', { class: 'acts' }, card.plays.map(play)), tell,
    card.later ? h('div', { class: 'acts late' }, later, h('span', {}, SAYS.early)) : null);
  return played;
}

// Looks for an answer while the page is open: often when one is on its way, now and then when not, and not for ever.
let listening = 0;
async function listen(id, card, signal, tell) {
  const mine = ++listening;
  const since = Date.now();
  const seen = (c) => JSON.stringify([c.state, c.late, c.inbox.length, c.messages.map((m) => [m.id, m.class])]);
  while (Date.now() - since < 600_000) {
    const soon = () => expected.id === id && Date.now() < expected.until;
    const often = soon();
    await new Promise((ok) => setTimeout(ok, often ? 3000 : 60_000));
    if (signal.aborted || mine !== listening) return;
    if (document.hidden) continue;
    const now = await call('GET', `/api/cases/${id}`, '').then((r) => r.json(), () => null);
    if (signal.aborted || mine !== listening) return;
    // A mail that has come but is not read yet is worth another moment.
    if (now && seen(now) !== seen(card) && !(often && now.messages.some((m) => !m.class))) {
      expected = { id: 0, until: 0 };
      return open(id, { landed: true });
    }
    if (often && !soon() && tell) tell.textContent = SAYS.slowPost;
  }
}

// They wrote back and did not answer. She can have the next letter now, or ask them herself.
function whatNext(id, card) {
  if (!card.next) return null;
  const tell = h('p', { role: 'alert' });
  return h('section', { class: 'slip next' }, h('p', {}, SAYS.they.stalling), h('p', {}, SAYS.next[card.next]), h('p', {}, SAYS.nextCheck),
    card.next === 'write' ? h('div', { class: 'acts' }, doing(BUTTONS.write, 'main', (words) => { tell.textContent = words; }, async () => {
      await ask('POST', `/api/cases/${id}/write`);
      await open(id, { justNow: true });
    })) : null, tell);
}

function sent(id, card, justNow, signal) {
  const [head, words] = SAYS[card.late ?? (!card.kept ? 'sent' : card.reply.how === 'mail' ? 'kept' : 'posted')];
  const envelope = h('div', { class: 'post-out', 'aria-hidden': 'true' }, h('div', { class: 'folded' }), h('div', { class: 'env' }, h('p', {}, card.reply.how === 'print' ? card.letter.sender : card.reply.send_to.split(/(?<=@)/).flatMap((part) => [part, h('wbr')])), h('div', { class: 'post' })));
  show('sent',
    wroteSince(card), h('div', { class: 'gone' }, envelope, h('h1', { role: 'status' }, head), h('p', { class: 'line' }, words), whatNext(id, card), playing(id, card), h('div', { class: 'acts' }, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back), toPile(), toLog(), toMat())),
    card.reply.how === 'mail' || card.messages.length ? inbox(card) : null);
  screen.classList.toggle('fresh', justNow && !card.late);
  if (justNow && !card.late) sound('slide', calm.matches ? 0 : .7);
  listen(id, card, signal);
}

// Once it is over, one thing he left behind that is not about money. It says what it is, and it is easy to leave.
function keepsake(id, { paper_id, date, says }, own) {
  const tell = h('p', { role: 'status' });
  const play = soundButton(BUTTONS.playIt, () => { player.src = at(`/api/papers/${paper_id}/sound`); return player.play(); }, () => { tell.textContent = SAYS.noSound; });
  const slip = h('section', { class: 'keepsake' }, h('p', { class: 'small' }, own ? SAYS.hisVoice : SAYS.voiceBy), h('p', {}, about(own).keepsake(day(date))), h('p', { class: 'typed' }, `“${says}”`),
    h('div', { class: 'acts' }, play, button(BUTTONS.notNow, () => { quiet(); slip.remove(); screen.focus({ preventScroll: true }); ask('POST', `/api/cases/${id}/not-now`).catch(() => {}); }, 'link')), tell);
  return slip;
}

// How it came out: they said nothing is owed, they said no, or nobody ever answered

function ending(id, card, signal) {
  const last = card.messages.findLast((m) => m.class === (card.state === 'closed' ? 'answered' : 'refused'));
  const [head, words] = card.state === 'closed' ? (last ? about(card.own).settled : SAYS.dealt) : last ? [SAYS.refusedBefore] : SAYS.noAnswer;
  const acts = h('div', { class: 'acts' }, card.state === 'needs_you' && card.mine ? dealtButton(id, 'main', () => acts, [toPile(), toMat()]) : null, h('a', { class: 'link', href: `#letter/${id}` }, BUTTONS.back), toPile(), toMat());
  show('ending', wroteSince(card), h('div', { class: 'gone' }, h('h1', { role: 'status' }, head), words ? h('p', { class: 'line' }, words) : null, last ? h('ul', { class: 'answer' }, fromThem(last)) : null, acts), inbox(card), earlierLetters(card));
  const bring = (c) => c?.keepsake && acts.before(keepsake(id, c.keepsake, card.own));
  bring(card);
  // It never comes in the first minute, so she is asked for it again when that is over.
  if (card.keepsake_in) setTimeout(() => !signal.aborted && call('GET', `/api/cases/${id}`, '').then((r) => r.json()).then((c) => !signal.aborted && bring(c), () => {}), card.keepsake_in * 1000);
}

// The pile: every letter, newest on top

function inPile([card, ...earlier], mine) {
  const acts = h('div', { class: 'acts' }, h('a', { class: 'plain', href: `#letter/${card.id}${waitsAt(card.state)}`, 'aria-label': `${BUTTONS.open}: ${card.sender ?? HEADS.letter}` }, BUTTONS.open),
    mine && ['judged', 'needs_you'].includes(card.state) ? dealtButton(card.id, 'link', () => acts) : null);
  return h('li', { class: card.state === 'closed' ? 'over' : null }, h('h3', {}, card.sender ?? HEADS.letter), h('p', { class: 'to' }, [card.amount && `$${card.amount}`, SAYS.came(onDay(card.received))].filter(Boolean).join('. ')),
    card.answer ? h('p', { class: `small-stamp ${card.answer}` }, STAMPS[card.answer]) : null, h('p', {}, whereItIs(card)),
    acts, earlier.length ? h('div', { class: 'before' }, h('p', {}, SAYS.times(earlier.length + 1)), earlier.map((l) => h('p', {}, `${whichLetter(l)}. ${l.answer ? SAYS.answered(STAMPS[l.answer]) : SAYS.noAnswerYet} ${whereItIs(l)} `, h('a', { class: 'link', href: `#letter/${l.id}${waitsAt(l.state)}` }, BUTTONS.earlier)))) : null);
}

// Letters about one matter lie together, the newest on top.
function together(cards) {
  const matters = new Map();
  for (const c of cards) matters.set(c.matter, [...(matters.get(c.matter) ?? []), c]);
  return [...matters.values()];
}

async function pile() {
  const { signal } = here;
  try {
    const { cases, lasting } = await (await ask('GET', '/api/cases')).json();
    if (signal.aborted) return;
    const stack = (cards, mine) => h('ul', { class: 'stack' }, together(cards).map((some) => inPile(some, mine)));
    show('pile', h('h1', {}, HEADS.stack), cases.length ? stack(cases, true) : h('p', { class: 'line' }, SAYS.noLetters),
      lasting.length ? h('section', {}, h('h2', {}, HEADS.lasting), h('p', { class: 'line' }, SAYS.lasting), stack(lasting, false)) : null, h('div', { class: 'acts' }, toAsk(), toLog(), toDiary(), toMat()));
    screen.focus({ preventScroll: true });
  } catch (e) {
    if (!signal.aborted) failed(plainWords(e), button(BUTTONS.again, () => route(), 'main'));
  }
}

// Her own question, typed or spoken

const MOST_SECONDS = 55;
async function record(signal, onStop) {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  const off = () => mic.getTracks().forEach((t) => t.stop());
  if (signal.aborted) return off();
  const recorder = new MediaRecorder(mic, { audioBitsPerSecond: 32_000 });
  const parts = [];
  const stop = () => recorder.state !== 'inactive' && recorder.stop();
  const timer = setTimeout(stop, MOST_SECONDS * 1000);
  signal.addEventListener('abort', stop);
  recorder.addEventListener('dataavailable', (e) => parts.push(e.data));
  recorder.addEventListener('stop', () => { clearTimeout(timer); off(); if (!signal.aborted) onStop(new Blob(parts, { type: recorder.mimeType })); });
  recorder.start();
  return stop;
}

function question() {
  const { signal } = here;
  const box = h('textarea', { id: 'question', rows: 2, maxlength: 400 });
  const tell = h('p', { class: 'tell', role: 'status' });
  const found = h('div', { class: 'answers' });
  let asked = 0;
  const look = async () => {
    const words = box.value.trim();
    if (!words) return box.focus();
    const mine = ++asked;
    const old = () => signal.aborted || mine !== asked;
    tell.textContent = `${HEADS.dig}.`;
    try {
      const { papers, only_bill } = await (await ask('POST', '/api/questions', { words })).json();
      const laid = await Promise.all(papers.map((p) => (p.voice ? h('figure', { class: 'sheet proof' }, h('figcaption', {}, h('strong', { class: 'file' }, p.name)), heSaid(p)) : proofSheet(p).then((s) => (s.append(paperSays(p)), s)))));
      if (old()) return;
      tell.textContent = laid.length ? SAYS.closest(words, laid.length) : SAYS.nothingFound;
      if (only_bill) laid[0].append(h('p', { class: 'plainly' }, SAYS.onlyBill));
      found.replaceChildren(...laid);
      tell.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    } catch (e) {
      if (!old()) tell.textContent = e.code === 404 ? SAYS.gone : SAYS.notShown;
    }
  };
  let stop = null;
  const written = async (sound) => {
    stop = null;
    aloud.textContent = BUTTONS.aloud;
    aloud.disabled = true;
    tell.textContent = '';
    try {
      const { words } = await (await ask('POST', '/api/speech/ask', sound)).json();
      if (signal.aborted) return;
      box.value = words;
      tell.textContent = SAYS.written;
      box.focus();
    } catch (e) {
      if (!signal.aborted) tell.textContent = e.code === 400 || e.code === 413 ? SAYS.unheard : e.code === 404 ? SAYS.gone : SAYS.noEar;
    }
    aloud.disabled = false;
  };
  const aloud = button(BUTTONS.aloud, async () => {
    if (stop) return stop();
    quiet();
    aloud.disabled = true;
    try {
      stop = await record(signal, written);
      aloud.textContent = BUTTONS.spoken;
      tell.textContent = SAYS.recording;
    } catch {
      tell.textContent = SAYS.noMic;
      box.focus();
    }
    aloud.disabled = false;
  });
  const examples = h('ul', { class: 'examples' }, SAYS.examples.map((words) => h('li', {}, button(words, () => { box.value = words; look(); }, 'link'))));
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); look(); } });
  show('ask', h('section', { class: 'slip question' }, h('h1', {}, HEADS.ask), h('p', {}, SAYS.asking), h('label', { for: 'question' }, SAYS.question), box,
    h('div', { class: 'acts' }, button(BUTTONS.look, look, 'main'), aloud), h('p', { class: 'small' }, SAYS.soundGoes), examples), tell, found, h('div', { class: 'acts' }, toPile(), toMat()));
  screen.focus({ preventScroll: true });
}

// Everything it did, in the words anyone may read

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
async function log(onlyChecks = false) {
  const { signal } = here;
  try {
    const { lines: all } = await (await ask('GET', `/api/log${onlyChecks ? '?checks=1' : ''}`)).json();
    if (signal.aborted) return;
    const days = new Map();
    // The same thing done several times over is one line with a count.
    const same = (a, b) => a && a.kind === b.kind && a.case_id === b.case_id && a.text === b.text && onDay(a.at) === onDay(b.at);
    const lines = [];
    for (const l of all) same(lines.at(-1), l) ? lines.at(-1).times++ : lines.push({ ...l, times: 1 });
    for (const l of lines) days.set(onDay(l.at), [...(days.get(onDay(l.at)) ?? []), l]);
    const row = (l) => h('li', { class: `did-${l.kind}` }, h('time', { datetime: new Date(l.at).toISOString() }, clock(l.at)), h('p', {}, l.case_id ? h('b', {}, l.company ?? SAYS.visitor(l.case_id)) : null, ' ', logWords(l), l.times > 1 ? ` (${l.times} times)` : null));
    const other = button(onlyChecks ? BUTTONS.everything : BUTTONS.onlyChecks, async () => { await log(!onlyChecks); document.querySelector('.did .plain')?.focus(); });
    show('log', h('section', { class: 'did' }, h('h1', {}, HEADS.log), h('p', {}, SAYS.log), other,
      all.length ? [...days].flatMap(([on, some]) => [h('h2', {}, on), h('ol', {}, some.map(row))]) : h('p', {}, SAYS.noLog)), h('div', { class: 'acts' }, toPile(), toMat()));
    screen.focus({ preventScroll: true });
  } catch (e) {
    if (!signal.aborted) failed(plainWords(e), button(BUTTONS.again, () => route(), 'main'));
  }
}

async function diary() {
  const { signal } = here;
  try {
    const { wakes } = await (await ask('GET', '/api/diary')).json();
    if (signal.aborted) return;
    const days = new Map();
    for (const w of wakes) days.set(onDay(w.at), [...(days.get(onDay(w.at)) ?? []), w]);
    const row = (w) => {
      const { head, did } = diaryWords(w);
      return h('li', {}, h('time', { datetime: new Date(w.at).toISOString() }, clock(w.at)), h('div', {}, h('b', {}, head), did.map((words) => h('p', {}, words))));
    };
    // A waking with nothing to tell and no reason written down is only counted.
    const day = ([on, some]) => {
      const told = some.filter((w) => w.why || w.did.length);
      return [h('h2', {}, on), told.length ? h('ol', {}, told.map(row)) : null, told.length < some.length ? h('p', { class: 'also' }, wokeToo(some.length - told.length)) : null];
    };
    show('diary', h('section', { class: 'did' }, h('h1', {}, HEADS.diary), h('p', {}, SAYS.diary), wakes.length ? [...days].flatMap(day) : h('p', {}, SAYS.noLog)), h('div', { class: 'acts' }, toPile(), toLog(), toMat()));
    screen.focus({ preventScroll: true });
  } catch (e) {
    if (!signal.aborted) failed(plainWords(e), button(BUTTONS.again, () => route(), 'main'));
  }
}

// Finding the way

async function open(id, { justNow = false, landed = false, tell, after } = {}) {
  const signal = here.signal;
  const wantsReply = /\/reply$/.test(location.hash);
  try {
    const card = await (await ask('GET', `/api/cases/${id}`)).json();
    if (signal.aborted) return;
    onMagnet(card.recorded, card.ours);
    unjudged = !card.answer && card.earlier.length ? card : null;
    const wentOut = card.inbox.length || card.messages.length || card.reply?.posted_at;
    if (!card.answer || card.state === 'digging' || (card.mine && card.to_read && !justNow)) await dig(id, card, signal);
    else if (wantsReply && card.reply && (card.state === 'waiting' || ['late', 'unsure'].includes(card.late))) sent(id, card, justNow, signal);
    else if (wantsReply && wentOut && ['needs_you', 'closed'].includes(card.state)) ending(id, card, signal);
    else if (wantsReply && card.state === 'chase_ready' && !card.mine && card.inbox.length) silent(id, card, signal);
    else if (wantsReply && card.reply) await reply(id, card, signal, tell);
    else await sideBySide(id, card, justNow, signal);
    if (signal.aborted) return;
    screen.focus({ preventScroll: true });
    if (landed) document.querySelector('.theirs:last-child, .answer')?.scrollIntoView({ block: 'center' });
    after?.();
  } catch (e) {
    // She may have said yes already, so this must not claim that nothing was sent.
    if (!signal.aborted) failed(wantsReply && !(e instanceof Refused) ? SAYS.notShown : plainWords(e), e.code === 404 ? null : button(BUTTONS.again, () => route(), 'main'));
  }
}

function route() {
  here.abort();
  here = new AbortController();
  unjudged = null;
  said.textContent = '';
  onMagnet(null);
  const id = /^#letter\/(\d{1,12})(?:\/reply)?$/.exec(location.hash)?.[1];
  if (id) open(Number(id));
  else if (recorded) mat();
  else if (location.hash === '#pile') pile();
  else if (location.hash === '#ask') question();
  else if (location.hash === '#log') log();
  else if (location.hash === '#diary') diary();
  else if (location.hash === '#own') ownLetter(forOwn());
  else if (location.hash === '#papers') hisPapers(forOwn());
  else if (theirs) ownMat();
  else mat();
  lookWhatIsHeld();
}
const forOwn = () => ({ show, failed, plainWords, toMat, signal: here.signal, again: route });
startHolding(() => here.abort(), route, () => {
  history.replaceState(null, '', '#removed');
  show('removed', h('section', { class: 'note' }, h('h1', { role: 'status' }, SAYS.removed), h('div', { class: 'acts' }, toMat())));
});

addEventListener('hashchange', route);
route();
