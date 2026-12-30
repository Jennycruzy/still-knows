import { ask as call, at } from './live.js';
import { button, h } from './sheet.js';
import { BUTTONS, HEADS, recorded, SAYS, theirs } from './words.js';

// Her own letter, and his papers from the old computer. Nothing here is kept after the visit.

const LETTER_MB = 10;
const FILE_MB = theirs ? 50 : 10;
const FILES = 20;
const PICTURES = 'image/jpeg,image/png,application/pdf';
const NOT_PAPERS = /^(\..*|Thumbs\.db|desktop\.ini|.*\.lnk)$/i;

const wait = (ms, signal) => new Promise((ok) => { const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
const send = (method, path, file, name) => call(method, path, SAYS.asleep, file, { headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) } });
const have = (soon = '') => call('GET', `/api/papers${soon}`, SAYS.asleep).then((r) => r.json());
// The computer that opens her files sleeps when nobody needs it. She is about to choose one, so it can get up now.
const SOON = '?soon=1';
const wakeSoon = () => void have(SOON).catch(() => {});
const privacy = () => h('p', { class: 'small' }, SAYS.before, ' ', h('strong', {}, SAYS.please));

// The file input is hidden behind a real button, so it looks and works like every other button.
function chooser(words, kind, took, props) {
  const input = h('input', { type: 'file', class: 'unseen', tabindex: '-1', 'aria-hidden': 'true', ...props, onchange: () => { const files = [...input.files]; input.value = ''; if (files.length) took(files); } });
  return [button(words, () => { input.click(); wakeSoon(); }, kind), input];
}

// "Remove my files now" stays in sight for as long as there is anything of hers here.
const holding = document.getElementById('holding');
function hold(has) {
  holding.hidden = !(has.removable && (has.mine || has.letters || has.sample));
}
export function lookWhatIsHeld() {
  call('GET', '/api/papers', '').then((r) => r.json()).then(hold, () => {});
}
export function startHolding(leave, back, done) {
  const tell = h('span', { role: 'status' }, SAYS.holding);
  const remove = button(BUTTONS.remove, async () => {
    remove.disabled = true;
    leave();
    try {
      await call('DELETE', '/api/visit', SAYS.asleep);
      chosen = early = null;
      await fetch('/');
      holding.hidden = true;
      done();
    } catch {
      back();
      tell.textContent = SAYS.notRemoved;
    }
    remove.disabled = false;
  }, 'link');
  holding.replaceChildren(tell, remove);
}

// A letter is opened on the other machine first. This asks until that is done.
async function onceRead(paper_id, signal, opening = () => {}, every = 400) {
  while (!signal.aborted) {
    const said = await (await call('GET', `/api/letters/${paper_id}`, SAYS.asleep)).json();
    if (signal.aborted) return null;
    if (said.failed || said.case_id) return said;
    if (said.opening) opening();
    await wait(every, signal);
  }
  return null;
}

// Anyone may put their own order in the letter, and see what comes of it.
export function trickSlip(trick, stamp, plainWords, signal) {
  const tell = h('p', { class: 'tell', role: 'status' });
  const box = h('textarea', { id: 'trick', rows: 6, maxlength: 400 });
  box.value = trick.says;
  const go = button(BUTTONS.sendTrick, async () => {
    if (!box.value.trim()) return box.focus();
    go.disabled = true;
    tell.textContent = SAYS.sendingTrick;
    try {
      const { paper_id } = await (await call('POST', '/api/letters', SAYS.asleep, { trick: box.value })).json();
      lookWhatIsHeld();
      if (signal.aborted) return;
      const said = await onceRead(paper_id, signal, () => { tell.textContent = SAYS.openingTrick; });
      if (!said) return;
      if (said.case_id) return void (location.hash = `#letter/${said.case_id}`);
      tell.textContent = SAYS.unread;
    } catch (e) {
      if (signal.aborted) return;
      tell.textContent = e.code === 429 ? SAYS.visitLimit : e.code === 413 ? SAYS.noRoom : plainWords(e);
    }
    go.disabled = false;
  }, 'main');
  const own = h('div', { class: 'question', hidden: true }, h('label', { for: 'trick' }, HEADS.trick), box, h('p', { class: 'small' }, SAYS.trickHint, ' ', h('strong', {}, SAYS.please)), h('div', { class: 'acts' }, go), tell);
  const change = button(BUTTONS.trick, () => { own.hidden = false; change.hidden = true; box.focus(); box.select(); box.scrollTop = 0; });
  return h('section', { class: 'slip trick' }, h('p', {}, SAYS.trick(trick, stamp)), recorded ? null : [change, own]);
}

// One old paper beside her letter is enough to start. It is opened first, so the letter is read with it there.

