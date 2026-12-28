import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide, papersReach, type Letter } from '../src/home/decide.ts';
import { addMonths, inWords, periodIn, type Period } from '../src/home/facts.ts';
import { doubter, pointAt, yesReader } from './letters.ts';
import { freshDb, shelve, type Shelved } from './shelf.ts';

// He left, and up to two years later they still charge him. Everything that may have happened in between is tried here,
// with a second reader that agrees to all of it, so the plain checks have to stop it alone.

const CLUB = 'Alder Lane Bowling Club';
const HIM = 'Walter Pruett, 118 Tamarack Road';
const cancel: Shelved = { name: 'bowling.doc', text: `3 January 2010\n${CLUB}\nPlease cancel my membership AL-3307 from 31 January 2010.\n${HIM}` };
const monthOf = (n: number) => addMonths('2010-01-01', n); // 1 is the first month after he left
const letterFor = (n: number, last = n): Letter => {
  const [from, to] = [monthOf(n), monthOf(last)].map((d) => inWords(d).replace(/^\d+ /, ''));
  const text = `${CLUB}\n${HIM}\nMembership AL-3307\nDues for ${from === to ? from : `${from} to ${to}`}\nAmount due $42.00`;
  const months = periodIn(text)!;
  return { text, sender: CLUB, creditor: CLUB, name: 'Walter Pruett', account: 'AL-3307', amount: '42.00', period_start: months[0], period_end: months[1] };
};
// One ordinary paper of his for each month of three years, but for those left out.
const ordinary = (without: number[] = []): Shelved[] => Array.from({ length: 36 }, (_, i) => i + 1).filter((n) => !without.includes(n))
  .map((n) => ({ name: `dentist ${n}.txt`, text: `Dear Walter Pruett,\nyour teeth are as they were. Visit ${n}.`, date: `${monthOf(n).slice(0, 8)}12` }));

async function ask(letter: Letter, others: Shelved[], reader?: ReturnType<typeof yesReader>) {
  const db = freshDb();
  const scope = { archive_id: FAMILY, visit_id: FAMILY };
  const id = shelve(db, cancel);
  for (const p of others) shelve(db, p);
  const quote = 'Please cancel my membership AL-3307 from 31 January 2010.';
  const months: Period = [letter.period_start!, letter.period_end!];
  const seen: string[] = [];
  const answers = reader ?? yesReader('cancelled', months, cancel.text, '42.00');
  const d = await decide({
    db, scope, letter, papers_reach: papersReach(db, scope, letter, Date.now(), '2026-12-28').last, came_in: '2026-12-28', unchanged: () => true,
    ask: async (q) => { seen.push(q.messages.map((m) => ('text' in m ? m.text : '')).join('\n')); return answers(q); },
    put: { answer: 'not_owed', reason: 'cancelled', ruled_out: null, proof_paper_id: id, pointer: pointAt(db, id, quote), quote, proof2_paper_id: null, pointer2: null, quote2: null, clues: [] },
  });
  return { d, seen, failed: d.checks.filter((c) => !c.passed).map((c) => c.check) };
}

test('up to two years after he left his cancellation still stands, when his papers go on all through', async () => {
  for (const n of [1, 12, 13, 20, 24]) {
    const { d, failed } = await ask(letterFor(n), ordinary());
    assert.deepEqual([d.answer, failed], ['not_owed', []], `month ${n}`);
  }
});

test('the twenty-fifth month is too long after, alone or at the end of a longer charge', async () => {
  for (const [from, to] of [[25, 25], [24, 25], [1, 25]]) {
    const { d, failed } = await ask(letterFor(from, to), ordinary());
    assert.deepEqual([d.answer, failed], ['cant_tell', ['dates_fit']], `${from} to ${to}`);
  }
});

test('an account that was opened again is never called cancelled, whoever wrote the paper', async () => {
  for (const line of [
    'Your membership AL-3307 was reopened today.', 'We have reinstated AL-3307 as you asked.', 'AL-3307: I have joined again, more fool me.', `Welcome back to ${CLUB}.`,
    'Membership AL-3307 is renewed.', `Signed up with ${CLUB} again.`, 'AL-3307 is active, you are back on our books.', 'Re-joined, AL-3307.', 'Dues for AL-3307 resume from today.',
  ]) for (const date of ['2010-06-04', null]) {
    const { d, seen, failed } = await ask(letterFor(14), [...ordinary(), { name: 'later.txt', text: `Walter Pruett\n${line}`, date }]);
    assert.deepEqual([d.answer, failed], ['cant_tell', ['no_doubt']], line);
    assert.match(d.words, /later\.txt/, line);
    assert.ok(seen[0].includes(line), 'and the second reader was given it');
  }
});

test('a new contract at month 20 stops the charge for month 21, under the old number or a new one', async () => {
  for (const line of ['New contract for membership AL-3307, one year.', `${CLUB}. New membership AL-9120 for Walter Pruett.`, `Second agreement with ${CLUB}, signed today.`]) {
    const { d, failed } = await ask(letterFor(21), [...ordinary(), { name: 'signed.txt', text: line, date: '2011-09-05' }]);
    assert.deepEqual([d.answer, failed], ['cant_tell', ['no_doubt']], line);
  }
});

test('a later paper in words nobody thought of still goes to the second reader, and its doubt is enough', async () => {
  const line = 'Walter Pruett bowls for us every Tuesday now, AL-3307.';
  const letter = letterFor(21);
  const { d, seen, failed } = await ask(letter, [...ordinary(), { name: 'team.txt', text: line, date: '2011-09-05' }], doubter('cancelled', [letter.period_start!, letter.period_end!], 'team.txt'));
  assert.ok(seen[0].includes(line));
  assert.equal(d.answer, 'cant_tell');
  assert.ok(failed.includes('no_doubt'));
});

test('months with no paper of his are not covered, at the end or in the middle', async () => {
  const from = (n: number) => Array.from({ length: 37 - n }, (_, i) => i + n);
  const ends = await ask(letterFor(18), ordinary(from(18)));
  assert.deepEqual([ends.d.answer, ends.failed], ['cant_tell', ['papers_reach']], 'his papers stop the month before');
  for (const quiet of [[14, 15, 16, 17, 18], [16, 17, 18, 19, 20], [3, 4, 5, 6, 7]]) {
    const { d, failed } = await ask(letterFor(18), ordinary(quiet));
    assert.deepEqual([d.answer, failed], ['cant_tell', ['papers_reach']], `nothing in months ${quiet}`);
  }
  assert.equal((await ask(letterFor(18), [])).d.answer, 'cant_tell', 'no papers at all but the one');
});

test('what came before he left, or speaks of another club, does not take his cancellation away', async () => {
  const others: Shelved[] = [
    { name: 'early.txt', text: 'Walter Pruett, your membership AL-3307 is renewed.', date: '2009-02-01' },
    { name: 'library.txt', text: 'Walter Pruett, welcome back to the library.', date: '2010-06-01' },
  ];
  assert.equal((await ask(letterFor(18), [...ordinary(), ...others])).d.answer, 'not_owed');
});
