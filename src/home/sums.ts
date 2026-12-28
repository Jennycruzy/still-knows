// Which of the sums printed on a letter is the one it asks for, and what are the others doing there?

import { moneyIn, monthsNamed, periodIn, unbroken, type Period } from './facts.ts';

const NUMBERS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

// One line, or one sentence of it. A sentence broken over two lines is put together again.
export function clausesOf(text: string): string[] {
  const lines: string[] = [];
  for (const raw of unbroken(text).split('\n')) {
    const line = raw.replace(/[.·…_-]{3,}|(?: \.){3,}/g, ' ').trim();
    const last = lines.at(-1);
    if (last && /^[a-z]/.test(line) && !/[.!?:;]$/.test(last)) lines[lines.length - 1] = `${last} ${line}`;
    else lines.push(line);
  }
  return lines.flatMap((line) => line.split(/(?<=[.!?;])\s+(?=[A-Z$£€"'(])/)).filter(Boolean);
}

const MONEY = '[$£€]?\\s?\\d[\\d,]*(?:\\.\\d\\d)?';
const EACH = '(?:month|week|fortnight|quarter|year|day|visit|issue|copy|book|delivery|session|selection|unit|item|cut)';
const RATE = new RegExp(`(?:\\bat|\\d\\s*[x×]|@|\\b(?:price|cost|charge|rate|fee) (?:per|for each|an?) ${EACH}:?|\\brate:?)\\s*(${MONEY})|(${MONEY})\\s*(?:/|(?:an?|per|each|every)\\s+)${EACH}\\b|(${MONEY})\\s*each\\b`, 'gi');

// Money on top of the charge itself, or left over from another time. It is never a harmless part of a total.
const EXTRA = /\b(?:late|interest|penalt\w+|extra|further|additional|also|surcharge|collection|collecting|recovery|admin\w*|reminder|legal|court|cancell?\w*|leaving|clos(?:ing|ure)|terminat\w+|early|damages?|arrears|brought forward|carried forward|previous\w*|earlier|old|last (?:bill|year|month|quarter)|returned|bounced|instal?lments?|deposit)\b/i;

const CAME_IN = /\b(?:paid|received|reached us|thank(?:s| you) for (?:your |the )?(?:last |recent )?payment)\b/i;
const STILL_ASKS = /\b(?:not|never|nor|unless|until|if|once|when|unpaid|be|due|owing|owed|overdue|outstanding|pay|payable|please|still|added|fees?|short|less|but|part|towards|so far|to date|returned|bounced|refund\w*|reversed)\b|n['’]t\b/i;

type Found = { cents: number; words: string };

// True when plain reading accounts for every sum but the one asked for: a price for each month or visit,
// a payment that came in, or parts that add up to it exactly.
export function restExplained(text: string, asked: number, period: Period | null): boolean {
  const clauses = clausesOf(text);
  const printed = moneyIn(text);
  if (clauses.flatMap(moneyIn).length !== printed.length) return false;
  const months = period ? (+period[1].slice(0, 4) - +period[0].slice(0, 4)) * 12 + +period[1].slice(5, 7) - +period[0].slice(5, 7) + 1 : 0;
  const left: Found[] = [];
  const cameIn: number[] = [];

  for (const words of clauses) {
    let sums = moneyIn(words).filter((c) => c !== 0);
    if (!sums.some((c) => c !== asked)) continue;
    if (!EXTRA.test(words)) {
      for (const m of words.matchAll(RATE)) {
        const [rate] = moneyIn((m[1] ?? m[2] ?? m[3]).trim());
        if (!rate || rate === asked) continue;
        const count = (n: number) => n === months || new RegExp(`(?<![\\d.,$£€])${n}(?![\\d.,]*\\d)`).test(words) || (n >= 2 && n <= 12 && new RegExp(`\\b${NUMBERS[n - 2]}\\b`, 'i').test(words));
        if (printed.some((total) => total > rate && total % rate === 0 && count(total / rate))) sums = sums.toSpliced(sums.indexOf(rate), 1);
      }
    }
    const others = sums.filter((c) => c !== asked);
    if (new Set(sums).size === 1 && others.length === 1 && CAME_IN.test(words) && !STILL_ASKS.test(words)) cameIn.push(others[0]);
    else left.push(...others.map((cents) => ({ cents, words })));
  }

  // "Last bill $74.85, payment received $74.85": the payment settles that one line and no other.
  for (const paid of cameIn) {
    const at = left.findIndex((f) => f.cents === paid && !STILL_ASKS.test(f.words));
    if (at >= 0) left.splice(at, 1);
  }
  if (!left.length) return true;
  const outside = (words: string) => {
    if (!period) return false;
    const span = periodIn(words);
    return [...monthsNamed(words), ...(span ? [span] : [])].some(([from, to]) => from < period[0] || to > period[1]);
  };
  return left.length > 1 && !left.some((f) => EXTRA.test(f.words) || outside(f.words)) && left.reduce((n, f) => n + f.cents, 0) === asked;
}

// The one sum a bill asks for, when only one of those printed on it can be that.
export function askedOn(text: string, period: Period | null): number | null {
  const sums = [...new Set(moneyIn(text))];
  if (sums.length === 1) return sums[0];
  const fits = sums.filter((c) => c > 0 && restExplained(text, c, period));
  return fits.length === 1 ? fits[0] : null;
}

const MARKED_PAID = /\b(?:paid|receipt|received with thanks|settled|debited|cheque (?:sent|posted|no|number)|payment (?:received|taken|made|cleared)|thank(?:s| you) for (?:your |the )?payment)\b/i;
const NO_MARK = /\b(?:unpaid|not|never|be|if|unless|until|once|when|please|(?:last|previous|earlier) (?:payment|bill|balance|account))\b|n['’]t\b/i;

export const markedPaid = (text: string): boolean => clausesOf(text).some((words) => MARKED_PAID.test(words) && !NO_MARK.test(words));
