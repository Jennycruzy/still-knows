import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CaseRow } from '../src/home/cases.ts';
import { FAMILY, type Db } from '../src/home/db.ts';
import { asShown } from '../src/home/shown.ts';
import { freshDb, shelve, visitArchive } from './shelf.ts';

// The words of the answer, made to fit what lies on the screen and whose papers they are.

const NOW = new Date('2026-12-28T12:00:00Z');
const CLUB = "He cancelled in 2011. But his papers stop in 2016, so I can't see if he joined again. Check: any Evergreen card in his wallet, or a payment on a recent bank statement.";
const STOP = "His papers stop in 2016, so I can't see what came later.";

function caseOf(db: Db, who: string, name: string): CaseRow {
  const at = Date.now() + 1000;
  const id = Number(db.prepare('INSERT INTO cases(archive_id, visit_id, opened) VALUES (?,?,?)').run(who, who, at).lastInsertRowid);
  const paper = shelve(db, { name: `letter ${id}.jpg`, text: 'A letter', role: 'demand', archive: who });
  db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, name, received) VALUES (?,?,?,?,?)').run(id, who, paper, name, at);
  return db.prepare('SELECT * FROM cases WHERE id = ?').get(id) as CaseRow;
}
const bill = (db: Db, date: string, text = 'Walter Pruett. $31.00 is due.') => shelve(db, { name: `bill ${date} ${Math.random()}.txt`, text, date });

test('the few bills that came after his papers stop are named, and next year they are not called this year\'s', () => {
  const db = freshDb();
  const row = caseOf(db, FAMILY, 'Walter Pruett');
  assert.equal(asShown(db, row, NOW)(CLUB), CLUB, 'with nothing later there is nothing to name');
  bill(db, '2016-12-11');
  bill(db, '2026-10-01', 'Ruth Hale. $12.00 is due.');
  assert.equal(asShown(db, row, NOW)(STOP), STOP, 'the same year, or somebody else');
  bill(db, '2026-10-02');
  assert.equal(asShown(db, row, NOW)(STOP), "Apart from one bill from this year, his papers stop in 2016, so I can't see what came later.");
  for (const d of ['2026-10-03', '2026-10-05', '2026-10-09']) bill(db, d);
  assert.equal(asShown(db, row, NOW)(STOP), "Apart from a few bills from this year, his papers stop in 2016, so I can't see what came later.");
  assert.match(String(asShown(db, row, NOW)(CLUB)), /^He cancelled in 2011\. But apart from a few bills from this year, his papers stop in 2016, so I can't see if he joined again\./);
  assert.match(String(asShown(db, row, new Date('2027-01-02T00:00:00Z'))(STOP)), /^Apart from a few bills from 2026, his papers stop/);
  bill(db, '2025-05-01', 'Walter Pruett. The tomatoes did well.');
  assert.match(String(asShown(db, row, NOW)(STOP)), /^Apart from a few papers from 2025 to 2026, his/);
});

test('a visitor\'s own family is spoken of by name, or as "their"', () => {
  const db = freshDb();
  const shown = asShown(db, caseOf(db, visitArchive(db), 'Ruth Hale'), NOW);
  assert.equal(shown(CLUB), "Ruth Hale cancelled in 2011. But their papers stop in 2016, so I can't see if they joined again. Check: any Evergreen card in their wallet, or a payment on a recent bank statement.");
  for (const [was, is] of [
    ['He cancelled this in 2009, before the months they are charging for. Here is his letter.', 'Ruth Hale cancelled this in 2009, before the months they are charging for. Here is that letter.'],
    ['This account is not his. Here is the paper that says whose it is, and one with his own number.', 'This account is not theirs. Here is the paper that says whose it is, and one with their own number.'],
    ["I have no dated papers of his yet, so I can't see what came later.", "I have no dated papers of theirs yet, so I can't see what came later."],
    ['He ended it long before, and after June 2010 there are months with no paper of his.', 'Ruth Hale ended it long before, and after June 2010 there are months with no paper of theirs.'],
    ['I found his cancel.doc, but the file is damaged and I could only read parts of it.', 'I found his cancel.doc, but the file is damaged and I could only read parts of it.'],
    ['His papers cover those months.', 'Their papers cover those months.'],
  ]) assert.equal(shown(was), is);
  assert.equal(shown(null), null);
});
