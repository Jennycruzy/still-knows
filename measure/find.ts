import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAMILY } from '../src/home/db.ts';
import { meaningFromStart, placeNew, searchBoth } from '../src/home/meaning.ts';
import { freshDb, shelveWalter } from '../test/shelf.ts';

// Can his old paper be found from a letter that does not use its words? Each letter goes in whole, as it came, with no model in between.
// The letters were written by a separate model that saw the papers but neither search. 24 of the 30 leave out the old company's name.

type Letter = { letter: string; right: string[]; same_name: boolean };
const letters = JSON.parse(readFileSync(join(import.meta.dirname, 'other-words.json'), 'utf8')) as Letter[];
const db = freshDb();
const papers = shelveWalter(db).size;
const live = meaningFromStart(process.env);
if (!live) throw new Error('set MEANING_URL');
// Its own space, so a measurement never touches the papers of the running house.
const meaning: typeof live = { ...live, put: (_, pieces) => live.put('measure', pieces), near: (_, texts) => live.near('measure', texts) };
await placeNew(db, meaning);
await new Promise((ok) => setTimeout(ok, 12_000)); // new papers take a few seconds to show up there

const rows = [];
for (const l of letters) {
  const placeOf = async (m: typeof live | null) => {
    const { hits, meaning_used } = await searchBoth(db, { archive_id: FAMILY, visit_id: FAMILY }, m, l.letter);
    if (m && !meaning_used) throw new Error('the meaning search was away');
    return hits.findIndex((h) => l.right.includes(h.name)) + 1 || null;
  };
  rows.push({ right: l.right[0], same_name: l.same_name, words_only: await placeOf(null), words_and_meaning: await placeOf(meaning) });
}
await live.empty('measure');
const within = (key: 'words_only' | 'words_and_meaning', k: number) => rows.filter((r) => r[key] !== null && r[key]! <= k).length;
const totals = Object.fromEntries((['words_only', 'words_and_meaning'] as const).map((key) => [key, { first: within(key, 1), top_3: within(key, 3), top_10: within(key, 10) }]));
const out = { run: new Date().toISOString(), papers, letters: letters.length, totals, rows };
writeFileSync(join(import.meta.dirname, 'find-result.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log(JSON.stringify(totals));