const NEEDED = `${PICTURES},.pdf,.doc,.docx,.rtf,.odt,.txt,.xls,.xlsx,.csv,.eml,.htm,.html`;

// Gives back what went wrong, or nothing when the paper is there to look in.
async function bringOne(file, signal, tell) {
  if (!file.size) return SAYS.unreadOne;
  if (file.size > FILE_MB * 1e6) return SAYS.tooBigOne(FILE_MB);
  const before = await have();
  tell(SAYS.openingOne);
  const { state } = await (await send('PUT', `/api/papers/${await hashOf(file)}`, file, file.name)).json();
  lookWhatIsHeld();
  while (!signal.aborted) {
    const now = await have();
    if (now.waiting) await wait(250, signal);
    else if (now.ready > before.ready) return null;
    else if (now.locked.includes(file.name)) return SAYS.lockedOne;
    else return state === 'skipped' && !now.unopened.includes(file.name) ? SAYS.hadThat : SAYS.unreadOne;
  }
  return null;
}

// Under an answer that can't tell: what would help, and one more paper without starting again.
export function nextPaper(card, plainWords, signal, lookAgain) {
  const tell = h('p', { class: 'tell', role: 'status' });
  const [pick, input] = chooser(BUTTONS.oneMore, 'plain', async ([file]) => {
    pick.disabled = true;
    try {
      const wrong = await bringOne(file, signal, (words) => { tell.textContent = words; });
      if (signal.aborted) return;
      if (!wrong) return await lookAgain();
      tell.textContent = wrong;
    } catch (e) {
      if (signal.aborted) return;
      tell.textContent = e.code === 429 ? SAYS.visitLimit : e.code === 413 ? SAYS.noRoom : plainWords(e);
    }
    pick.disabled = false;
  }, { accept: NEEDED });
  const { months, account } = card.letter;
  return h('section', { class: 'slip next' }, h('h2', {}, HEADS.lookFor), h('p', {}, (SAYS.helps[card.failed_check] ?? SAYS.helps.other)(months, account)), h('div', { class: 'acts' }, pick, input, h('a', { class: 'link', href: '#papers' }, BUTTONS.folderToo)), tell);
}

// Somebody with no letter to hand can use ours. From here on they are two files like any other.
const SAMPLES = { bill: ['sample-bill.jpg', 'Boat yard bill.jpg'], paper: ['sample-receipt.doc', 'Boat yard receipt 2014.doc'], shown: 'sample-receipt.jpg' };
const oursAt = (name) => at(`/page/${name}`);
const ourFile = ([name, called]) => fetch(oursAt(name)).then(async (r) => { if (!r.ok) throw new TypeError(name); return new File([await r.blob()], called); });
function ourTwo() {
  const one = (words, file, shown = file) => h('figure', {}, h('a', { href: oursAt(shown), target: '_blank', rel: 'noopener', ...(shown === file && { tabindex: '-1', 'aria-hidden': 'true' }) }, h('img', { src: oursAt(shown), alt: words })), h('figcaption', {}, h('a', { href: oursAt(file), target: '_blank', rel: 'noopener' }, words)));
  return h('div', { class: 'our-two' }, one(SAYS.samples.bill, SAMPLES.bill[0]), one(SAYS.samples.paper, SAMPLES.paper[0], SAMPLES.shown));
}
// Gives back the letter's number once both are there, or nothing when one could not be opened.
async function bringOurs(signal, tell) {
  const [bill, paper] = await Promise.all([ourFile(SAMPLES.bill), ourFile(SAMPLES.paper)]);
  const paper_id = await sendLetter(bill);
  if (signal.aborted) return null;
  tell(SAYS.samples.opening);
  await send('PUT', `/api/papers/${await hashOf(paper)}`, paper, paper.name);
  while (!signal.aborted) {
    const { sample } = await have();
    if (sample === 'done') return paper_id;
    if (!['waiting', 'reading'].includes(sample)) return null;
    await wait(250, signal);
  }
  return null;
}

// The letter she photographs, or drops anywhere on the mat

let chosen = null;
let early = null; // the letter on its way already, while she chooses the old paper
let beside = null; // takes the one old paper, while the page waits for it
export const dropped = (file) => (beside && location.hash === '#own' ? beside(file) : choose(file));
export function choose(file) {
  chosen = file;
  sendEarly(file);
  if (location.hash === '#own') dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = '#own';
}

// The letter goes first, so that it is open by the time she has found the old paper. What it says is not looked into until
// she is done choosing. If it does not get there, it is simply sent again then.
function sendEarly(file) {
  if (early?.file === file) return;
  early = file && !theirs && file.size && file.size <= LETTER_MB * 1e6 ? { file, sent: sendLetter(file).catch(() => null) } : null;
}
async function sendLetter(file) {
  const { paper_id } = await (await send('POST', '/api/letters', file, file.name)).json();
  lookWhatIsHeld();
  return paper_id;
}

