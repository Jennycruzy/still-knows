// Plain facts read out of plain text: dates, money, months billed, and whether two texts say the same thing.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?\\b';
const YEAR = '((?:19|20)\\d\\d)\\b';
const TO = '\\s*(?:\\bto\\b|\\buntil\\b|\\bthrough\\b|\\band\\b|-|–|—)\\s*';

const monthNumber = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
const two = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > lastDay(year, month)) return null;
  return `${year}-${two(month)}-${two(day)}`;
}

export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && isoOf(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8)) === s;

export function addMonths(iso: string, months: number): string {
  const count = +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1 + months;
  const [year, month] = [Math.floor(count / 12), (count % 12) + 1];
  return `${year}-${two(month)}-${two(Math.min(+iso.slice(8), lastDay(year, month)))}`;
}

export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

export const inWords = (iso: string) => `${+iso.slice(8)} ${MONTHS[+iso.slice(5, 7) - 1].replace(/^./, (c) => c.toUpperCase())} ${iso.slice(0, 4)}`;

export type FoundDate = { iso: string; start: number; end: number; unsure: boolean };

// 03/04/2015 is two different days. Only another date on the same paper, such as 03/25/2015, can say which.
export function datesIn(text: string): FoundDate[] {
  const found: FoundDate[] = [];
  const add = (m: RegExpExecArray, iso: string | null, unsure = false) => {
    if (iso && !found.some((f) => m.index < f.end && f.start < m.index + m[0].length)) found.push({ iso, start: m.index, end: m.index + m[0].length, unsure });
  };
  const all = (pattern: string) => text.matchAll(new RegExp(pattern, 'gi'));
  for (const m of all(`\\b${DAY}(?:\\s+of)?\\s+(${MONTH}),?\\s+${YEAR}`)) add(m, isoOf(+m[3], monthNumber(m[2]), +m[1]));
  for (const m of all(`\\b(${MONTH})\\s+${DAY},?\\s+${YEAR}`)) add(m, isoOf(+m[3], monthNumber(m[1]), +m[2]));
  for (const m of all(`\\b(\\d{1,2})[-/](${MONTH})[-/]${YEAR}`)) add(m, isoOf(+m[3], monthNumber(m[2]), +m[1]));
  for (const m of all(`\\b${YEAR}-(\\d\\d)-(\\d\\d)\\b`)) add(m, isoOf(+m[1], +m[2], +m[3]));

  const digits = [...all('(?<![\\d/.-])(\\d{1,2})([/.-])(\\d{1,2})\\2(\\d{4}|\\d{2})(?![\\d/-]|\\.\\d)')].map((m) => ({ m, a: +m[1], b: +m[3], year: +m[4] < 100 ? +m[4] + (+m[4] < 50 ? 2000 : 1900) : +m[4] }));
  const dayFirst = digits.some((d) => d.a > 12 && d.b <= 12);
  const monthFirst = digits.some((d) => d.b > 12 && d.a <= 12);
  for (const { m, a, b, year } of digits) {
    const settled = dayFirst !== monthFirst;
    const iso = (settled ? monthFirst : b > 12) ? isoOf(year, a, b) : isoOf(year, b, a);
    add(m, iso, a !== b && a <= 12 && b <= 12 && !settled);
  }
  return found.sort((x, y) => x.start - y.start);
}

