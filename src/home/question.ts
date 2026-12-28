import { config } from '../config.ts';
import { logLine, type Db } from './db.ts';
import { endsIt } from './ended.ts';
import { datesIn } from './facts.ts';
import { searchBoth } from './meaning.ts';
import { inScope, pagesOf, type Scope } from './search.ts';
import { linesOf, shownAt } from './view.ts';

// Her own question, put to his papers. It shows her where to look, in his words. It never says what is owed.

type Meaning = Parameters<typeof searchBoth>[2];

// These are in every letter, so they would only bring up the wrong ones.
const EVERYDAY = new Set("a an and any anything are as at be been but by can could dad dads did do does for from get go goes got had has have he her him his how i if in is it its me my of on or our out s she so still that the their them then there they this to up us was we were what when where which who whose why will with would you your".split(' '));
// These say what she wants to know, and not what about.
const SHAPE = new Set('last latest newest now recent recently current currently today much many long old pay paid pays paying payment payments cost costs price amount sum money date day month year time times bill bills owe owed due letter letters paper papers note notes number numbers name kind type say says said write wrote written tell told know knew find found want wants need new change changed complain complained make made happen happened think thought use used ask asked like talk come came back again ever'.split(' '));
// Everyday words for the same thing.
const ALIKE = [
  'cancel cancelled cancellation end ended stop stopped quit finish finished close closed', 'house home', 'electricity electric light power', 'phone telephone', 'refuse rubbish trash garbage bin bins',
  'newspaper paper', 'tv television cable', 'dentist dental teeth tooth', 'lawn grass', 'garden gardening', 'car motor', 'gas oil heating', 'doctor physician surgery', 'lawyer solicitor attorney', 'medicine medicines tablets pills',
  'buy bought', 'sell sold', 'keep kept', 'send sent', 'renew renewed renewal', 'join joined member membership', 'start started begin began',
].map((l) => l.split(' '));
const others = (word: string) => ALIKE.find((l) => l.includes(word)) ?? [word];

const wordsOf = (text: string) => text.toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}\p{N}]+(?:[-./][\p{L}\p{N}]+)*/gu) ?? [];
export const tellingWords = (question: string) => {
  const all = [...new Set(wordsOf(question))];
  // "Will he" is nothing to look for. "His will" is.
  const telling = all.filter((w) => !EVERYDAY.has(w) || (w === 'will' && /\b(?:a|his|the|my|her) will\b/i.test(question)));
  return telling.length ? telling : all;
};
const wanted = (question: string) => ({
  newest: /\b(?:last|latest|newest|now|most recent|recently|currently?|these days)\b/i.test(question),
  sum: /\b(?:how much|costs?|price|amount|what (?:did|does|do) \w+ (?:pay|owe))\b/i.test(question),
  ended: /\b(?:cancel\w*|end(?:ed)?|stop(?:ped)?|quit|finish(?:ed)?|closed?)\b/i.test(question),
  number: /\b(?:number|reach|ring|call)\b/i.test(question),
  day: /\b(?:when|what (?:day|date|month|year)|how long ago)\b/i.test(question),
  paid: /\b(?:pay|pays|paid|paying|payments?)\b/i.test(question),
});
type Wanted = ReturnType<typeof wanted>;

