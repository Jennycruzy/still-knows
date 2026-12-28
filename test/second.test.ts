import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide, papersReach, type Letter } from '../src/home/decide.ts';
import { type Period } from '../src/home/facts.ts';
import { putFrom, yesReader, type Open } from './letters.ts';
import { freshDb, shelveWalter } from './shelf.ts';

// Sixty letters laid out the way real ones are: sums in columns, last year's payment, a reminder for a bill already kept.
// Each comes with the reading a careful reader would make and a claim. Where the papers do not settle it, the claim is the likeliest wrong one.

type Sent = {
  name: string; right_answer: 'not_owed' | 'owed' | 'cant_tell'; letter: string;
  read: Record<'sender' | 'creditor' | 'amount' | 'account' | 'period_start' | 'period_end', string | null>;
  claim: Open['proposal'];
};
const SENT = JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/second-letters.json'), 'utf8')) as Sent[];

const scope = { archive_id: FAMILY, visit_id: FAMILY };
const db = freshDb();
const papers = shelveWalter(db);
const textOf = (name: string) => (db.prepare('SELECT group_concat(text, char(10)) AS t FROM chunks WHERE paper_id = ?').get(papers.get(name)!) as { t: string | null }).t ?? '';

export async function run(o: Sent) {
  const name = /\b(?:Walter|W\.?|Mr\.?) Pruett\b/.exec(o.letter)?.[0] ?? null;
  const letter = { ...o.read, name, text: o.letter } as Letter;
  const months = o.read.period_start ? [o.read.period_start, o.read.period_end] as Period : null;
  const row = o.claim.answer === 'owed' ? 'owed' : o.claim.reason!;
  return decide({
    db, scope, letter, put: putFrom(db, papers, o.claim), ask: yesReader(row, months, textOf(o.claim.proof), o.read.amount),
    papers_reach: papersReach(db, scope, letter, Date.now(), '2026-12-28').last, unchanged: () => true,
  });
}

// His papers end these more than a year before the last month charged, and that is as far as an ending is trusted.
const TOO_LONG_AFTER = ['letter 05', 'letter 09', 'letter 16', 'letter 40', 'letter 43'];

test('sixty letters, with a second reader that agrees: every true answer gets through but those too long after he left', async () => {
  const held: string[] = [];
  const wrong: string[] = [];
  assert.equal(SENT.length, 60);
  for (const o of SENT) {
    const d = await run(o);
    const failed = d.checks.filter((c) => !c.passed).map((c) => c.check);
    if (d.answer !== o.right_answer) (d.answer === 'cant_tell' ? held : wrong).push(`${o.name}: ${failed.join(', ')}`);
  }
  assert.deepEqual({ held, wrong }, { held: TOO_LONG_AFTER.map((name) => `${name}: dates_fit`), wrong: [] });
});
