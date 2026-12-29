import { at } from './live.js';
import { BUTTONS, HEADS, day } from './words.js';

// Makes parts of the page. Words are only ever set as text, so nothing in a letter can become part of the page.

export function h(tag, props = {}, ...inside) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...inside.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

export const button = (words, onclick, kind = 'plain') => h('button', { type: 'button', class: kind, onclick }, words);

const pct = (n) => `${Math.round(n * 1e4) / 100}%`;

// The part of the page worth looking at: the lines that matter and a little around them, or all the writing.
function cropOf(boxes, marks, reach) {
  const written = boxes.filter(Boolean);
  if (!written.length) return [0, 0, 1, 1];
  const all = [Math.min(...written.map((b) => b[0])), Math.min(...written.map((b) => b[1])), Math.max(...written.map((b) => b[2])), Math.max(...written.map((b) => b[3]))];
  const edge = 0.012;
  // Whole lines only, so no line is cut in half.
  const above = (y) => Math.min(...written.filter((b) => (b[1] + b[3]) / 2 >= y).map((b) => b[1])) - edge;
  const below = (y) => Math.max(...written.filter((b) => (b[1] + b[3]) / 2 <= y).map((b) => b[3])) + edge;
  const top = Math.max(0, marks.length ? above(Math.min(...marks.map((m) => m[1])) - reach[0]) : all[1] - edge);
  const bottom = Math.min(1, below(marks.length ? Math.max(...marks.map((m) => m[3])) + reach[1] : all[1] + 0.45));
  return [Math.max(0, all[0] - 0.035), top, Math.min(1, all[2] + 0.035), Math.max(bottom, Math.min(1, below(top + 0.12)))];
}

function picture(paper, page, marks, crop, alt) {
  const [l, t, r, b] = crop;
  const img = h('img', { src: paper.src ?? at(`/api/papers/${paper.paper_id}/pages/${page}?picture=1`), alt, decoding: 'async' });
  const photo = h('div', { class: 'photo' }, img);
  const pencilled = () => marks.map((m, i) => {
    const line = h('i', { class: i >= paper.claims ? 'mark order' : 'mark' });
    Object.assign(line.style, { left: pct((m[0] - l) / (r - l)), top: pct((m[1] - t) / (b - t)), width: pct((m[2] - m[0]) / (r - l)), height: pct((m[3] - m[1]) / (b - t)), animationDelay: `${i * 160}ms` });
    return line;
  });
  Object.assign(img.style, { width: pct(1 / (r - l)), left: pct(-l / (r - l)) });
  const shape = async () => {
    const ratio = img.naturalWidth / img.naturalHeight;
    if (!ratio) return;
    photo.style.aspectRatio = String(((r - l) / (b - t)) * ratio);
    img.style.top = pct(-t / (b - t));
    // The pencil waits for the picture: a mark is only there once the words under it can be seen, and never without them.
    await img.decode();
    const lines = pencilled();
    // On a leaning photo the pencil leans with the words, from the end where they sit lowest.
    marks.forEach((m, i) => m[4] && Object.assign(lines[i].style, { rotate: `${Math.atan(m[4] / ratio)}rad`, transformOrigin: m[4] > 0 ? 'right bottom' : 'left bottom' }));
    photo.replaceChildren(img, ...lines);
    photo.dispatchEvent(new CustomEvent('shaped', { bubbles: true }));
  };
  photo.style.aspectRatio = String(((r - l) / (b - t)) * 0.707);
  img.addEventListener('load', () => shape().catch(() => {}));
  return photo;
}

const where = (p) => [p.folder?.replaceAll('/', ' › '), p.date && day(p.date)].filter(Boolean).join(', ');

export const loadPage = async (ask, paper, n) => (await ask('GET', `/api/papers/${paper.paper_id}/pages/${n}`)).json();

// One paper on the table: the part that matters, what it is called, and a way to see all of it with its words beside it.
export async function sheet(ask, paper, { kind, title, alt, open, onOpen = () => whole(ask, paper), reach = [0.09, 0.1], words = true }) {
  const page = await loadPage(ask, paper, paper.page);
  const more = button(open, onOpen, 'link');
  const label = h('figcaption', {}, title ? [h('strong', {}, title), more] : [h('strong', { class: 'file' }, paper.name), where(paper) ? h('span', {}, where(paper)) : null]);
  return h('figure', { class: `sheet ${kind}` }, label,
    page.picture ? picture(paper, paper.page, paper.marks, cropOf(page.lines, paper.marks, reach), alt) : h('p', { class: 'words typed' }, page.text),
    title ? null : more,
    words && page.picture ? wordsOf(page.text) : null);
}

