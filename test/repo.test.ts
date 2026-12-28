import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const heads = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);

test('readme-order: what it does comes first, how it is built comes after', () => {
  const order = ['Judges start here', 'What it does', 'Measured, not guessed', 'Three answers, and why code decides', 'One case, four doors', 'How it is built', 'Safe by design', 'What we found building on Sprites', 'Limits', 'Run it yourself', 'A copy for your own family', 'Licence'];
  assert.deepEqual(heads, order);
  const first = readme.split('## Three answers')[0];
  assert.doesNotMatch(first, /secur|filing|connector|gateway|sandbox|vault|no keys/i);
  assert.match(readme.split('\n## ')[0], /two-papers\.png/, 'his old paper beside the letter is the first thing seen');
});

test('every link in the README leads somewhere', () => {
  const links = [...readme.matchAll(/\]\(([^)#]+)\)|src="([^"]+)"/g)].map((m) => m[1] ?? m[2]).filter((l) => !l.startsWith('http'));
  assert.ok(links.length > 30);
  assert.deepEqual(links.filter((l) => !existsSync(join(root, l))), []);
  const anchors = [...readme.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w -]/g, '').replace(/ /g, '-'));
  for (const [, to] of readme.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(anchors.includes(to), to);
});

test('repo-word-search: no key, no private address and no path of our own machines is in the repo', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter((f) => f && f !== 'test/repo.test.ts');
  const never = [/sk-[a-z0-9-]{16,}/i, /whsec_(?!plJ3nmyCDGBKInavdOK15jsl)[A-Za-z0-9+/]{20,}/, /\bBearer [A-Za-z0-9_-]{20,}/, /BEGIN [A-Z ]*PRIVATE KEY/, /@agentmail\.to/, /\.sprites\.app/, /\/root\/(?!\.ssh)/, /stillknows-private/, /v1\/gateway\/[a-z]+\/[A-Za-z0-9]{16,}/, /\bprobe\b|\bgate [0-9]|\bG(?:10|[0-9])\b(?!=)/];
  const found: string[] = [];
  for (const file of files) {
    const text = readFileSync(join(root, file)).toString('utf8');
    if (text.includes('\0') || text.includes('\ufffd')) continue; // a picture, a scan or an old letter
    for (const mark of never) for (const line of text.split('\n')) if (line.length < 2000 && mark.test(line)) found.push(`${file}: ${line.trim().slice(0, 120)}`);
  }
  assert.deepEqual(found, []);
});
