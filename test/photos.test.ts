import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leanOf, pagesFromTable, sureLetters } from '../src/reader/pages.ts';

// What the picture reader prints: level, page, block, paragraph, line, word, left, top, width, height, how sure, word.
const HEAD = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
const table = (words: [text: string, left: number, sure: number][]) =>
  [HEAD, '1\t1\t0\t0\t0\t0\t0\t0\t1000\t1000\t-1\t', ...words.map(([text, left, sure], i) => `5\t1\t1\t1\t1\t${i + 1}\t${left}\t100\t90\t30\t${sure}\t${text}`)].join('\n');
const read = (words: Parameters<typeof table>[0]) => pagesFromTable(table(words), { rows: false, minSure: 20 })[0];

test('an email address in a photo is kept, even split in two and unsure', () => {
  assert.equal(read([['accounts', 100, 0], ['@brindlemoth.example', 195, 0]]).text, 'accounts@brindlemoth.example');
  assert.equal(read([['Write', 0, 95], ['to', 100, 95], ['a.b@c.example', 200, 0]]).text, 'Write to a.b@c.example');
});

test('other unsure words are still left out', () => {
  assert.equal(read([['Dear', 100, 96], ['~~|', 195, 3]]).text, 'Dear');
});

test('a slanted photo is measured by its longer lines, so it can be turned level', () => {
  const rows = (lines: number[][][]) => [HEAD, ...lines.flatMap((words, l) => words.map(([left, top], i) => `5\t1\t1\t1\t${l + 1}\t${i + 1}\t${left}\t${top}\t90\t30\t95\tword`))].join('\n');
  assert.equal(leanOf(rows([[[100, 200], [600, 200]], [[100, 300], [900, 300]]])), 0);
  const lean = leanOf(rows([[[100, 200], [1100, 113]], [[100, 300], [900, 230]], [[100, 400], [200, 460]]]));
  assert.ok(lean < -4.9 && lean > -5.1, String(lean));
  assert.equal(leanOf(rows([[[100, 200]]])), 0);
  assert.equal(leanOf(rows([[[100, 200], [300, 210]]])), 0, 'a few big words tell nothing');
});

test('of two readings the letters it is sure of are counted, and marks and guesses are not', () => {
  assert.equal(sureLetters(table([['Dear', 100, 96], ['$89.00', 195, 91], ['guess', 300, 40], ['--', 400, 95]])), 8);
});
