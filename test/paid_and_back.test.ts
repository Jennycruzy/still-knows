import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide } from '../src/home/decide.ts';
import { periodIn } from '../src/home/facts.ts';
import { pointAt, readAs, yesReader } from './letters.ts';
import { freshDb, shelve, type Shelved } from './shelf.ts';

// A charge for one day, and his receipt for it. The second reader agrees to everything, so the plain checks have to stop what is wrong alone.

const FIRM = 'Moss End Coal Yard';
const HIM = 'Walter Pruett, 118 Tamarack Road';
const LETTER = `${FIRM}\n30 November 2026\n${HIM}\nAccount ME-612\nCoal delivered on 9 February 2011: $84.00\nWe have no payment for it.`;
const QUOTE = 'Received with thanks $84.00 on account ME-612 for the delivery of 9 February 2011.';
const receipt: Shelved = { name: 'coal receipt.jpg', how: 'ocr', date: '2011-02-21', text: `${FIRM}\n21 February 2011\n${HIM}\n${QUOTE}` };

async function ask(others: Shelved[] = [], letterText = LETTER, proof = receipt) {
  const db = freshDb();
  const scope = { archive_id: FAMILY, visit_id: FAMILY };
  const id = shelve(db, proof);
  for (const p of others) shelve(db, p);
  const letter = readAs(letterText, FIRM, FIRM);
  const day = letter.period_start ? [letter.period_start, letter.period_end!] as [string, string] : null;
  const d = await decide({
    db, scope, letter, papers_reach: '2016-12-11', came_in: '2026-12-28', unchanged: () => true, ask: yesReader('paid', day, proof.text, '84.00'),
    put: { answer: 'not_owed', reason: 'paid', ruled_out: null, proof_paper_id: id, pointer: pointAt(db, id, QUOTE), quote: QUOTE, proof2_paper_id: null, pointer2: null, quote2: null, clues: [] },
  });
  return { answer: d.answer, failed: d.checks.filter((c) => !c.passed).map((c) => c.check), words: d.words };
}
const paper = (text: string, date: string | null = '2011-03-04'): Shelved => ({ name: 'later.txt', text, date });

test('one delivery on one day, with the receipt for it, is not owed', async () => {
  assert.deepEqual(await ask().then((d) => [d.answer, d.failed]), ['not_owed', []]);
  const quiet = [paper(`${FIRM}\nAccount ME-612\nYour next coal comes on Friday.`), paper(`${FIRM}\nThe cheque of 2009 was returned.`, '2009-05-05'), paper('Harbour Bank\nYour cheque for $12.00 to the florist was returned unpaid.')];
  assert.equal((await ask(quiet)).answer, 'not_owed');
});

test('a payment that came back is never called paid, however it is put', async () => {
  for (const words of [
    `${FIRM}\nYour bank has sent your cheque number 71 back to us.`,
    `Account ME-612\nThe cheque for $84.00 was returned unpaid.`,
    'Harbour Bank\nYour cheque no. 71 for $84.00 to Moss End was returned on 1 March because funds were low.',
    `${FIRM}\nYour payment of $84.00 has bounced.`,
    `${FIRM}\nMarked insufficient funds. It still stands.`,
    `${FIRM}\nWe had to accept a reversed payment this week.`,
  ]) {
    for (const date of ['2011-03-04', null]) {
      const d = await ask([paper(words, date)]);
      assert.deepEqual([d.answer, d.failed], ['cant_tell', ['no_doubt']], words);
      assert.match(d.words, /may say the money went back \(later\.txt\)/);
    }
  }
});

test('a receipt for another day, or a letter with two days, a balance date or a day to come, is no proof', async () => {
  const other = { ...receipt, text: receipt.text.replace('9 February 2011', '9 February 2010') };
  assert.equal((await ask([], LETTER, other)).answer, 'cant_tell');
  assert.equal((await ask([], LETTER, { ...receipt, date: '2011-02-01' })).answer, 'cant_tell');
  for (const line of ['Coal delivered on 9 February 2011 and 3 May 2011: $84.00', 'Coal delivered on 9 and 23 February 2011: $84.00', 'Coal delivered on 2011-02-09 and 2011-05-03: $84.00', 'Balance as at 9 February 2011: $84.00', 'Coal will be delivered by 9 February 2011: $84.00']) {
    const d = await ask([], LETTER.replace('Coal delivered on 9 February 2011: $84.00', line));
    assert.equal(d.answer, 'cant_tell', line);
  }
});

test('two days joined by "and" are a stretch of time only after "between"', () => {
  const stretch = ['2011-02-09', '2011-05-03'];
  for (const text of ['between 9 February 2011 and 3 May 2011', 'from 9 February to 3 May 2011', '9 February 2011 until 3 May 2011', 'Between February 9 and May 3, 2011']) assert.deepEqual(periodIn(text), stretch, text);
  for (const text of ['on 9 February 2011 and 3 May 2011', 'on February 9 and May 3, 2011', 'on 9 and 23 February 2011']) assert.equal(periodIn(text), null, text);
  assert.deepEqual(periodIn('for April and May 2011'), ['2011-04-01', '2011-05-31']);
});