export const wordsOf = (text) => h('details', {}, h('summary', {}, HEADS.read), h('p', { class: 'words' }, text));

function bigBox(name, ...about) {
  const inside = h('div', { class: 'inside' });
  const box = h('dialog', { class: 'whole', 'aria-label': name }, h('div', { class: 'bar' }, h('p', {}, h('strong', { class: 'file' }, name), h('span', {}, about)), button(BUTTONS.close, () => box.close(), 'plain')), inside);
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return { box, inside };
}

// The one page that goes with a reply. Any line on it can be blacked out, by touching it or from the list of lines.
export async function coverLines(ask, paper, { name, hint, sorry, covered, keep }) {
  const { box, inside } = bigBox(name, paper.name);
  const page = await loadPage(ask, paper, paper.page);
  const pad = ([l, t, r, b]) => [Math.max(0, l - 0.006), Math.max(0, t - 0.003), Math.min(1, r + 0.006), Math.min(1, b + 0.003)];
  const lines = page.lines.map((b, i) => b && { box: pad(b), says: page.says[i] }).filter(Boolean);
  const on = new Set(lines.filter((l) => covered.some((c) => String(c) === String(l.box))));
  const photo = h('div', { class: 'photo coverable' }, h('img', { src: at(`/api/papers/${paper.paper_id}/pages/${paper.page}?picture=1`), alt: `${paper.name}, page ${paper.page}` }));
  const note = h('p', { role: 'status', class: 'sorry' });
  const save = button(BUTTONS.keepPage, async () => {
    save.disabled = true;
    note.textContent = '';
    if (await keep([...on].map((l) => l.box))) return box.close();
    save.disabled = false;
    note.textContent = sorry;
  }, 'main');
  const list = h('ul', { class: 'cover-list' }, lines.map((line) => {
    const patch = h('i', { 'aria-hidden': 'true', onclick: () => flip() });
    const [l, t, r, b] = line.box;
    Object.assign(patch.style, { left: pct(l), top: pct(t), width: pct(r - l), height: pct(b - t) });
    const one = h('button', { type: 'button', onclick: () => flip() }, line.says);
    const show = () => { patch.classList.toggle('on', on.has(line)); one.setAttribute('aria-pressed', String(on.has(line))); };
    const flip = () => { on.has(line) ? on.delete(line) : on.add(line); show(); };
    photo.append(patch);
    show();
    return h('li', {}, one);
  }));
  inside.append(h('div', { class: 'leaf' }, photo, h('div', {}, h('p', { class: 'hint' }, hint), list, h('div', { class: 'acts' }, save), note)));
}

async function whole(ask, paper) {
  const { box, inside } = bigBox(paper.name, where(paper));
  for (let n = 1; n <= paper.pages && box.isConnected; n++) {
    const page = await loadPage(ask, paper, n);
    inside.append(h('div', { class: 'leaf' }, page.picture ? picture(paper, n, n === paper.page ? paper.marks : [], [0, 0, 1, 1], `${paper.name}, page ${n}`) : null, h('div', {}, h('h2', {}, paper.pages > 1 ? `Page ${n} of ${paper.pages}` : HEADS.read), h('p', { class: 'words' }, page.text))));
  }
}

// The letter's own sheet leans a little, as look.css has it.
const SHEET_LEAN = (-0.6 * Math.PI) / 180;

// A pencil line from the words in the letter to the words in his paper.
export function pencil(pair) {
  const from = pair.querySelector('.letter .mark');
  const to = pair.querySelector('.proof .mark');
  pair.querySelector('svg.pencil')?.remove();
  if (!from || !to || !matchMedia('(min-width: 60rem)').matches) return;
  const [p, a, b] = [pair, from, to].map((el) => el.getBoundingClientRect());
  const x1 = a.right - p.left + 4, y1 = a.bottom - p.top - 1, x2 = b.left - p.left - 4, y2 = b.bottom - p.top - 1;
  if (x2 - x1 < 20) return;
  // It runs on under the line of words to the edge of the photo, leaning as they lean, and only then crosses over.
  const edge = Math.max(x1, from.parentElement.getBoundingClientRect().right - p.left);
  const lean = parseFloat(from.style.rotate || 0) + SHEET_LEAN;
  const ye = y1 + Math.tan(lean) * (edge - x1), half = (x2 - edge) / 2;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pencil');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', `M${x1} ${y1} L${edge} ${ye} C${edge + half} ${ye + Math.tan(lean) * half}, ${x2 - half} ${y2}, ${x2} ${y2}`);
  path.setAttribute('pathLength', '1');
  svg.append(path);
  pair.append(svg);
}