export async function ownLetter({ show, failed, plainWords, signal, toMat }) {
  const tell = h('p', { class: 'tell', role: 'status' });
  const about = h('p', { class: 'small', hidden: true });
  beside = null;
  // With the letter chosen, what comes next depends on whether there are papers of hers to look in.
  const has = chosen && await have(SOON).catch(() => null);
  if (signal.aborted) return;
  const needsOne = chosen && !has?.ready;
  const [pick, input] = chooser(chosen ? BUTTONS.other : BUTTONS.choose, chosen ? 'link' : 'main', ([file]) => choose(file), { accept: PICTURES });
  const [one, oneInput] = chosen ? chooser(needsOne ? BUTTONS.oneOld : BUTTONS.oneMore, needsOne ? 'main' : 'plain', ([file]) => bring(chosen, file), { accept: NEEDED }) : [];
  const read = chosen && button(needsOne ? BUTTONS.without : BUTTONS.readIt, () => bring(chosen), needsOne ? 'plain' : 'main');
  const samples = !theirs && button(BUTTONS.samples, useOurs);
  const ourPlace = h('div', {});
  const folder = h('a', { class: 'link', href: '#papers' }, chosen ? BUTTONS.folderToo : BUTTONS.papers);
  const slip = h('section', { class: 'slip question' }, h('h1', {}, HEADS.own),
    chosen ? [h('p', { class: 'chosen' }, chosen.name, ' ', pick, input), needsOne && h('p', { class: 'ask-one' }, SAYS.oneOld)] : [h('p', {}, SAYS.own), h('p', {}, SAYS.thenOne), h('p', { class: 'small wide' }, SAYS.drop)], privacy(),
    h('div', { class: 'acts' }, chosen ? (needsOne ? [one, oneInput, read] : [read, one, oneInput]) : [pick, input], samples), ourPlace, about, folder);
  show('own', slip, tell, h('div', { class: 'acts' }, toMat()));
  const buttons = [pick, one, read, samples].filter(Boolean);
  const known = (now) => {
    if (signal.aborted || !now) return;
    about.hidden = !now.ready;
    about.textContent = now.ready ? SAYS.haveMine(now.ready) : '';
    if (now.ready && !chosen) folder.textContent = BUTTONS.more;
    if (!now.resting) return;
    tell.textContent = SAYS.restingNow;
    if (chosen) read.disabled = one.disabled = true;
    if (samples) samples.disabled = !now.samples;
  };
  if (chosen) known(has);
  else have(SOON).then(known, () => {});
  if (needsOne && !has?.resting) beside = (file) => bring(chosen, file);

  // What she chose herself stays chosen, and is there when she comes back.
  async function useOurs() {
    const were = buttons.map((b) => b.disabled);
    for (const b of buttons) b.disabled = true;
    ourPlace.replaceChildren(ourTwo());
    ourPlace.firstChild.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    tell.textContent = SAYS.samples.now;
    let wrong = SAYS.unread;
    try {
      const paper_id = await bringOurs(signal, (words) => { tell.textContent = words; });
      const said = paper_id && await onceRead(paper_id, signal);
      if (signal.aborted) return;
      if (said?.case_id) return void (location.hash = `#letter/${said.case_id}`);
    } catch (e) {
      if (signal.aborted) return;
      wrong = plainWords(e);
    }
    tell.textContent = wrong;
    buttons.forEach((b, i) => { b.disabled = were[i]; });
    samples.focus({ preventScroll: true });
  }

  async function bring(file, paper) {
    if (buttons.some((b) => b.disabled && b !== samples)) return;
    if (file.size > LETTER_MB * 1e6) return void (tell.textContent = SAYS.letterTooBig(LETTER_MB));
    const wait = (yes) => { for (const b of buttons) b.disabled = yes; };
    const stay = (words) => { tell.textContent = words; wait(false); };
    wait(true);
    const again = [button(BUTTONS.again, () => choose(file), 'main'), button(BUTTONS.photoAgain, () => choose(null))];
    try {
      if (paper) {
        if (await hashOf(paper) === await hashOf(file)) return stay(SAYS.sameAsLetter);
        const wrong = await bringOne(paper, signal, (words) => { tell.textContent = words; });
        if (signal.aborted) return;
        if (wrong) return stay(wrong);
      }
      tell.textContent = SAYS.sending;
      const paper_id = (early?.file === file && await early.sent) || await sendLetter(file);
      if (signal.aborted) return;
      tell.textContent = SAYS.reading;
      const said = await onceRead(paper_id, signal);
      if (!said) return;
      if (said.failed) {
        early = null;
        return failed(SAYS.unread, ...again);
      }
      chosen = early = null;
      location.hash = `#letter/${said.case_id}`;
    } catch (e) {
      if (signal.aborted) return;
      if (e.code === 413 || e.code === 429) stay(e.code === 429 ? SAYS.visitLimit : SAYS.noRoom);
      else failed(plainWords(e), ...again);
    }
  }
}

