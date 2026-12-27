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
  const img = h('img', { src: `/api/papers/${paper.paper_id}/pages/${page}?picture=1`, alt, decoding: 'async' });
  const photo = h('div', { class: 'photo' }, img, marks.map((m, i) => {
    const line = h('i', { class: 'mark' });
    Object.assign(line.style, { left: pct((m[0] - l) / (r - l)), top: pct((m[1] - t) / (b - t)), width: pct((m[2] - m[0]) / (r - l)), height: pct((m[3] - m[1]) / (b - t)), animationDelay: `${i * 160}ms` });
    return line;
  }));
  Object.assign(img.style, { width: pct(1 / (r - l)), left: pct(-l / (r - l)) });
  const shape = () => {
    const ratio = img.naturalWidth / img.naturalHeight;
    if (!ratio) return;
    photo.style.aspectRatio = String(((r - l) / (b - t)) * ratio);
    img.style.top = pct(-t / (b - t));
    photo.dispatchEvent(new CustomEvent('shaped', { bubbles: true }));
  };
  photo.style.aspectRatio = String(((r - l) / (b - t)) * 0.707);
  img.addEventListener('load', shape);
  return photo;
}

const where = (p) => [p.folder?.replaceAll('/', ' › '), p.date && day(p.date)].filter(Boolean).join(', ');

export const loadPage = async (ask, paper, n) => (await ask('GET', `/api/papers/${paper.paper_id}/pages/${n}`)).json();

// One paper on the table: the part that matters, what it is called, and a way to see all of it with its words beside it.
export async function sheet(ask, paper, { kind, title, alt, open, reach = [0.09, 0.1], words = true }) {
  const page = await loadPage(ask, paper, paper.page);
  const more = button(open, () => whole(ask, paper), 'link');
  const label = h('figcaption', {}, title ? [h('strong', {}, title), more] : [h('strong', { class: 'file' }, paper.name), where(paper) ? h('span', {}, where(paper)) : null]);
  return h('figure', { class: `sheet ${kind}` }, label,
    page.picture ? picture(paper, paper.page, paper.marks, cropOf(page.lines, paper.marks, reach), alt) : h('p', { class: 'words typed' }, page.text),
    title ? null : more,
    words && page.picture ? wordsOf(page.text) : null);
}

export const wordsOf = (text) => h('details', {}, h('summary', {}, HEADS.read), h('p', { class: 'words' }, text));

async function whole(ask, paper) {
  const inside = h('div', { class: 'inside' });
  const box = h('dialog', { class: 'whole', 'aria-label': paper.name }, h('div', { class: 'bar' }, h('p', {}, h('strong', { class: 'file' }, paper.name), h('span', {}, where(paper))), button(BUTTONS.close, () => box.close(), 'plain')), inside);
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  for (let n = 1; n <= paper.pages && box.isConnected; n++) {
    const page = await loadPage(ask, paper, n);
    inside.append(h('div', { class: 'leaf' }, page.picture ? picture(paper, n, n === paper.page ? paper.marks : [], [0, 0, 1, 1], `${paper.name}, page ${n}`) : null, h('div', {}, h('h2', {}, paper.pages > 1 ? `Page ${n} of ${paper.pages}` : HEADS.read), h('p', { class: 'words' }, page.text))));
  }
}

// A pencil line from the words in the letter to the words in his paper.
export function pencil(pair) {
  const from = pair.querySelector('.letter .mark');
  const to = pair.querySelector('.proof .mark');
  pair.querySelector('svg.pencil')?.remove();
  if (!from || !to || !matchMedia('(min-width: 60rem)').matches) return;
  const [p, a, b] = [pair, from, to].map((el) => el.getBoundingClientRect());
  const x1 = a.right - p.left + 4, y1 = a.bottom - p.top - 1, x2 = b.left - p.left - 4, y2 = b.bottom - p.top - 1;
  if (x2 - x1 < 20) return;
  const mid = (x1 + x2) / 2;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pencil');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', `M${x1} ${y1} C${mid - 30} ${y1 + 26}, ${mid + 6} ${y2 - 34}, ${x2} ${y2}`);
  path.setAttribute('pathLength', '1');
  svg.append(path);
  pair.append(svg);
}
