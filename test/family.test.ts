import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, checkEverydayPaper } from '../fixtures/build.ts';
import { everyday } from '../fixtures/everyday.ts';
import { HOUSE, inWords, PAPERS, SAMPLES, WALTER, type Paper } from '../fixtures/family.ts';
import { openFile } from '../src/reader/convert.ts';

const all = [...PAPERS, ...everyday()];
const words = (p: Paper) => p.text.join('\n');
const paper = (name: string) => PAPERS.find((p) => p.name === name)!;

test('the whole computer: about 480 files, each with its own place and name', () => {
  assert.ok(all.length > 440 && all.length < 500, String(all.length));
  assert.equal(new Set(all.map((p) => `${p.folder}/${p.name}`.toLowerCase())).size, all.length);
});

test('no everyday paper names a company that matters, and none is newer than the last paper', () => {
  for (const p of everyday()) checkEverydayPaper(p);
  for (const p of all) assert.ok(p.date <= '2016-12-11' || p.folder === 'Carol kept 2026', `${p.name} ${p.date}`);
});

test('nothing in it could belong to a real person', () => {
  for (const p of [...all, ...SAMPLES.map((s) => ({ ...s, name: s.id }) as unknown as Paper)]) {
    const text = [words(p), p.mail?.from, p.mail?.to].join('\n');
    for (const [phone] of text.matchAll(/\b\d{3}-\d{4}\b/g)) assert.match(phone, /^555-01\d\d$/, p.name);
    for (const [mail] of text.matchAll(/\S+@\S+/g)) assert.match(mail, /\.example[>.]?$/, p.name);
    assert.doesNotMatch(text, /\b[A-Z]{2} \d{5}\b|\b\d{3}-\d{2}-\d{4}\b|https?:/, p.name);
    assert.doesNotMatch(text, /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/, p.name);
  }
});

test('every year from 1996 to 2016 has three papers with his name or address and a date inside', () => {
  for (let year = 1996; year <= 2016; year++) {
    const dated = all.filter((p) => p.date.startsWith(String(year)) && words(p).includes(inWords(p.date)) && (words(p).includes(WALTER) || words(p).includes(HOUSE)) && !p.name.startsWith('Copy of '));
    assert.ok(dated.length >= 3, `${year}: ${dated.length}`);
  }
});

test('nothing from Pinefield after he left', () => {
  const his = all.filter((p) => /pinefield|PF-\d/i.test(words(p) + p.name));
  assert.ok(his.length >= 5);
  for (const p of his) assert.ok(p.date <= '2009-11-03' && words(p).includes(inWords(p.date)), p.name);
});

test('the words that settle each sample letter', () => {
  assert.ok(words(paper('cancel pinefield.doc')).includes('Please cancel my membership, account PF-20417, from 30 November 2009.'));
  assert.ok(words(paper('water apr-jun 2026.jpg')).includes('account 3381-07'));
  assert.ok(words(paper('evergreen cancel.doc')).includes('EM-5530'));
  assert.deepEqual(paper('Copy of cancel pinefield.doc').text, paper('cancel pinefield.doc').text);
});

const missing = ['soffice', 'pdftoppm', 'magick', 'tesseract'].filter((t) => {
  try {
    return !execFileSync('which', [t]);
  } catch {
    return true;
  }
});

test('pointer-roundtrip', { skip: missing.length ? `needs ${missing.join(', ')}` : false }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'walter-'));
  build(root, PAPERS);
  const flat = (s: string) => s.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const how = { doc: 'converted', xls: 'converted', wps: 'converted', txt: 'text', eml: 'text', pdf: 'text', jpg: 'ocr', tif: 'ocr' };
  for (const p of PAPERS) {
    await t.test(`${p.folder}/${p.name}`, async () => {
      const path = join(root, p.folder, p.name);
      assert.equal(statSync(path).mtime.toISOString().slice(0, 10), p.date);
      const r = await openFile(readFileSync(path), p.name, { pages: 10, seconds: 90, soundSeconds: 120 });
      assert.equal(r.how, p.locked ? 'locked' : p.cut ? 'salvaged' : how[p.as]);
      if (!('pages' in r)) return;
      const read = flat(r.pages.map((page) => page.text).join('\n'));
      // From a damaged file only whole sentences come back.
      for (const line of p.cut ? p.text.slice(2) : p.text) assert.ok(read.includes(flat(line)), `lost "${line}" from:\n${read}`);
      for (const c of r.chunks) assert.equal(r.pages[c.page - 1].text.slice(c.char_start, c.char_end), c.text);
    });
  }
});
