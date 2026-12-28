import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide, papersReach, type Letter } from '../src/home/decide.ts';
import { dayCharged, type Period } from '../src/home/facts.ts';
import { putFrom, yesReader, type Open } from './letters.ts';
import { freshDb, shelveWalter, wrapped } from './shelf.ts';

// Sixty letters laid out the way real ones are: sums in columns, last year's payment, a reminder for a bill already kept.
// Each comes with the reading a careful reader would make and a claim. Where the papers do not settle it, the claim is the likeliest wrong one.

type Sent = {
  name: string; right_answer: 'not_owed' | 'owed' | 'cant_tell'; letter: string;
  read: Record<'sender' | 'creditor' | 'amount' | 'account' | 'period_start' | 'period_end', string | null>;
  claim: Open['proposal'];
};
const SENT = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/second-letters.json'), 'utf8')) as Sent[];

const scope = { archive_id: FAMILY, visit_id: FAMILY };
type Lay = (text: string) => string;
function shelfOf(lay?: Lay) {
  const db = freshDb();
  const papers = shelveWalter(db, lay);
  const textOf = (name: string) => (db.prepare('SELECT group_concat(text, char(10)) AS t FROM chunks WHERE paper_id = ?').get(papers.get(name)!) as { t: string | null }).t ?? '';
  return { db, papers, textOf, lay: lay ?? ((text: string) => text) };
}
const plainShelf = shelfOf();

async function run(o: Sent, { db, papers, textOf, lay } = plainShelf) {
  const name = /\b(?:Walter|W\.?|Mr\.?) Pruett\b/.exec(o.letter)?.[0] ?? null;
  const letter = { ...o.read, name, text: lay(o.letter) } as Letter;
  const months = o.read.period_start ? [o.read.period_start, o.read.period_end] as Period : null;
  const row = o.claim.answer === 'owed' ? 'owed' : o.claim.reason!;
  return decide({
    db, scope, letter, put: putFrom(db, papers, o.claim), ask: yesReader(row, months, textOf(o.claim.proof), o.read.amount),
    papers_reach: papersReach(db, scope, letter, Date.now(), '2026-12-28').last, came_in: '2026-12-28', unchanged: () => true,
  });
}

// His letter to this magazine lies in a damaged file. It is found and shown, and it can never be the proof.
const DAMAGED = SENT.filter((o) => o.right_answer === 'cant_tell' && o.claim.proof === 'cancel magazine.doc');

async function misses(shelf = plainShelf): Promise<string[]> {
  const out: string[] = [];
  for (const o of SENT) {
    const d = await run(o, shelf);
    if (d.answer !== o.right_answer) out.push(`${o.name}: ${d.answer}, ${d.checks.filter((c) => !c.passed).map((c) => c.check).join(', ')}`);
  }
  return out;
}

test('sixty letters, with a second reader that agrees: every one comes out right', async () => {
  assert.equal(SENT.length, 60);
  assert.deepEqual(await misses(), []);
});

test('the same sixty come out the same however wide the page is', async () => {
  const out: string[] = [];
  for (const width of [84, 72, 60, 48]) out.push(...(await misses(shelfOf(wrapped(width)))).map((m) => `${width} to a line, ${m}`));
  assert.deepEqual(out, []);
});

test('a letter that leans on a damaged file says so, whatever the second reader thinks', async () => {
  assert.ok(DAMAGED.length > 1);
  for (const o of DAMAGED) {
    const d = await run(o);
    assert.deepEqual([d.answer, d.failed_check], ['cant_tell', 'proof_exists']);
    assert.match(d.words, /^I found cancel magazine\.doc, but the file is damaged/);
  }
});

test('the day of one delivery is read when no month is named, and never where the careful reading differs', () => {
  for (const o of SENT) {
    const day = dayCharged(o.letter);
    if (day) assert.deepEqual([o.read.period_start, o.read.period_end], day, o.name);
  }
  const day = (text: string) => dayCharged(`Coal and Oil\n30 November 2026\nDear Mr Pruett,\n${text}`);
  const third: Period = ['2012-11-03', '2012-11-03'];
  assert.deepEqual(day('3 November 2012   Oil delivered   $198.75\nBalance to pay: $198.75'), third);
  assert.deepEqual(day('We have no payment for our visit of 3 November 2012, $40.00.'), third);
  for (const text of [
    'Oil delivered 3 November 2012 $90.00\nOil delivered 9 January 2013 $108.75\nTotal $198.75',
    'Oil delivered 3 November 2012 $198.75\nPump, 9 January 2013 $60.00',
    'Oil delivered 3 November 2012 $198.75. Your next delivery is on 3 December 2012.',
    'Oil to be delivered by 3 November 2012 $198.75',
    'Delivery of 3 November 2012, paid 9 November 2012. Now due: $198.75',
    'Oil delivered in November 2012 $198.75',
    'Oil delivered 03/11/2012 $198.75',
    'Balance to pay: $198.75',
    'Balance as at 3 November 2012: $198.75',
    'Cheque of 3 November 2012 for $198.75 was not honoured.',
    'Your cheque for the delivery of 3 November 2012, $198.75, bounced.',
  ]) assert.equal(day(text)?.[0] === '2012-11-03' && day(text)?.[1] === '2012-11-03', false, text);
});
