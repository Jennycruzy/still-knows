import { LINES, WORDS } from './tongues.js';

// Plain code that puts our own lines into another language. It takes the lines from the list, and moves the names, sums,
// dates and numbers across by itself. A line that is not on the list gives null, and nobody guesses at it here.
// The page and the server both use it, so what she reads and what she hears are the same.

const COLUMN = { es: 1, fr: 2, de: 3, it: 4 };
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
};
const TO = { es: ' a ', fr: ' à ', de: ' bis ', it: '–' };
const AND_AGAIN = { es: ' y otra vez el ', fr: ' et de nouveau le ', de: ' und noch einmal am ', it: ' e di nuovo il ' };
const FROM = { es: ' de ', fr: ' de ', de: ' aus ', it: ' del ' };

const MONTH = `(?:${MONTHS.en.join('|')})`;
const DATE = `\\d{1,2} ${MONTH} \\d{4}`;
const SINCE = '(?:one|two|a few|some) (?:bill|paper)s? from (?:this year|\\d{4}(?: to \\d{4})?)';
const KINDS = {
  year: '\\d{4}', sum: '[$£€]?\\d[\\d,]*(?:\\.\\d\\d)?', n: '\\d+(?:\\.\\d+)?', date: DATE, dates: `${DATE}(?: and again on ${DATE})*`,
  months: `(?:${DATE} to ${DATE}|${MONTH} (?:\\d{4} )?to ${MONTH} \\d{4}|${MONTH} \\d{4}|\\d{4})`,
  since: SINCE, his: '(?:his|their|theirs)', he: '(?:he|they)', stamp: "(?:NOT OWED|OWED|CAN'T TELL)", answer: "(?:not owed|owed|can't tell)",
  this: 'this (?:membership|subscription|policy|account)', kind: '(?:address|online address|phone|way to pay)',
  name: '(?!\\$|for )[^\\n]{1,200}?', line: '[^\\n]+',
};
const kindOf = (slot) => slot.replace(/\d$/, '').toLowerCase();
// {His} is {his} at the head of a sentence.
const shapeOf = (slot) => (/^[A-Z]/.test(slot) ? KINDS[kindOf(slot)].replace(/\b[a-z]/g, (c) => c.toUpperCase()) : KINDS[kindOf(slot)]);

// "a line[ with {more}]" as pieces: words, slots, and parts that may be missing.
function pieces(line) {
  const found = [];
  for (const m of line.matchAll(/\[([^\]]*)\]|\{([^}]+)\}|[^[{]+/g)) found.push(m[1] !== undefined ? { maybe: pieces(m[1]) } : m[2] ? { slot: m[2] } : { words: m[0] });
  return found;
}
const slotsIn = (part) => part.maybe.filter((p) => p.slot).map((p) => p.slot).join();

const plain = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pattern(parts, at = { n: 0 }) {
  return parts.map((p) => (p.words ? plain(p.words) : p.slot ? `(?<${p.slot}>${shapeOf(p.slot)})` : `(?<maybe${at.n++}>${pattern(p.maybe, at)})?`)).join('');
}

const RULES = LINES.map((line) => ({ parts: pieces(line[0]), test: new RegExp(`^${pattern(pieces(line[0]))}$`), into: line.slice(1).map(pieces) }));

export const dateIn = (lang, date) => {
  const [d, month, year] = date.split(' ');
  const name = MONTHS[lang][MONTHS.en.indexOf(month)];
  return { es: `${d} de ${name} de ${year}`, fr: `${d === '1' ? '1er' : d} ${name} ${year}`, de: `${d}. ${name} ${year}`, it: `${d === '1' ? '1º' : d} ${name} ${year}` }[lang];
};
export function monthsIn(lang, words) {
  if (new RegExp(DATE).test(words)) return words.split(' to ').map((d) => dateIn(lang, d)).join(TO[lang]);
  return words.split(' to ').map((side) => {
    const [month, year] = side.split(' ');
    const at = MONTHS.en.indexOf(month);
    return at < 0 ? side : `${MONTHS[lang][at]}${year ? `${lang === 'es' ? ' de' : ''} ${year}` : ''}`;
  }).join(TO[lang]);
}
const wordIn = (lang, word) => WORDS.find(([en]) => en === word)?.[COLUMN[lang]];
export const answerIn = (lang, stamp) => {
  const line = `${stamp === "CAN'T TELL" ? "I can't tell" : stamp[0] + stamp.slice(1).toLowerCase()}.`;
  return LINES.find(([en]) => en === line)[COLUMN[lang]].slice(0, -1);
};

