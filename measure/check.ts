import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { totals, type Result, type SetLetter } from '../src/home/run_set.ts';

// Counts a published letter run again from its own rows, and holds each row against the letter's right answer.
//   node measure/check.ts <letters.json> <result.json>

export function wrongIn(letters: SetLetter[], run: { results: Result[] } & Record<string, unknown>): string[] {
  const { results, ...said } = run;
  const wrong: string[] = [];
  const counted: Record<string, unknown> = JSON.parse(JSON.stringify(totals(results)));
  for (const key of Object.keys(counted)) if (!isDeepStrictEqual(counted[key], said[key])) wrong.push(`${key}: it says ${JSON.stringify(said[key])}, the rows give ${JSON.stringify(counted[key])}`);
  const names = new Set(results.map((r) => r.name));
  if (names.size !== results.length) wrong.push('a letter is counted twice');
  for (const one of letters) {
    const r = results.find((x) => x.name === one.name);
    if (!r) wrong.push(`${one.name}: no row`);
    else if (r.right !== one.right_answer) wrong.push(`${one.name}: the row says ${r.right}, the letter says ${one.right_answer}`);
    else if (one.right_proof && r.got !== 'not_run' && r.right_proof !== (r.proof === one.right_proof)) wrong.push(`${one.name}: the paper is marked wrongly`);
  }
  if (results.length !== letters.length) wrong.push(`${results.length} rows for ${letters.length} letters`);
  return wrong;
}

if (import.meta.main) {
  const [letters, run] = process.argv.slice(2, 4).map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const wrong = wrongIn(letters, run);
  const { results: _, misses, ...figures } = run;
  console.log(wrong.length ? wrong.join('\n') : 'Every figure follows from the rows.', '\n', figures, misses);
  process.exitCode = wrong.length ? 1 : 0;
}