// The day a paper was written: a date standing alone near the top, then one in a short heading such as
// "Statement, 1 July 2016", and last of all the latest day it speaks of.
function dateOnTop(text: string, dates: FoundDate[]): FoundDate | undefined {
  let heading: FoundDate | undefined;
  let at = 0;
  for (const line of text.split('\n').slice(0, 14)) {
    const inLine = dates.find((d) => d.start >= at && d.end <= at + line.length);
    if (inLine) {
      const rest = (text.slice(at, inLine.start) + text.slice(inLine.end, at + line.length)).replace(/\b(date|dated|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b/gi, '').replace(/\d\d:\d\d(:\d\d)?( ?[+-]\d{4})?|\b(GMT|UTC)\b/g, '');
      if (!/[a-z0-9]/i.test(rest)) return inLine;
      if (wordsIn(rest) <= 4 && !/\d|\b(by|due|to|until|before|after|for|from|on|ends?|period)\b/i.test(rest)) heading ??= inLine;
    }
    at += line.length + 1;
  }
  return heading;
}

const latest = (dates: FoundDate[]) => dates.map((d) => d.iso).sort().at(-1) ?? null;

// Only the day set on top as the letter's own date, never one from further down.
export function dayOnTop(text: string): string | null {
  const top = dateOnTop(text, datesIn(text));
  return top && !top.unsure ? top.iso : null;
}

export function writtenOn(text: string): string | null {
  const dates = datesIn(text);
  const top = dateOnTop(text, dates);
  if (top) return top.unsure ? null : top.iso;
  return dates.some((d) => d.unsure) ? null : latest(dates);
}

// The day we may say a paper was written. The latest of several days it speaks of is good enough to
// judge by, being the careful one, but it may be the day something ended, so we never say it.
export function daySaid(day: string | null, text: string): string | null {
  const dates = datesIn(text);
  return day && !dateOnTop(text, dates) && new Set(dates.map((d) => d.iso)).size > 1 && day === latest(dates) ? null : day;
}

const FULL_LINE = 24;
const JOINS = /\b(?:a|an|the|to|at|in|on|of|for|from|by|and|or|with|into|via|through|is|are|was|not|no|your|our|my)$/i;

// A photo or a narrow page breaks a sentence where its line is full, when the next word had no room left.
// This turns such a break into a space, so every word keeps its place. Rows of a list or a form, headings
// and lines that end with a sum are left as they are.
export function unbroken(text: string): string {
  const lines = text.split('\n');
  const width = Math.max(...lines.map((l) => l.trim().length));
  let out = lines[0];
  for (let i = 1; i < lines.length; i++) {
    const [last, next] = [lines[i - 1].trim(), lines[i].trim()];
    const rows = moneyIn(last).length > 0 && moneyIn(next).length > 0;
    const noRoom = last.length + 1 + next.split(' ', 1)[0].length > width * 0.85;
    const full = noRoom && last.length >= FULL_LINE && !rows && !/^[A-Z][\w ]{1,30}:/.test(next) && !/\d\.\d\d$|\S {3,}\S|\.{3}/.test(last);
    const goesOn = last && next && !/[.!?:;]["')]?$/.test(last) && (/^[a-z]/.test(next) || JOINS.test(last) || full);
    out += (goesOn ? ' ' : '\n') + lines[i];
  }
  return out;
}

export type Period = [from: string, to: string];

// The months a bill is for. More than one answer is no answer.
export function periodIn(text: string): Period | null {
  let rest = text;
  // "3 May and 9 June" is two days. Only "between 3 May and 9 June" is the time from one to the other.
  const twoDays = (joined: string, before: string) => /\band\b/i.test(joined) && !/\bbetween\s*$/i.test(before);
  const take = (pattern: string, read: (m: RegExpExecArray) => [string | null, string | null]): Period[] => {
    const got: Period[] = [];
    rest = rest.replace(new RegExp(pattern, 'gi'), (...args) => {
      const [from, to] = read(args as unknown as RegExpExecArray);
      if (twoDays(String(args[0]), String(args.at(-1)).slice(0, Number(args.at(-2))))) return ' # ';
      if (from && to && from <= to) got.push([from, to]);
      return ' # ';
    });
    return got;
  };
  const month = (year: number, name: string): Period => [isoOf(year, monthNumber(name), 1)!, isoOf(year, monthNumber(name), lastDay(year, monthNumber(name)))!];
  const only = (list: Period[]) => (new Set(list.map(String)).size === 1 ? list[0] : null);
  // Months written in a row, or listed one under another with a sum beside each, are one time when none is left out.
  const inARow = (list: Period[]): Period | null => {
    const sorted = [...new Map(list.map((p) => [String(p), p])).values()].sort((a, b) => a[0].localeCompare(b[0]));
    return sorted.length && sorted.every((p, i) => !i || p[0] === addDays(sorted[i - 1][1], 1)) ? [sorted[0][0], sorted.at(-1)![1]] : null;
  };
  const listed = text.split('\n').filter((line) => moneyIn(line).length === 1);
  const perLine = listed.length > 1 ? listed.map((line) => (/\btotal|\bbalance|\bowing|\bto pay/i.test(line) ? null : periodIn(line.replace(/[.\s]*$/, '')))).filter((p) => p !== null) : [];

  const quarters = take(`\\bquarter (?:beginning|starting|from)\\s+${DAY}\\s+(${MONTH}),?\\s+${YEAR}`, (m) => {
    const from = isoOf(+m[3], monthNumber(m[2]), +m[1]);
    return [from, from && addDays(addMonths(from, 3), -1)];
  });
  const lists: Period[] = [];
  rest = rest.replace(new RegExp(`\\b${MONTH}(?:\\s+${YEAR})?(?:,\\s*(?:and\\s+)?${MONTH}(?:\\s+${YEAR})?)*(?:,|\\s+and)\\s+${MONTH}\\s+${YEAR}`, 'gi'), (found) => {
    let year = 0;
    const each = [...found.matchAll(new RegExp(`\\b(${MONTH})(?:\\s+${YEAR})?`, 'gi'))].reverse().map((m) => month((year = +(m[2] ?? year)), m[1]));
    const whole = each.length > 1 ? inARow(each) : null;
    lists.push(...(whole ? [whole] : each));
    return ' # ';
  });
  const ranges = [
    ...quarters,
    ...lists,
    ...take(`\\b${DAY}(?:\\s+(${MONTH}))?(?:,?\\s+${YEAR})?${TO}${DAY}\\s+(${MONTH}),?\\s+${YEAR}`, (m) => [isoOf(+(m[3] ?? m[6]), monthNumber(m[2] ?? m[5]), +m[1]), isoOf(+m[6], monthNumber(m[5]), +m[4])]),
    ...take(`\\b(${MONTH})\\s+${DAY}(?:,?\\s+${YEAR})?${TO}(?:(${MONTH})\\s+)?${DAY},?\\s+${YEAR}`, (m) => [isoOf(+(m[3] ?? m[6]), monthNumber(m[1]), +m[2]), isoOf(+m[6], monthNumber(m[4] ?? m[1]), +m[5])]),
  ];
  const numeric = datesIn(rest).filter((d) => /^[\d/.-]+$/.test(rest.slice(d.start, d.end)));
  numeric.forEach((d, i) => {
    const next = numeric[i + 1];
    if (next && new RegExp(`^${TO}$`, 'i').test(rest.slice(d.end, next.start)) && !twoDays(rest.slice(d.end, next.start), rest.slice(0, d.start)) && !d.unsure && !next.unsure && d.iso <= next.iso) ranges.push([d.iso, next.iso]);
  });
  ranges.push(...take(`(?<!\\d\\s{1,3})\\b(${MONTH})(?:\\s+${YEAR})?${TO}(${MONTH})\\s+${YEAR}`, (m) => [month(+(m[2] ?? m[4]), m[1])[0], month(+m[4], m[3])[1]]));
  if (ranges.length) return only(ranges) ?? inLines();
  for (const d of datesIn(rest).reverse()) rest = `${rest.slice(0, d.start)} # ${rest.slice(d.end)}`;
  const months = take(`\\b(${MONTH}),?\\s+${YEAR}`, (m) => month(+m[2], m[1]));
  if (months.length) return only(months) ?? inLines();
  return only(take(`\\b(?:for|your|year)\\s+(?:the\\s+)?(?:year\\s+)?${YEAR}|\\b${YEAR}\\s+(?:renewal|subscription|membership|premium|season|dues)`, (m) => [`${m[1] ?? m[2]}-01-01`, `${m[1] ?? m[2]}-12-31`]));

  function inLines(): Period | null {
    return perLine.length > 1 ? inARow(perLine) : null;
  }
}

// Every month printed with its year and no day.
export function monthsNamed(text: string): Period[] {
  let rest = text;
  for (const d of datesIn(text).reverse()) rest = `${rest.slice(0, d.start)} # ${rest.slice(d.end)}`;
  return [...rest.matchAll(new RegExp(`\\b(${MONTH}),?\\s+${YEAR}`, 'gi'))].map((m) => [isoOf(+m[2], monthNumber(m[1]), 1)!, isoOf(+m[2], monthNumber(m[1]), lastDay(+m[2], monthNumber(m[1])))!]);
}

// "Do not renew it in April" ends it the day before that April. Nothing with an "if" in it does.
export function notRenewed(text: string, written: string): string | null {
  const m = new RegExp(`(?:^|[.!;\\n]\\s*|\\b(?:please|and)\\s+)do not renew\\b(?: (?:it|this|my [a-z]+|the [a-z]+))? (?:in|from) (${MONTH})(?!\\s+\\d)(?=\\s*(?:[.!\\n]|$))`, 'i').exec(unbroken(text));
  if (!m) return null;
  const month = monthNumber(m[1]);
  const first = `${+written.slice(0, 4) + (month <= +written.slice(5, 7) ? 1 : 0)}-${two(month)}-01`;
  return addDays(first, -1);
}

// Every sum of money in the text, in cents.
export function moneyIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?:([$£€]|\bUSD)\s?)?(?<![\d.,/-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d\d))?(?![\d/-]|[.,]\d)(\s*(?:dollars|pounds)\b)?(?!\s*(?:%|kwh|kilowatt|units?|gallons?|inch|inches|hours?|miles)\b)/gi)) {
    if (m[1] || m[3] || m[4]) out.push(Number(m[2].replace(/,/g, '')) * 100 + Number(m[3] ?? 0));
  }
  return out;
}

