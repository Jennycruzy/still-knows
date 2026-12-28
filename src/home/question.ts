import { config } from '../config.ts';
import { logLine, type Db } from './db.ts';
import { searchBoth } from './meaning.ts';
import { pagesOf, type Hit, type Scope } from './search.ts';
import { linesOf, shownAt } from './view.ts';

// Her own question, put to his papers. It shows her where to look, in his words. It never says what is owed.

type Meaning = Parameters<typeof searchBoth>[2];

// These are in every letter, so they would only bring up the wrong ones.
const EVERYDAY = new Set('a an and any are as at be been but by can could dad dads did do does for from get got had has have he her him his how i if in is it its me my of on or our out she so still tell that the their them then there they this to up us was we were what when where which who why will with would you your'.split(' '));
export const tellingWords = (question: string) => {
  const all = question.toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}\p{N}]+(?:[-./][\p{L}\p{N}]+)*/gu) ?? [];
  const telling = all.filter((w) => !EVERYDAY.has(w));
  return telling.length ? telling : all;
};

const MONTHS = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/g;
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1))));

// The sentence that answers best.
function bestWords(db: Db, hit: Hit, telling: string[]): string | null {
  const { page = 1, char_start = 0, char_end = Infinity } = hit.pointer;
  const text = pagesOf(db, hit.paper_id).get(page) ?? '';
  const lines = linesOf(db, hit.paper_id, page).filter((l) => l.start < char_end && l.end > char_start && text.slice(l.start, l.end).trim());
  const worth = lines.map((l) => {
    const says = text.slice(l.start, l.end).trim();
    const words = tellingWords(says);
    // The name at the top of a letter tells her nothing by itself.
    const heading = says.split(/\s+/).length < 6 && !/[.!?]$/.test(says);
    return telling.filter((t) => words.some((w) => alike(w, t))).length * 1000 + (l.end - l.start) - (heading ? 5000 : 0);
  });
  const at = worth.indexOf(Math.max(...worth));
  if (at < 0) return null;
  // Back to where the sentence starts and on to where it ends, if that is near.
  const ends = (i: number) => /[.!?:]$/.test(text.slice(lines[i].start, lines[i].end).trimEnd()) || /\n\s*\n/.test(text.slice(lines[i].end, lines[i + 1]?.start));
  let [first, last] = [at, at];
  while (first > 0 && !ends(first - 1) && lines[last].end - lines[first - 1].start <= config.question_says_chars) first--;
  while (last < lines.length - 1 && !ends(last) && lines[last + 1].end - lines[first].start <= config.question_says_chars) last++;
  return text.slice(lines[first].start, lines[last].end).trim();
}

export async function askPapers(db: Db, scope: Scope, meaning: Meaning, question: string) {
  const telling = tellingWords(question);
  const asked = (db.prepare("SELECT count(*) AS n FROM log WHERE kind = 'question' AND at >= ?").get(new Date().setUTCHours(0, 0, 0, 0)) as { n: number }).n;
  logLine(db, { kind: 'question', text: 'a question was put to his papers', public: false });
  const { hits } = await searchBoth(db, scope, asked < config.questions_by_meaning_per_day ? meaning : null, telling.join(' '), question);
  const found = hits.flatMap((hit) => {
    const says = bestWords(db, hit, telling);
    return says ? [{ hit, says, date: (db.prepare('SELECT doc_date FROM papers WHERE id = ?').get(hit.paper_id) as { doc_date: string | null }).doc_date ?? '' }] : [];
  });
  // Bills that say the same thing year after year are one answer, and the newest of them is the one to show.
  const kinds = new Map<string | number, (typeof found)[number]>();
  for (const f of found) {
    const kind = /[$£€]\s?\d/.test(f.says) ? f.says.replace(MONTHS, '').replace(/[\d.,\s]+/g, ' ').toLowerCase() : f.hit.paper_id;
    const had = kinds.get(kind);
    if (!had || f.date > had.date) kinds.set(kind, f);
  }
  return [...kinds.values()].slice(0, config.question_papers_shown).map(({ hit, says }) => shownAt(db, hit.paper_id, hit.pointer, says));
}