function slotIn(lang, slot, given) {
  const [name, fixed] = slot.split(':');
  const words = fixed ?? given[name];
  const kind = kindOf(name);
  if (kind === 'date') return dateIn(lang, words);
  if (kind === 'dates') return words.split(' and again on ').map((d) => dateIn(lang, d)).join(AND_AGAIN[lang]);
  if (kind === 'months') return monthsIn(lang, words);
  if (kind === 'stamp') return answerIn(lang, words).toUpperCase();
  if (kind === 'answer') return answerIn(lang, words.toUpperCase()).replace(/^./, (c) => c.toLowerCase());
  if (kind === 'this' || kind === 'kind') return wordIn(lang, words);
  if (kind === 'since') {
    const [what, from] = words.split(' from ');
    return `${wordIn(lang, what)}${from === 'this year' && lang === 'it' ? ' di ' : FROM[lang]}${wordIn(lang, from) ?? from.replace(' to ', TO[lang])}`;
  }
  if (kind === 'name' && /^the account holder$/i.test(words)) return words[0] === 'T' ? wordIn(lang, 'the account holder').replace(/^./, (c) => c.toUpperCase()) : wordIn(lang, 'the account holder');
  return words;
}

// A name runs over the end of a sentence only after a short word: "Smith & Co. Fitness".
const runsOver = (name) => /[a-z\d]{4,}[.!?] |[.!?] (?:A|An|The|This|It|He|They|We|You|Please|If|Check) /.test(name);

function byRule(text, lang, extra) {
  if (Object.hasOwn(extra, text)) return extra[text];
  for (const { parts, test, into } of RULES) {
    const given = test.exec(text)?.groups ?? (text.match(test) && {});
    if (!given || Object.keys(given).some((k) => kindOf(k) === 'name' && given[k] && runsOver(given[k]))) continue;
    if (given.line !== undefined) {
      const inside = (given.line.endsWith('.') ? byRule(given.line.slice(0, -1), lang, extra)?.concat('.') : null) ?? byRule(given.line, lang, extra);
      if (!inside) continue;
      given.line = inside;
    }
    const maybes = parts.filter((p) => p.maybe);
    const there = maybes.map((_, i) => given[`maybe${i}`] !== undefined);
    const write = (p) => p.words ?? (p.slot ? slotIn(lang, p.slot, given) : p.maybe.map(write).join(''));
    const words = into[COLUMN[lang] - 1].map((p) => (p.maybe && !there[maybes.findIndex((m) => slotsIn(m) === slotsIn(p))] ? '' : write(p))).join('');
    return words.replace(/^\p{Ll}/u, (c) => (/^\p{Lu}/u.test(text) ? c.toUpperCase() : c));
  }
  return null;
}

const SHORT = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Co|Inc|Ltd|No|Corp|Bros|Jr|Sr)|\b[A-Z])\.$/;

// Lines of ours that are more than one sentence long are taken whole.
const WHOLE = LINES.map(([en]) => en).filter((en) => /[.!?] /.test(en) && !/[{[]/.test(en));

// One line of text, sentence by sentence: [{ en, to }], where `to` is null for a sentence that is not known.
export function turn(text, lang, extra = {}) {
  const bits = text.trim().split(/(?<=[.!?…]["”)]?)\s+/);
  const found = [];
  for (let at = 0; at < bits.length;) {
    let took = [4, 3, 2].find((n) => at + n <= bits.length && WHOLE.includes(bits.slice(at, at + n).join(' '))) ?? 0;
    if (took) found.push({ en: bits.slice(at, at + took).join(' '), to: byRule(bits.slice(at, at + took).join(' '), lang, extra) });
    // "Smith & Co." may be in the middle of a sentence, so there a longer one is tried first.
    const mayEnd = (n) => at + n === bits.length || !SHORT.test(bits[at + n - 1]);
    const lengths = [1, 2, 3, 4].filter((n) => at + n <= bits.length);
    for (const n of [...lengths.filter(mayEnd), ...lengths.filter((n) => !mayEnd(n))]) {
      if (took) break;
      const en = bits.slice(at, at + n).join(' ');
      const to = byRule(en, lang, extra);
      if (to !== null) { found.push({ en, to }); took = n; }
    }
    if (!took) {
      took = 1;
      while (at + took < bits.length && SHORT.test(bits[at + took - 1])) took++;
      found.push({ en: bits.slice(at, at + took).join(' '), to: null });
    }
    at += took;
  }
  return found;
}

export const wholly = (parts) => parts.every((p) => p.to !== null);
export const joined = (parts) => parts.map((p) => p.to ?? p.en).join(' ');