const MONTHS = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/g;
const SUM = /[$£€]\s?\d|\b\d+\.\d\d\b/;
const PAID = /\b(?:paid|received with thanks|receipt)\b/i;
const BILL = /\b(?:due|overdue|unpaid|pay by|please pay)\b/i;
// "Tomato" and "tomatoes" are one word. "Lawn" and "lawyer" are two.
const starts = (long: string, short: string) => short.length > 4 && long.length - short.length < 4 && long.startsWith(short.slice(0, -1));
const alike = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s` || starts(a, b) || starts(b, a);
// Where a company says how to reach it. It says nothing about his telephone.
const REACH = /\b(?:phone|telephone|tel|call)\b(?: us)?(?: on| at)?[:.]?\s*\(?\d{3}[)\s-]+\d/i;

// What she asks about, word by word: how rare each word is, and which papers have it.
function about(db: Db, scope: Scope, telling: string[]) {
  const of = telling.filter((w) => !SHAPE.has(w));
  const papers = db.prepare(`SELECT p.id, p.name, p.doc_date FROM papers p WHERE ${inScope} AND p.state = 'done'`).all({ archive: scope.archive_id, visit: scope.visit_id }) as { id: number; name: string; doc_date: string | null }[];
  const names = papers.map((p) => ({ id: p.id, words: wordsOf(p.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ')) }));
  const holding = db.prepare('SELECT DISTINCT c.paper_id AS id FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid WHERE chunks_fts MATCH ?');
  const words = (of.length ? of : telling).map((word) => {
    const same = others(word);
    const has = new Set((holding.all(same.map((w) => `"${w}"`).join(' OR ')) as { id: number }[]).map((r) => r.id));
    for (const n of names) if (n.words.some((a) => same.some((b) => alike(a, b)))) has.add(n.id);
    const many = papers.filter((p) => has.has(p.id)).length;
    return { same, has, worth: Math.log((papers.length + 1) / (many + 0.5)) };
  });
  const all = words.reduce((n, w) => n + w.worth, 0);
  // How much of what she asks about a paper speaks of, from 0 to 1. A word that is in none of his papers counts the most.
  return { words, papers: papers.map((p) => ({ ...p, fit: all > 0 ? words.reduce((n, w) => n + (w.has.has(p.id) ? w.worth : 0), 0) / all : 0 })) };
}
type About = ReturnType<typeof about>['words'];

// A voice note has no lines, so its sentences are taken.
function piecesOf(db: Db, paper_id: number, page: number, text: string): { start: number; end: number }[] {
  const lines = linesOf(db, paper_id, page);
  return lines.length ? lines : [...text.matchAll(/[^\n.!?]+[.!?]*/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

// The lines that answer best: the sum when she asks how much, the day when she asks when.
function bestWords(db: Db, paper_id: number, words: About, want: Wanted): { page: number; says: string; share: number } | null {
  const lines = [...pagesOf(db, paper_id)].flatMap(([page, text]) => piecesOf(db, paper_id, page, text).filter((l) => text.slice(l.start, l.end).trim()).map((l, i) => {
    const says = text.slice(l.start, l.end).trim();
    const reach = !want.number && REACH.test(says);
    const has = reach ? [] : wordsOf(says);
    // The name at the top of a letter tells her nothing by itself.
    const heading = says.split(/\s+/).length < 6 && !/[.!?]$/.test(says) && !SUM.test(says);
    const answers = (want.sum && SUM.test(says) ? 20 : 0) + (want.day && datesIn(says).length ? 10 : 0) + (want.paid && PAID.test(says) ? 5 : 0);
    const told = words.reduce((n, w) => n + (has.some((a) => w.same.some((b) => alike(a, b))) ? w.worth : 0), 0);
    const worth = answers + told - (heading || reach ? 40 : 0);
    return { told, page, text, start: l.start, end: l.end, worth, i };
  }));
  if (!lines.length) return null;
  const top = Math.max(...lines.map((l) => l.worth));
  const best = lines.filter((l) => l.worth > top - 0.01);
  const { page, text, i: at } = want.newest ? best.at(-1)! : best.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const here = lines.filter((l) => l.page === page);
  // Back to where the sentence starts and on to where it ends, if that is near.
  const ends = (i: number) => /[.!?:|]$/.test(text.slice(here[i].start, here[i].end).trimEnd()) || /\n\s*\n/.test(text.slice(here[i].end, here[i + 1]?.start));
  const near = (first: number, last: number) => here[last].end - here[first].start <= config.question_says_chars;
  let [first, last] = [at, at];
  while (first > 0 && !ends(first - 1) && near(first - 1, last)) first--;
  while (last < here.length - 1 && !ends(last) && near(first, last + 1)) last++;
  // How much and when are often said one after the other.
  if (want.sum && want.day && last < here.length - 1 && datesIn(text.slice(here[last + 1].start, here[last + 1].end)).length && near(first, last + 1)) last++;
  return { page, says: text.slice(here[first].start, here[last].end).trim(), share: Math.max(...lines.map((l) => l.told)) };
}

export async function askPapers(db: Db, scope: Scope, meaning: Meaning, question: string) {
  const telling = tellingWords(question);
  const want = wanted(question);
  const asked = (db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'question' AND at >= ?").get(new Date().setUTCHours(0, 0, 0, 0)) as { n: number }).n;
  logLine(db, { kind: 'question', text: 'a question was put to his papers', public: false });
  const { words, papers } = about(db, scope, telling);
  const most = Math.max(0, ...papers.map((p) => p.fit));
  if (most < config.question_fits) return { papers: [], only_bill: false };
  const { hits } = await searchBoth(db, scope, asked < config.questions_by_meaning_per_day ? meaning : null, telling.join(' '), question);
  const place = new Map(hits.map((h, i) => [h.paper_id, i]));
  const fits = papers.filter((p) => p.fit >= config.question_fits && p.fit > most - 0.25).flatMap((p) => {
    const best = bestWords(db, p.id, words, want);
    if (!best) return [];
    const text = [...pagesOf(db, p.id).values()].join('\n');
    const paid = PAID.test(text);
    return [{ ...p, ...best, date: p.doc_date ?? '', paid, bill: !paid && BILL.test(text), sum: SUM.test(best.says), ends: want.ended && endsIt(best.says, text), place: place.get(p.id) ?? 1000 }];
  });
  // Said in one line is better than here and there on the page. Of what is left, what she asks for comes first.
  const share = Math.max(0, ...fits.map((f) => f.share));
  let found = fits.filter((f) => f.share >= share / 2);
  const keep = (test: (f: (typeof found)[number]) => boolean) => { if (found.some(test)) found = found.filter(test); };
  if (want.sum) keep((f) => f.sum);
  if (want.paid) keep((f) => f.paid || f.bill);
  const first = (a: boolean, b: boolean) => Number(b) - Number(a);
  found.sort((a, b) => (want.paid ? first(a.paid, b.paid) : 0) || (want.ended ? first(a.ends, b.ends) : 0) || (want.newest ? b.date.localeCompare(a.date) : 0) || b.fit - a.fit || a.place - b.place || b.date.localeCompare(a.date));
  // Bills that say the same thing year after year are one answer, and so are two copies of one letter.
  const kinds = new Map<string, (typeof found)[number]>();
  for (const f of found) {
    const kind = f.bill || SUM.test(f.says) ? f.says.replace(MONTHS, '').replace(/[\d.,\s]+/g, ' ').toLowerCase() : f.says.replace(/\s+/g, ' ');
    const had = kinds.get(kind);
    if (!had || (f.date > had.date && f.fit >= had.fit)) kinds.set(kind, f);
  }
  const shown = [...kinds.values()].slice(0, config.question_papers_shown);
  return {
    papers: shown.map((f) => shownAt(db, f.id, { paper_id: f.id, page: f.page }, f.says)),
    only_bill: want.paid && shown.some((f) => f.bill) && !shown.some((f) => f.paid),
  };
}
