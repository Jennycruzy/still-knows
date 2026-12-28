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
