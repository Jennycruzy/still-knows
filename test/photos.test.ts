import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leanOf, levelWins, pagesFromTable, sureLetters } from '../src/reader/pages.ts';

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

test('a page turned level is taken when it sees as much as the slanted one, and left when it sees clearly less', () => {
  const slanted = table([['$38.00', 100, 93], ['unp', 200, 93], ['aid', 300, 95]]);
  assert.equal(levelWins(table([['$38.00', 100, 96], ['unpaid', 200, 96]]), slanted), true);
  assert.equal(levelWins(table([['$38.00', 100, 96]]), slanted), false);
});

test('a slanted line that was read in two pieces is one line again, and columns stay apart', () => {
  const word = (line: number, left: number, top: number, text: string) => `5\t1\t${line}\t1\t1\t1\t${left}\t${top}\t90\t30\t95\t${text}`;
  const page = (words: string[]) => pagesFromTable([HEAD, '1\t1\t0\t0\t0\t0\t0\t0\t1000\t1000\t-1\t', ...words.flatMap((w) => [w.replace(/^5/, '4').replace(/\S+$/, ''), w])].join('\n'), { rows: false, minSure: 20 })[0];
  const slanted = page([word(1, 300, 92, 'account'), word(2, 400, 88, 'LL-7731'), word(3, 100, 100, 'Your'), word(4, 200, 96, 'membership'), word(5, 100, 145, 'April')]);
  assert.equal(slanted.text.replace(/\n+/g, '\n'), 'Your membership account LL-7731\nApril');
  assert.deepEqual(slanted.lines.map((l) => slanted.text.slice(l.start, l.end)), ['Your membership account LL-7731', 'April']);
  assert.equal(page([word(1, 100, 100, 'Paid'), word(2, 400, 100, 'Owing')]).lines.length, 2);
});
