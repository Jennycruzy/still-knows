import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { FAMILY } from '../src/home/db.ts';
import { allPapers, openPaper, pagesOf, papersThatMatter, searchPapers } from '../src/home/search.ts';
import { letterText } from './desk.ts';
import { freshDb, shelve, shelveWalter, visitArchive } from './shelf.ts';

const db = freshDb();
const ids = shelveWalter(db);
const walter = { archive_id: FAMILY, visit_id: FAMILY };
const names = (words: string, more = {}) => searchPapers(db, walter, { words, ...more }).map((h) => h.name);

test('search finds the Pinefield letter, by name, by number and by what it says', () => {
  for (const words of ['Pinefield Health Club', 'PF-20417', 'Pinefield cancel', 'cancelled membership PF-20417 November 2009']) {
    assert.ok(names(words).slice(0, 4).includes('cancel pinefield.doc'), `${words}: ${names(words)}`);
  }
  assert.ok(searchPapers(db, walter, { words: 'Pinefield' }).length <= config.search_hits_max);
});

test('every hit points at the exact words it shows', () => {
  for (const hit of searchPapers(db, walter, { words: 'water account 3381-07' })) {
    const { page, char_start, char_end } = hit.pointer;
    assert.equal(pagesOf(db, hit.paper_id).get(page!)!.slice(char_start, char_end), hit.snippet, hit.name);
  }
});

test('years and kinds narrow a search', () => {
  assert.deepEqual(names('Tarnbeck Water', { year_from: 2026 }), ['water apr-jun 2026.jpg']);
  assert.ok(names('Tarnbeck Water', { year_to: 1998 }).includes('water new number.tif'));
  for (const h of searchPapers(db, walter, { words: 'cancel', kind: 'text' })) assert.equal(db.prepare('SELECT how FROM papers WHERE id = ?').get(h.paper_id)!.how, 'text');
});

test('search words are only words', () => {
  for (const words of ['" OR 1=1', 'text:cancel', 'NEAR(a b)', '*', '^', '((', "'; DROP TABLE papers; --", '-']) assert.ok(Array.isArray(names(words)), words);
});

test('one visit never finds the papers of another, and no letter that asks for money is ever found', () => {
  const [a, b] = [visitArchive(db, 'a'.repeat(43)), visitArchive(db, 'b'.repeat(43))];
  const mine = shelve(db, { name: 'mine.txt', text: 'Zebra Club membership ZC-1', archive: a });
  const demand = shelve(db, { name: 'demand.jpg', text: 'Zebra Club wants money', archive: a, role: 'demand' });
  const said = shelve(db, { name: 'said.txt', text: 'Zebra Club says sorry', archive: FAMILY, visit: a, role: 'company_message' });
  const at = (archive_id: string, visit_id: string) => searchPapers(db, { archive_id, visit_id }, { words: 'zebra' }).map((h) => h.paper_id);
  assert.deepEqual(at(a, a), [mine]);
  assert.deepEqual(at(b, b), []);
  assert.deepEqual(at(FAMILY, a), [said]);
  assert.deepEqual(at(FAMILY, b), []);
  assert.equal(openPaper(db, { archive_id: b, visit_id: b }, mine), null);
  assert.equal(openPaper(db, { archive_id: a, visit_id: a }, demand), null);
});

test('a locked paper cannot be opened', () => {
  assert.equal(openPaper(db, walter, ids.get('christmas list DO NOT OPEN.doc')!), null);
  assert.match(openPaper(db, walter, ids.get('cancel pinefield.doc')!)![0].text, /umbrella/);
});

test('the papers for the second reader hold the account, the company, and then rarer words first', () => {
  const all = allPapers(db, walter);
  const club = papersThatMatter(all, { creditor: 'Quillfeather Book Club', account: 'QB-7702', cents: 3800 });
  assert.deepEqual(club.always.map((p) => p.name).sort(), ['book club cancel.doc', 'welcome back.eml']);
  assert.ok(club.perhaps.length > 0);
  const pine = papersThatMatter(all, { creditor: 'Pinefield Health Club', account: 'PF-20417', cents: 8900 });
  assert.ok(pine.always.some((p) => p.name === 'cancel pinefield.doc') && pine.always.some((p) => p.name === 'pinefield locker.jpg'));
  for (const letter of [{ creditor: 'Fernbrake Cable', account: 'FC-88213', cents: 3150 }, { creditor: 'Tarnbeck Water', account: '3381-07', cents: 4620 }]) {
    assert.ok(papersThatMatter(all, letter).always.length <= config.second_reader_papers_max);
  }
});

test('a whole letter is searched past its address lines', () => {
  const db = freshDb();
  shelveWalter(db);
  const names = searchPapers(db, { archive_id: FAMILY, visit_id: FAMILY }, { words: letterText('pinefield') }).map((h) => h.name);
  assert.ok(names.slice(0, 3).includes('cancel pinefield.doc'), names.join(', '));
});
