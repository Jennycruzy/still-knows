import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pagesFromTable } from '../src/reader/pages.ts';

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
