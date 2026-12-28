import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const { rows } = JSON.parse(readFileSync(join(root, 'measure/formats-result.json'), 'utf8')) as { rows: { kind: string; file: string; made: string; result: string }[] };
const readme = readFileSync(join(root, 'README.md'), 'utf8');

test('formats-table: the README lists each kind just as the closed reader answered', () => {
  const part = readme.split('### Files it has opened')[1].split('\n## ')[0];
  const table = part.split('\n').filter((l) => l.startsWith('| ')).slice(1).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  assert.deepEqual(table, rows.map((r) => [r.kind, `\`${r.file}\``, r.made, r.result]));
  assert.ok(rows.filter((r) => r.result === 'opened').length > 30);
  // Anything counted outside the table must be a kind in it.
  const opened = new Set(rows.filter((r) => r.result === 'opened').map((r) => r.kind));
  for (const kind of ['Word 6', 'Word 95', 'Word 97', 'Works 4', 'WordPerfect 5.1', 'Lotus 1-2-3, .wk1']) assert.ok(opened.has(kind), kind);
});
