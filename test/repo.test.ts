import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const heads = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);

test('readme-order: what it does comes first, how it is built comes after', () => {
  const order = ['Judges start here', 'What it does', 'Why this needs Sprites', 'What happens to a letter', 'Cases you can try', 'Why code decides', 'Measured, not guessed', 'The five connectors', 'Safe by design', 'Run it', 'Limits'];
  assert.deepEqual(heads, order);
  const first = readme.split('## Why this needs Sprites')[0];
  assert.doesNotMatch(first, /secur|filing|connector|gateway|sandbox|vault|no keys/i);
  assert.match(readme.split('\n## ')[0], /two-papers\.png/, 'his old paper beside the letter is the first thing seen');
});

test('every link in the README and its pages leads somewhere, and each page is linked once', () => {
  const pages = readdirSync(join(root, 'docs')).map((f) => `docs/${f}`);
  for (const page of ['README.md', ...pages]) {
    const text = readFileSync(join(root, page), 'utf8');
    const links = [...text.matchAll(/\]\(([^)#]+)\)/g)].map((m) => m[1]).filter((l) => !l.startsWith('http'));
    assert.deepEqual(links.filter((l) => !existsSync(join(root, dirname(page), l))), [], page);
    assert.doesNotMatch(text, /\]\(#/, page);
  }
  for (const page of pages) assert.equal(readme.split(`](${page})`).length, 2, page);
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
