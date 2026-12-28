import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { openFile } from '../src/reader/convert.ts';
import { OPEN } from '../test/letters.ts';
import { photo, WAYS } from '../test/make.ts';

// Prints each open letter, photographs it six ways and writes down the words the reader gets back.
// It needs the reader's own programs, so it runs where they are. The answers those words lead to are checked in test/decide.test.ts.

type Words = Record<string, Record<string, string>>;

async function some(first: number, step: number): Promise<Words> {
  const words: Words = {};
  for (let i = first; i < OPEN.length; i += step) {
    words[OPEN[i].name] = {};
    for (const way of WAYS) {
      const r = await openFile(photo(OPEN[i].letter, way), 'letter.jpg', { pages: 1, seconds: 90, soundSeconds: 1 });
      words[OPEN[i].name][way] = 'pages' in r ? r.pages[0].text : '';
    }
  }
  return words;
}

if (process.argv[2]) console.log(JSON.stringify(await some(Number(process.argv[2]), Number(process.argv[3]))));
else {
  const n = availableParallelism();
  const parts = await Promise.all(Array.from({ length: n }, (_, i) => promisify(execFile)(process.execPath, [import.meta.filename, String(i), String(n)], { maxBuffer: 1e8 })));
  const words: Words = Object.assign({}, ...parts.map((p) => JSON.parse(p.stdout)));
  writeFileSync(join(import.meta.dirname, 'photo-words.json'), `${JSON.stringify(Object.fromEntries(OPEN.map((o) => [o.name, words[o.name]])), null, 1)}\n`);
  console.log(`${OPEN.length} letters, ${WAYS.length} ways, read`);
}
