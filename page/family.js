import { ask } from './live.js';
import { h } from './sheet.js';

// The answer in the family's own language. The page is always drawn in English first, and the stamp waits for nothing here.
// Then the words around it are changed, one piece of text at a time. The letter, his papers and the reply that is sent
// are never touched.

const NAMES = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano' };
const remember = { get: () => { try { return localStorage.getItem('language'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('language', v); } catch {} } };
let lang = Object.hasOwn(NAMES, remember.get() ?? '') ? remember.get() : 'en';
let tools = null; // our lines in the other languages, fetched when one is first chosen
const fetched = async () => (tools ??= { ...(await import('./tongue.js')), ...(await import('./tongues.js')) });

const roots = [document.getElementById('screen'), document.getElementById('said')];
const KEPT = '[translate=no], .tongues, .stamp, .typed, .words, .file, .file + span, .cover-list, textarea, .ours';
const english = new Map(); // what a changed piece of text said before
let now = null;

// What is asked of the server with a sound: the language, unless it is English.
export const spokenIn = () => (lang === 'en' ? {} : { in: lang });

function tongues() {
  return h('div', { class: 'tongues', role: 'group', 'aria-label': 'Language' }, Object.entries(NAMES).map(([code, name]) =>
    h('button', { type: 'button', lang: code, 'aria-pressed': String(code === lang), onclick: () => { lang = code; remember.set(code); now?.draw(); } }, name)));
}

function put(node) {
  if (!node.data.trim() || english.has(node) || node.parentElement?.closest(KEPT)) return;
  const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(node.data);
  const parts = tools.turn(words, lang, now.said);
  if (parts.every((p) => p.to === null)) return;
  english.set(node, node.data);
  node.data = `${before}${tools.joined(parts)}${after}`;
  if (tools.wholly(parts)) node.parentElement.lang = lang;
}

function over(root) {
  if (root.nodeType === Node.TEXT_NODE) return put(root);
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = [];
  while (walk.nextNode()) found.push(walk.currentNode);
  for (const node of found) put(node);
}

function back() {
  for (const [node, words] of english) {
    node.data = words;
    node.parentElement?.removeAttribute('lang');
  }
  english.clear();
  for (const el of document.querySelectorAll('.ours')) el.remove();
}

// What comes later: a button that changes its words, a slip, or a page opened large in a box of its own.
const watch = new MutationObserver((all) => {
  for (const { target, addedNodes } of all) for (const n of addedNodes) {
    if (!n.isConnected || (target === document.body && n.nodeName !== 'DIALOG')) continue;
    if (target === document.body) watch.observe(n, { childList: true, subtree: true });
    over(n);
  }
});

const only = (what) => tools.ONLY[what][{ es: 1, fr: 2, de: 3, it: 4 }[lang]];
const lineOf = (words) => {
  const parts = tools.turn(words, lang, now.said);
  return h('p', {}, parts.flatMap((p, i) => [i ? ' ' : null, p.to === null ? h('span', { lang: 'en' }, p.en) : p.to]));
};

// Beside the English reply, which alone is sent.
const replyFor = (body) => h('section', { class: 'ours for-family', lang }, h('h2', {}, only('forYou')), h('p', { class: 'small' }, only('covers')), body.split('\n').filter((l) => l.trim()).map(lineOf));

// Called when an answer or its reply has been drawn. `read` is the button that reads it out.
export function explain(card, stamp, { signal, read, quiet }) {
  const screen = roots[0];
  const box = screen.querySelector('.verdict > div, .right');
  const choice = tongues();
  const side = document.body.dataset.screen === 'side';
  if (side || document.body.dataset.screen === 'silent') screen.prepend(choice); else box.prepend(choice);
  const body = side ? null : card.reply.body;
  const texts = (body ? [body] : [card.words, card.what_to_check, ...card.checks.map((c) => c.words), card.trick?.stopped_by]).filter((t) => typeof t === 'string').flatMap((t) => t.split('\n')).filter((t) => t.trim());
  const aloud = body ? body.split('\n').filter((t) => t.trim()) : [card.words ?? ''].filter(Boolean);
  const whole = (some) => some.every((t) => tools.wholly(tools.turn(t, lang, now.said)));
  const kept = {};

  function paint(done) {
    watch.disconnect();
    back();
    for (const root of roots) over(root);
    if (stamp) box.prepend(h('p', { class: 'ours meaning', lang }, `${tools.answerIn(lang, stamp)}.`));
    if (body) screen.querySelector('.clipped').after(replyFor(body));
    if (done && !whole(texts)) (stamp ? box : screen.querySelector('.for-family')).append(h('p', { class: 'ours small', lang, role: 'status' }, only('english')));
    // It is read out whole or not at all.
    read.hidden = !whole(aloud);
    for (const root of roots) watch.observe(root, { childList: true, subtree: true });
    watch.observe(document.body, { childList: true });
  }

  const me = now = { said: {}, async draw() {
    quiet();
    const mine = lang;
    for (const b of choice.children) b.setAttribute('aria-pressed', String(b.lang === mine));
    const still = () => now === me && !signal.aborted && lang === mine;
    if (mine === 'en') {
      watch.disconnect();
      back();
      read.hidden = false;
      return;
    }
    try {
      await fetched();
    } catch { return; }
    if (!still()) return;
    me.said = kept[mine] ?? {};
    const open = !kept[mine] && !whole(texts);
    paint(!open);
    if (!open) return;
    // Something here is not on our own list. The English stands there until it has come.
    const more = await ask('GET', `/api/cases/${card.id}/in/${mine}`, only('moment'), undefined, { signal }).then((r) => r.json(), () => null);
    if (more) kept[mine] = more.said;
    if (!still()) return;
    me.said = kept[mine] ?? {};
    paint(true);
  } };
  signal.addEventListener('abort', () => { if (now === me) leave(); }, { once: true });
  if (lang !== 'en') me.draw();
}

// Another screen takes its place, and that one is in English.
export function leave() {
  watch.disconnect();
  english.clear();
  now = null;
}