export const asMoney = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

export const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Is this name or number printed here, whatever its case, spaces and dashes? "OD-2290" is not in "FOOD-2290".
export function holds(text: string, what: string | null): boolean {
  const letters = squash(what ?? '');
  if (letters.length < 2) return false;
  return new RegExp(`(?<![a-z0-9])${[...letters].map(escape).join('[^a-z0-9]*')}(?![a-z0-9])`).test(text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, ''));
}

// "Walter Pruett" is also "W. Pruett" and "Walter J. Pruett", but never "Walt Pruitt".
export function holdsName(text: string, name: string): boolean {
  const parts = name.replace(/^(mr|mrs|ms|miss|dr)\b\.?\s*/i, '').split(/[\s.]+/).filter(Boolean);
  if (parts.length < 2) return holds(text, name);
  const [first, last] = [parts[0], parts.at(-1)!];
  const start = first.length === 1 ? `${escape(first)}[a-z]*` : `(?:${escape(first)}|${escape(first[0])})`;
  return new RegExp(`(?<![a-z])${start}\\.?\\s+(?:[a-z]\\.?\\s+)?${escape(last)}(?![a-z])`, 'i').test(text);
}

const plain = (s: string) => s.replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');

// Finds the quote on a page, ignoring only how lines were broken. It must touch the place that was pointed at.
export function findQuote(page: string, quote: string, from = 0, to = page.length): { start: number; end: number } | null {
  const words = plain(quote).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  for (const m of plain(page).matchAll(new RegExp(`(?<![A-Za-z0-9])${words.map(escape).join('\\s+')}(?![A-Za-z0-9])`, 'g'))) {
    if (m.index < to && m.index + m[0].length > from) return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}

export const wordsIn = (s: string) => (s.match(/[A-Za-z0-9$£€][^\s]*/g) ?? []).length;

// From where the quote starts, out to whole sentences, past a line that broke in the middle of one.
export function widen(printed: string, at: { start: number; end: number }): { start: number; end: number } {
  const page = unbroken(printed);
  const before = page.slice(0, at.start);
  const stops = [...before.matchAll(/[.!?]["')]?\s+(?=[A-Z$"'(])|\n/g)];
  const start = stops.length ? stops.at(-1)!.index + stops.at(-1)![0].length : 0;
  const after = /[.!?]["')]?(?=\s|$)|\n/.exec(page.slice(Math.max(at.start, at.end - 1)));
  const end = after ? Math.max(at.end, Math.max(at.start, at.end - 1) + after.index + after[0].trimEnd().length) : page.length;
  return { start: Math.min(start, at.start), end };
}

// "with the June 2008 number" is as good as a printed date, when the end it is read as is that month's last day.
export function endsMonth(text: string, end: string): boolean {
  let rest = text;
  for (const d of datesIn(text).reverse()) rest = `${rest.slice(0, d.start)} # ${rest.slice(d.end)}`;
  return [...rest.matchAll(new RegExp(`\\b(${MONTH})\\s+${YEAR}`, 'gi'))].some((m) => isoOf(+m[2], monthNumber(m[1]), lastDay(+m[2], monthNumber(m[1]))) === end);
}

const TITLE = (month: number) => MONTHS[month - 1].replace(/^./, (c) => c.toUpperCase());

// "January to March 2010", "July 2010", "2026", or the two days in full.
export function periodInWords([from, to]: Period): string {
  const [y1, m1, y2, m2] = [+from.slice(0, 4), +from.slice(5, 7), +to.slice(0, 4), +to.slice(5, 7)];
  const wholeMonths = from.endsWith('-01') && +to.slice(8) === lastDay(y2, m2);
  if (!wholeMonths) return `${inWords(from)} to ${inWords(to)}`;
  if (y1 !== y2) return `${TITLE(m1)} ${y1} to ${TITLE(m2)} ${y2}`;
  if (m1 === 1 && m2 === 12) return String(y1);
  return m1 === m2 ? `${TITLE(m1)} ${y1}` : `${TITLE(m1)} to ${TITLE(m2)} ${y1}`;
}

const SMALL = new Set(['the', 'of', 'and', 'for', 'at', 'in', 'a', 'co', 'inc', 'ltd', 'company']);

export const nameWords = (company: string) => [...new Set((company.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]{2,}/g) ?? []).filter((w) => !SMALL.has(w)))];

const PLACE = /\bp\.? ?o\.? ?box +\w+|\b\d{1,5} +(?:[A-Z][a-z]+ +){1,4}(?:Street|St|Road|Rd|Lane|Ln|Way|Yard|Avenue|Ave|Drive|Dr|Court|Ct|Row|Square|Alley|Terrace|Place|Highway|Hwy)\b/gi;
// These are also everyday words, so they only count where they are printed as a name.
const PLACE_BY_NAME = /\b\d{1,5}[A-Za-z]? +(?:[A-Z][\w'’.-]* +){1,4}(?:Passage|Gate|Wharf|Close|Crescent|Boulevard|Blvd|Walk|Parade|Circle|Parkway|Pkwy|Hill|Park|Quay|Mews|Grove|Gardens?|Green|Rise|Path|Trail|Plaza|Buildings?|House|Estate|Cent(?:re|er)|Broadway|Bridge|Market|Arcade|Turnpike|Pike|Loop|PASSAGE|GATE|WHARF|CLOSE|CRESCENT|BOULEVARD|WALK|PARADE|CIRCLE|PARKWAY|HILL|PARK|QUAY|MEWS|GROVE|GARDENS?|GREEN|HOUSE|PLAZA)\b/g;

// Everything on a bill that says where the money should go or whom to ring, whether or not a line breaks in the middle of it.
export function payDetails(text: string): Map<string, string> {
  const printed = payLines(text);
  const joined = [...payLines(unbroken(text))].filter(([key]) => ![...printed.keys()].some((k) => k.startsWith('address:') && key.startsWith(k)));
  return new Map([...printed, ...joined]);
}

function payLines(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const add = (kind: string, value: string) => { if (squash(value)) found.set(`${kind}:${squash(value)}`, value.trim()); };
  for (const m of text.matchAll(/\b(?:pay(?:able)?|payments?|cheques?|checks?|money)(?: only)? to:?\s+([^\n]+?)(?=\.(?:\s|$)|\n|$)/gi)) add('pay to', m[1]);
  for (const m of text.matchAll(/\b(?:post|send|mail) (?:it|this|that|yours) to\s+([^\n@]+?)(?=, or (?:pay|ring|call|by)\b|\.(?:\s|$)|\n|$)/gi)) add('pay to', m[1]);
  for (const m of text.matchAll(PLACE)) add('address', m[0].replace(/\bRd$/i, 'Road').replace(/\bSt$/i, 'Street').replace(/\bLn$/i, 'Lane').replace(/\bAve$/i, 'Avenue'));
  for (const m of text.matchAll(PLACE_BY_NAME)) add('address', m[0]);
  for (const m of text.matchAll(/(?<![\w-])(?:\(?\d{3}\)?[ -])?\d{3}[ -]\d{4}(?![\w-])/g)) add('phone', m[0]);
  // A longer number is a phone when the line says to ring it.
  for (const m of text.matchAll(/\b(?:call|ring|phone|tel|telephone|text|dial)\b[^\d\n+]{0,20}(\+?\d[\d ()-]{5,}\d)(?![\w-])/gi)) {
    if (![...found.keys()].some((k) => k.startsWith('phone:') && squash(m[1]).includes(k.slice(6)))) add('phone', m[1]);
  }
  // An email address for questions is no place to pay. Any other address online counts, and so does every web address.
  const online = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b(?:https?:\/\/|www\.)\S+/gi;
  const toPay = /\b(pay\w*|settle\w*|send(?:ing)? (?:the |your |us )?(?:money|sum|amount|cheque|check)|transfer\w*|deposit\w*|remit\w*|bank|account details)\b/i;
  const toAsk = /\b(questions?|quer(?:y|ies)|help|mistake|dispute|disagree|not agree|not right|wrong|write to us)\b/i;
  const lines = text.split(/\n|(?<=[.!?])\s+/);
  for (const [i, line] of lines.entries()) {
    for (const m of line.matchAll(online)) {
      const before = lines[i - 1] ?? '';
      const around = `${before.endsWith('?') ? before : ''} ${line}`.replace(m[0], '');
      if (m[0].includes('@') && !/^(?:https?:|www\.)/i.test(m[0]) && toAsk.test(around) && !toPay.test(around)) continue;
      add('online address', m[0].replace(/[.,;]+$/, ''));
    }
    for (const m of line.matchAll(/(?<![\w@.\/-])(?:[a-z0-9-]{2,}\.)+(?:com|net|org|info|biz|co|uk|us|io|me|app|shop|site|online|club|pay|example)\b(?![\w@-])/gi)) if (!/^www\./i.test(m[0])) add('online address', m[0]);
  }
  for (const m of text.matchAll(/\b(gift cards?|prepaid cards?|wire transfer|money order|bank transfer|cash only|bitcoin|crypto\w*|sort code|routing number|account name|bank account|iban|swift|zelle|venmo|paypal|western union|moneygram|cash ?app|apple pay|google pay|money transfer|vouchers?|qr code|scan (?:the|this) code|whatsapp)\b/gi)) add('way to pay', m[1]);
  return found;
}

// Words that say no more than "the usual place".
const USUAL = new Set(('a an and any at before both by call card cards cash cheque cheques check checks counter customer customers department dept desk first for front full hand hours hq in it mail main me money number of office offices on or our ours over pay payment payments person please post quoting reception ring team telephone telephoning phone that the them this to top under us visit visiting we with within you your yours '
  + 'above address below billing bills shown given printed accounts account collections cashier cashiers renewals subscriptions membership members service services '
  + 'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december').split(' '));

const OURSELVES = new Set(['a', 'above', 'address', 'at', 'company', 'office', 'our', 'the', 'this', 'us']);

// Words an office of the company itself may be called by. Nobody who collects for others is among them.
const AN_OFFICE = /^(?:(?:the|and|of|for|your|our|accounts?|billing|bills|customers?|members?|membership|subscriptions?|subscribers?|circulation|delivery|deliveries|payments?|renewals?|bookings?|services?|care|help|desk|office|team|department|dept)\b[\s,.&-]*)+$/i;

// "Subscriptions and Delivery" signs for the company whose name heads the letter. Then it is the company that writes.
export function whoWrites(sender: string | null, creditor: string | null, text: string): string | null {
  const heading = text.split('\n').find((line) => line.trim()) ?? '';
  return sender && creditor && AN_OFFICE.test(sender.trim()) && squash(creditor) !== '' && squash(heading) === squash(creditor) ? creditor : sender;
}

// Somebody or somewhere the money is to go that is neither the company nor a place already known.
export const strangePayee = (text: string, company: string, known: string[]): string | null => payeeIn(text, company, known) ?? payeeIn(unbroken(text), company, known);

function payeeIn(text: string, company: string, known: string[]): string | null {
  const own = new Set([company, ...known].flatMap((name) => name.toLowerCase().match(/[a-z][\w'’-]*/g) ?? []).map(squash));
  const odd = (words: string, usual = USUAL) => (words.match(/[A-Za-z][\w'’-]*/g) ?? []).filter((w) => /[a-z]{2}|[A-Z]/i.test(w)).find((w) => !own.has(squash(w)) && !usual.has(squash(w)));
  const pays = "\\b(?:pay(?:able|ing|ments?)?|cheques?|checks?|money|cash|send|sent|post(?:ed)?|mail(?:ed)?|forward(?:ed)?|remit|transfer(?:red)?|settle|made out|drop(?:ped)?)\\b";
  for (const line of text.replace(/\.{2,}/g, ' ').split('\n')) {
    for (const m of line.matchAll(new RegExp(`(${pays})((?:[^.\\n;]|\\.(?=\\d)){0,60}?)\\b(to|at|into|through|via)\\b(:?)\\s+([^\\n]+?)(?=[.;](?:\\s|$)|$)`, 'gi'))) {
      const where = m[5];
      const who = where.split(/,| or | and | by | on | quoting | before | within | between |\(/i)[0].trim();
      // "payable to" names a payee however it is written. After the rest, small letters are ordinary talk: "to bring this up to date".
      const names = m[4] === ':' || (/^to$/i.test(m[3]) && /payable|made out/i.test(m[1] + m[2]));
      if (names ? odd(who, OURSELVES) : /^(?:the |our )?[A-Z\d]/.test(who) && odd((who.match(/\b[A-Z][\w'’-]*/g) ?? []).join(' '))) return who;
      const later = where.slice(who.length).match(/\b(?:to|at|into|through|via)\s+((?:the )?[A-Z][^,.;\n]*)/);
      if (later && odd((later[1].match(/\b[A-Z][\w'’-]*/g) ?? []).join(' '))) return later[1].trim();
    }
  }
  return null;
}

// Numbers that a paper itself calls an account, a membership and so on.
export function accountsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of `${text}\n${unbroken(text)}`.matchAll(/\b(?:account|membership|member|policy|customer|subscriber|subscription|unit|tenant|patient|number)\b(?:\bno\.|[^\n.;$]){0,40}?\b([A-Z]{1,4}-?\d{3,}(?:-\d+)*|\d{2,}-\d{2,}(?:-\d+)*)\b/gi)) out.add(m[1]);
  return [...out];
}

// A paper can name several accounts. The one printed with the money, or nearest above it, is the one that was paid.
export function paidOn(text: string, cents: number, account: string): boolean {
  const others = accountsIn(text).filter((a) => squash(a) !== squash(account));
  if (!others.length) return holds(text, account);
  const lines = unbroken(text).split('\n');
  return lines.some((line, i) => {
    if (!moneyIn(line).includes(cents)) return false;
    const named = lines.slice(0, i + 1).findLast((l) => holds(l, account) || others.some((a) => holds(l, a)));
    return !!named && holds(named, account) && !others.some((a) => holds(named, a));
  });
}

// A word against it counts however the lines are broken.
const anyWay = (words: string, against: RegExp) => [unbroken(words), words.replace(/\s+/g, ' ')].some((w) => against.test(w.replace(CLEARED, ' # ')));

const PAY = /\b(?:paid|received|(?<!on )receipt|payment (?:taken|accepted|cleared)|thank(?:s| you) for (?:your |the )?(?:[a-z]+ )?(?:payment|cheque|check)|we have your (?:payment|cheque|check)|collected|debited)\b/i;
const NOT_PAID = /\b(?:unpaid|(?:not|never|nor)\b[^.;\n]{0,30}\b(?:paid|received|cleared)|yet to|to be paid|(?:is|are|now|still|remains?|falls?|was) (?:now |still )?(?:due|overdue|owed|owing|outstanding|payable)|overdue|please pay|must pay|asking|enquir\w+|inquir\w+|received (?:your|a|the) (?:letter|note|message|e-?mail|call|request|question)|returned|bounced|refund\w*|void|will be|provided|unless|until|if we|if you|once)\b/i;

// Do these words themselves say that this sum came in? A sum in a bill, a question or a promise does not.
export const saysPaid = (words: string, cents: number) => moneyIn(words).includes(cents) && PAY.test(unbroken(words)) && !anyWay(words, NOT_PAID);

const CLEARED = new RegExp([
  "\\bnothing (?:more |further |else )?(?:(?:is|was|remains|is now) )?(?:owed|owing|due|outstanding|payable|to pay)\\b",
  "\\b(?:do|does|did)(?: not|n['’]t) owe\\b", '\\bowes? (?:us )?nothing\\b',
  '\\bno (?:money|balance|amount|sum|payment|charge)\\b[^.;\\n]{0,20}?\\b(?:owed|owing|due|outstanding|payable)\\b',
  '\\bwritten off\\b', '\\b(?:balance|account|bill|charge|amount|it)\\b[^.;\\n]{0,60}?\\b(?:is|are|was|stands at|of|been) (?:now )?(?:zero|nil|cleared|waived|withdrawn|settled)\\b',
  '\\b(?:balance|amount|account)\\b[^.;\\n]{0,40}?\\b(?:is|of|stands at|now) (?:now )?\\$0(?:\\.00)?(?![\\d.])',
  '\\b(?:bill|charge|invoice)\\b[^.;\\n]{0,60}?\\b(?:is|was|been) (?:now )?cancell?ed\\b', '\\bpaid in full\\b',
].join('|'), 'gi');
const DONE_THAT_DAY = /\b(?:deliver(?:y|ed)|visit(?:ed)?|call-?out|serviced|repaired|fitted|installed|collected|supplied)\b/i;
const OTHER_DAY = /\b(?:next|will|due|by|before|until|since|paid|payment received|refund\w*|cancel\w*|returned|bounced|cheques?|balance|attempt\w*|not (?:delivered|made))\b/i;

// The one day a charge is for, when a letter names no month or year and all that was done was done on that day. Two days are no answer.
export function dayCharged(text: string): Period | null {
  const [day, again] = [dayIn(text), dayIn(unbroken(text))];
  return day && String(day) === String(again) ? day : null;
}

function dayIn(text: string): Period | null {
  if (periodIn(text)) return null;
  const done = new Set<string>();
  const beside = new Set<string>(); // a day beside a sum can only speak against it
  for (const line of text.split(/\n|(?<=[.!?;])\s+(?=[A-Z])/)) {
    const did = DONE_THAT_DAY.test(line);
    if (!did && !moneyIn(line).length) continue;
    const dates = datesIn(line);
    if (dates.some((d) => d.unsure) || (did && dates.length && OTHER_DAY.test(line))) return null;
    for (const d of dates) (did ? done : beside).add(d.iso);
  }
  const [day] = done;
  return done.size === 1 && [...beside].every((d) => d === day) ? [day, day] : null;
}

const NOT_CLEARED = /\b(?:cannot|can['’]t|could not|unable|not able|not (?:yet )?(?:been )?(?:cleared|waived|withdrawn|written|settled|cancell?ed|zero|nil|paid|true|the case|agree|accept)|(?:is|are|now|still|remains?|falls?) (?:now |still )?(?:due|overdue|owed|owing|outstanding|payable)|still owe|overdue|must (?:be paid|pay)|please pay|provided|unless|until|subject to|as long as|on condition|once (?:we|you|your|the|it)|if (?:we|you|your|the|it) (?!have (?:any )?(?:question|quer)))\b/i;

// Do these words themselves say that nothing is owed, with no condition on it and no "still due" beside it?
export const saysNothingOwed = (words: string) => unbroken(words).search(CLEARED) >= 0 && !anyWay(words, NOT_CLEARED);

const LEAVING = "(?:cancel\\w*|end(?:ing)?|stop(?:ping)?|clos(?:e|ing)|leav(?:e|ing)|quit(?:ting)?|resign(?:ing)?|terminat(?:e|ing)|discontinu(?:e|ing)|giv(?:e|ing) up|drop(?:ping)?)\\b";
const WISH = new RegExp(`\\b(?:I|we)(?: (?:would|could|might|may|should)|['’]d),?(?: (?!(?:like|love|want|wish|ask|request|appreciate|prefer|be (?:grateful|glad|obliged|pleased|thankful)|please|you|not)\\b)[a-z]+,?){0,4} ${LEAVING}|\\b(?:I|we)(?: am| are| was| were|['’](?:m|re))(?: [a-z]+){0,2} (?:thinking (?:of|about)|considering|minded to|tempted to|inclined to)(?: [a-z]+){0,2} ${LEAVING}`, 'gi');
const ASKS = new RegExp(`\\b(?:please|kindly|hereby)\\b(?:(?! (?:not|never)\\b)[^.;!?]){0,40}? ${LEAVING}`, 'i');

// "I would cancel", "I may stop", "I am thinking of leaving": he says what he might do, and asks for nothing in the same breath.
export function onlyAWish(words: string): boolean {
  const line = words.replace(/\s+/g, ' ');
  const rest = line.replace(WISH, ' # ');
  return rest !== line && !ASKS.test(rest);
}

const ONLINE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*|\b(?:https?:\/\/|www\.)\S+|(?<![\w@.-])(?:[a-z0-9-]{2,}\.)+(?!(?:docx?|pdf|jpe?g|tiff?|xls|txt|eml|wps)\b)[a-z]{2,}(?:\/\S*)?/gi;

// A place to write, ring or look that these words name and the letter does not print.
export function strangeAddress(words: string, letter: string): string | null {
  const printed = letter.toLowerCase();
  for (const [found] of words.matchAll(ONLINE)) {
    const place = found.replace(/[.,;:)]+$/, '');
    if (!new RegExp(`(?<![\\w@.+-])${escape(place.toLowerCase())}(?![\\w@-]|\\.\\w)`).test(printed)) return place;
  }
  const known = payDetails(letter);
  return [...payDetails(words)].find(([key]) => /^(?:address|phone):/.test(key) && !known.has(key))?.[1] ?? null;
}
