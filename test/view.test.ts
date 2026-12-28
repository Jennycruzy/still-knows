import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shownAt, underline } from '../src/home/view.ts';
import { freshDb, shelve } from './shelf.ts';

test('the pencil goes under the words themselves, however wide their letters are', () => {
  const text = 'Minimum mmmm $11.11 ill';
  const [mark] = underline(text, [{ start: 0, end: text.length, box: [0, 0.1, 1, 0.12] }], [{ start: 13, end: 19 }], false);
  // In Helvetica the sum starts at 0.665 of this line and ends at 0.921. Counting letters would say 0.565 and 0.826.
  assert.ok(Math.abs(mark[0] - 0.665) < 0.02 && Math.abs(mark[2] - 0.921) < 0.02, String(mark));
  const whole = underline(text, [{ start: 0, end: text.length, box: [0.2, 0.1, 0.8, 0.12] }], [{ start: 0, end: 99 }], false);
  assert.deepEqual(whole, [[0.2, 0.1, 0.8, 0.12]]);
});

test('words quoted up to the middle of a sentence are shown to the end of it, and no further', () => {
  const db = freshDb();
  const id = shelve(db, { name: 'water june.txt', text: '10 July 2026\n$44.10 is due for water, account 3381-07, 1 April to 30\nJune 2026, less $1.50 paid. Pay by 1 August.' });
  const says = (quote: string) => shownAt(db, id, { paper_id: id, page: 1, char_start: 0, char_end: 999 }, quote).says;
  assert.equal(says('account 3381-07, 1 April to 30'), 'account 3381-07, 1 April to 30 June 2026, less $1.50 paid.');
  assert.equal(says('Pay by 1 August.'), 'Pay by 1 August.');
  assert.equal(says('words that are not there'), 'words that are not there');
});

test('a speck on a leaning photo does not tilt the pencil', () => {
  const boxes = [[0.182, 0.1965, 0.426, 0.218], [0.181, 0.24, 0.319, 0.257], [0.177, 0.33, 0.45, 0.35], [0.1765, 0.3735, 0.7888, 0.4042]];
  const lean = (of: number[][]) => underline('0123456789'.repeat(9), of.map((box, i) => ({ start: i * 10, end: i * 10 + 9, box: box as [number, number, number, number] })), [{ start: 30, end: 39 }], true)[0][4];
  assert.ok(lean(boxes) > 0.01);
  assert.equal(lean([...boxes, [0.2631, 0.2458, 0.2658, 0.2473]]), lean(boxes));
});

test('a big heading in the middle of a scan does not tilt the pencil through the words', () => {
  // Read from a scan that was turned by half a degree: a heading, a line under it, then four lines on one margin.
  const boxes = [[0.2754, 0.1335, 0.7312, 0.1667], [0.4454, 0.1928, 0.5604, 0.2084], [0.1242, 0.2573, 0.25, 0.2741], [0.1231, 0.3062, 0.4465, 0.3259], [0.1223, 0.3563, 0.8662, 0.3828], [0.1227, 0.3848, 0.5215, 0.408]];
  const [mark] = underline('0123456789'.repeat(9), boxes.map((box, i) => ({ start: i * 10, end: i * 10 + 9, box: box as [number, number, number, number] })), [{ start: 40, end: 49 }], true);
  assert.ok(mark[4] > 0.004 && mark[4] < 0.018, String(mark[4]));
});