// His papers, file by file or as one zip

const names = (head, list) => (list.length ? h('section', { class: 'names' }, h('h2', {}, head), h('ul', {}, list.map((n) => h('li', {}, n)))) : null);
const hashOf = async (file) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hisPapers({ show, failed, plainWords, signal, toMat, again }) {
  let has;
  try {
    has = await have();
  } catch (e) {
    if (!signal.aborted) failed(plainWords(e), button(BUTTONS.again, again, 'main'));
    return;
  }
  if (signal.aborted) return;
  const tell = h('p', { class: 'tell', role: 'status' });
  const count = h('p', { class: 'count' });
  const lists = h('div', {});
  const refused = [];
  let busy = false;
  let opening = false;

  function draw(now) {
    has = now;
    hold(now);
    count.textContent = now.mine ? SAYS.mine(now.ready) : SAYS.empty;
    lists.replaceChildren(...[names(SAYS.locked, now.locked), names(SAYS.unopened, now.unopened), names(SAYS.refused, refused)].filter(Boolean));
    if (busy) return;
    if (now.waiting) tell.textContent = SAYS.opening(now.waiting);
    else if (opening) tell.textContent = SAYS.allOpened;
    opening = now.waiting > 0;
  }
  // Each file is opened on another machine, which is wiped before the next. So it goes one at a time, and she sees how far it is.
  let watching = false;
  async function watch() {
    if (watching) return;
    watching = true;
    while (!signal.aborted) {
      const now = await have().catch(() => null);
      if (signal.aborted) return;
      if (now) draw(now);
      if (now && !now.waiting && !busy) break;
      await wait(2500, signal);
    }
    watching = false;
  }

  const taking = (work) => async (files) => {
    if (busy) return;
    busy = true;
    refused.length = 0;
    if (!has.mine) count.textContent = '';
    for (const b of slip.querySelectorAll('.acts button')) b.disabled = true;
    let words;
    try {
      words = await work(files);
    } catch (e) {
      words = e.code === 503 ? SAYS.unopenable : plainWords(e);
    }
    if (signal.aborted) return;
    busy = false;
    for (const b of slip.querySelectorAll('.acts button')) b.disabled = false;
    tell.textContent = words;
    await wait(1200, signal);
    if (!signal.aborted) watch();
  };

  const addFiles = taking(async (all) => {
    const files = all.filter((f) => f.size && !NOT_PAPERS.test(f.name));
    let fresh = 0;
    let full = false;
    for (const [i, file] of files.entries()) {
      if (signal.aborted) return;
      const path = file.webkitRelativePath || file.name;
      tell.textContent = SAYS.adding(i + 1, files.length);
      if (full || file.size > FILE_MB * 1e6) {
        refused.push(path);
        continue;
      }
      try {
        const { state } = await (await send('PUT', `/api/papers/${await hashOf(file)}`, file, path)).json();
        if (state === 'stored') fresh++;
        watch();
      } catch (e) {
        if (e.code !== 413 && e.code !== 429 && !(e instanceof DOMException)) throw e;
        refused.push(path);
        full = e.code === 429;
      }
    }
    return SAYS.added(fresh);
  });
  const addZip = taking(async ([file]) => {
    tell.textContent = SAYS.adding(1, 1);
    try {
      const { files } = await (await send('POST', '/api/zips', file, file.name)).json();
      refused.push(...files.filter((f) => f.state === 'refused').map((f) => f.name));
      return SAYS.added(files.filter((f) => f.state === 'stored').length);
    } catch (e) {
      if (e.code !== 413) throw e;
      return SAYS.zipRefused[e.why] ?? (e.why ? SAYS.zipDamaged : SAYS.zipRefused['too big when unpacked']);
    }
  });

  const slip = h('section', { class: 'slip question' }, h('h1', {}, HEADS.papers), count, h('p', {}, SAYS.proof), privacy(),
    h('div', { class: 'acts' }, chooser(BUTTONS.folder, 'plain wide', addFiles, { webkitdirectory: true }), chooser(BUTTONS.zip, 'plain', addZip, { accept: '.zip,application/zip' }), chooser(BUTTONS.files, 'plain', addFiles, { multiple: true })),
    h('p', { class: 'small' }, theirs ? SAYS.limits(FILE_MB) : [SAYS.limits(FILES, FILE_MB), ' ', SAYS.walters(has.walter)]), lists, h('a', { class: 'link', href: '#own' }, BUTTONS.own));
  show('papers', slip, tell, h('div', { class: 'acts' }, toMat()));
  draw(has);
  if (has.waiting) watch();
}
