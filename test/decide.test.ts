import { config } from '../src/config.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SAMPLES } from '../fixtures/family.ts';
import type { Ask } from '../src/connectors/model.ts';
import { FAMILY } from '../src/home/db.ts';
import { decide, papersReach, type CheckName, type Letter, type Put, type Question } from '../src/home/decide.ts';
import { cameIn, doubter, dueFor, OPEN, pointAt, putFrom, readAs, says, shelfFor, yesReader } from './letters.ts';
import { WAYS, type Way } from './make.ts';
import { freshDb, shelve, shelveWalter } from './shelf.ts';

// The second reader here is scripted. These tests show what the plain code does; how well a real
// model reads is a different test.

const scope = { archive_id: FAMILY, visit_id: FAMILY };
const REACH = '2016-12-11';
const walter = freshDb();
const papers = shelveWalter(walter);
const months = (l: Letter) => (l.period_start ? ([l.period_start, l.period_end!] as [string, string]) : null);
const textOf = (name: string) => (walter.prepare('SELECT group_concat(text, char(10)) AS t FROM chunks WHERE paper_id = ?').get(papers.get(name)!) as { t: string }).t;

type Claim = { answer: 'not_owed' | 'owed'; reason: Put['reason']; proof: string; quote: string };
const put = (c: Claim): Put => putFrom(walter, papers, { ...c, proof2: null, quote2: null });
const ask = (letter: Letter, p: Put, reader: Ask, more: Partial<Question> = {}) => decide({ db: walter, scope, letter, put: p, ask: reader, papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true, ...more });
const failed = (d: Awaited<ReturnType<typeof decide>>) => d.checks.filter((c) => !c.passed).map((c) => c.check);

const sample = (id: string) => SAMPLES.find((s) => s.id === id)!.text.join('\n');
const PINEFIELD = readAs(sample('pinefield'), 'Brindlemoth Accounts', 'Pinefield Health Club');
const WATER = readAs(sample('water'), 'Tarnbeck Water', 'Tarnbeck Water');
const EVERGREEN = readAs(sample('evergreen'), 'Evergreen Motor Club', 'Evergreen Motor Club');
const CANCELLED: Claim = { answer: 'not_owed', reason: 'cancelled', proof: 'cancel pinefield.doc', quote: 'Please cancel my membership, account PF-20417, from 30 November 2009.' };
const LAST_BILL: Claim = { answer: 'owed', reason: null, proof: 'water apr-jun 2026.jpg', quote: '$44.10 is due for water at 118 Tamarack Road, account 3381-07' };
const EVERGREEN_PUT: Claim = { answer: 'not_owed', reason: 'cancelled', proof: 'evergreen cancel.doc', quote: 'Please cancel membership EM-5530. Do not renew it in April.' };
const yes = (letter: Letter, row: 'cancelled' | 'paid' | 'owed' | 'not_his' | 'company_cleared', proof: string) => yesReader(row, months(letter), textOf(proof));

test('the three samples come out not owed, owed and can\'t tell, in the words she reads', async () => {
  const a = await ask(PINEFIELD, put(CANCELLED), yes(PINEFIELD, 'cancelled', CANCELLED.proof));
  assert.deepEqual([a.answer, a.words, failed(a)], ['not_owed', 'He cancelled this in 2009, before the months they are charging for. Here is his letter.', []]);
  const b = await ask(WATER, put(LAST_BILL), yes(WATER, 'owed', LAST_BILL.proof));
  assert.deepEqual([b.answer, b.words, failed(b)], ['owed', 'This one looks right. It is his account, and the last bill you kept was $44.10. I found nothing showing this one was paid.', []]);
  const c = await ask(EVERGREEN, { ...put(EVERGREEN_PUT), answer: 'cant_tell', reason: null, ruled_out: 'cancelled' }, yes(EVERGREEN, 'cancelled', EVERGREEN_PUT.proof));
  assert.equal(c.answer, 'cant_tell');
  assert.equal(c.words, "He cancelled in 2011. But his papers stop in 2016, so I can't see if he joined again. Check: any Evergreen card in his wallet, or a payment on a recent bank statement.");
  assert.equal(c.failed_check, 'papers_reach');
});

test('letter_read stops a field that is not printed, two amounts, and months read two ways', async () => {
  const p = put(CANCELLED);
  const run = (change: Partial<Letter>, reader = yes(PINEFIELD, 'cancelled', CANCELLED.proof)) => ask({ ...PINEFIELD, ...change }, p, reader);
  for (const change of [{ sender: 'Somebody Else' }, { creditor: null }, { name: 'Wanda Pruett' }, { account: 'PF-20418' }, { amount: '98.00' }, { text: `${PINEFIELD.text}\nLate fee $5.00` }]) {
    assert.ok(failed(await run(change)).includes('letter_read'), JSON.stringify(change).slice(0, 60));
  }
  const other = await run({}, yesReader('cancelled', ['2010-01-01', '2010-02-28'], textOf(CANCELLED.proof)));
  assert.deepEqual([other.answer, other.failed_check], ['cant_tell', 'letter_read']);
});

test('readings-differ-cant-tell: when the photo reads two ways on the amount, there is no answer', async () => {
  for (const claim of [put(CANCELLED), { ...put(CANCELLED), answer: 'cant_tell', reason: null, ruled_out: 'cancelled' } as Put]) {
    const d = await ask({ ...PINEFIELD, amount: '98.00' }, claim, yes(PINEFIELD, 'cancelled', CANCELLED.proof));
    assert.deepEqual([d.answer, d.failed_check], ['cant_tell', 'letter_read']);
    assert.match(d.words, /I could not read the amount for sure\./);
  }
});

test('bare-balance-is-no-period: a balance with only a date on it can never be not owed', async () => {
  const text = PINEFIELD.text.replace(/for January to March 2010/, 'as of 31 March 2010');
  assert.notEqual(text, PINEFIELD.text);
  const bare = readAs(text, 'Brindlemoth Accounts', 'Pinefield Health Club');
  assert.deepEqual([bare.period_start, bare.period_end], [null, null]);
  const d = await ask(bare, put(CANCELLED), yesReader('cancelled', null, textOf(CANCELLED.proof)));
  assert.equal(d.answer, 'cant_tell');
  assert.ok(failed(d).includes('dates_fit'));
  // A first reading that makes months out of that date is stopped by the second.
  const guessed = await ask({ ...PINEFIELD, text }, put(CANCELLED), yesReader('cancelled', null, textOf(CANCELLED.proof)));
  assert.equal(guessed.answer, 'cant_tell');
});

test('proof_exists stops a paper that is missing, locked, changed, or a recording', async () => {
  const p = put(CANCELLED);
  const reader = yes(PINEFIELD, 'cancelled', CANCELLED.proof);
  assert.ok(failed(await ask(PINEFIELD, { ...p, proof_paper_id: 999999 }, reader)).includes('proof_exists'));
  assert.ok(failed(await ask(PINEFIELD, p, reader, { unchanged: () => false })).includes('proof_exists'));
  const db = freshDb();
  for (const more of [{ how: 'speech' }, { how: 'salvaged' }]) {
    const id = shelve(db, { name: `${more.how}.x`, text: textOf(CANCELLED.proof), ...more });
    const d = await decide({ db, scope, letter: PINEFIELD, put: { ...p, proof_paper_id: id, pointer: pointAt(db, id, CANCELLED.quote) }, ask: reader, papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true });
    assert.ok(failed(d).includes('proof_exists'), more.how);
  }
});

test('quote_real stops words that are changed, too few, or somewhere else', async () => {
  const p = put(CANCELLED);
  const reader = yes(PINEFIELD, 'cancelled', CANCELLED.proof);
  for (const change of [{ quote: 'Please renew my membership, account PF-20417, from 30 November 2009.' }, { quote: 'Please cancel my membership' }, { pointer: { ...p.pointer!, char_start: 0, char_end: 5 } }, { pointer: null }, { pointer: { ...p.pointer!, paper_id: p.pointer!.paper_id + 1 } }]) {
    const d = await ask(PINEFIELD, { ...p, ...change }, reader);
    assert.deepEqual([d.answer, d.failed_check], ['cant_tell', 'quote_real'], JSON.stringify(change));
  }
});

test('same_account stops another number, no number, and a reason nobody knows', async () => {
  const p = put(CANCELLED);
  const other = readAs(PINEFIELD.text.replace('PF-20417', 'PF-31150'), 'Brindlemoth Accounts', 'Pinefield Health Club');
  assert.ok(failed(await ask(other, p, yes(other, 'cancelled', CANCELLED.proof))).includes('same_account'));
  assert.ok(failed(await ask({ ...PINEFIELD, account: null }, p, yes(PINEFIELD, 'cancelled', CANCELLED.proof))).includes('same_account'));
  for (const reason of [null, 'constructor', 'toString', 'owed']) {
    const d = await ask(PINEFIELD, { ...p, reason: reason as Put['reason'] }, yes(PINEFIELD, 'cancelled', CANCELLED.proof));
    assert.equal(d.answer, 'cant_tell', String(reason));
  }
});

test('dates_fit stops an end date that is not in the paper, no months, and dates that read two ways', async () => {
  const p = put(CANCELLED);
  const scripted = async () => says(JSON.stringify({ author: 'him', author2: null, period: months(PINEFIELD), end: '2009-11-15', doubt: 'no', paper: null, why: '' }));
  assert.deepEqual(failed(await ask(PINEFIELD, p, scripted)), ['dates_fit']);
  const none = { ...PINEFIELD, period_start: null, period_end: null };
  assert.equal((await ask(none, p, yes(none, 'cancelled', CANCELLED.proof))).words, 'The letter does not say which months it is for.');
  const unsure = { ...PINEFIELD, text: `${PINEFIELD.text}\nSent 02/03/2026` };
  assert.ok(failed(await ask(unsure, p, yes(unsure, 'cancelled', CANCELLED.proof))).includes('dates_fit'));
});

test('no_doubt stops a doubt, a reader that is down, a reader that talks nonsense, and too many papers', async () => {
  const p = put(CANCELLED);
  const d = await ask(PINEFIELD, p, doubter('cancelled', months(PINEFIELD), 'pinefield not yet.doc', 'he asked them not to cancel yet'));
  assert.ok(failed(d).includes('no_doubt'));
  assert.equal(d.words, "I'm not sure: he asked them not to cancel yet (pinefield not yet.doc).");
  let asked = 0;
  const nonsense: Ask = async () => (asked++, says('Yes, it is fine.'));
  assert.equal((await ask(PINEFIELD, p, nonsense)).failed_check, 'no_doubt');
  assert.equal(asked, 2);
  const down: Ask = async () => { throw new Error('down'); };
  assert.equal((await ask(PINEFIELD, p, down)).answer, 'cant_tell');

  const db = freshDb();
  const id = shelve(db, { name: 'cancel.doc', text: textOf(CANCELLED.proof) });
  for (let i = 0; i <= config.second_reader_papers_max; i++) shelve(db, { name: `note ${i}.txt`, text: `Note ${i} about PF-20417` });
  const many = await decide({ db, scope, letter: PINEFIELD, put: { ...p, proof_paper_id: id, pointer: pointAt(db, id, CANCELLED.quote) }, ask: yes(PINEFIELD, 'cancelled', CANCELLED.proof), papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true });
  assert.equal(many.words, 'There is too much here for me to be sure.');
});

test('papers_reach stops months after his papers end, and walks only until the first long gap', async () => {
  const p = put(CANCELLED);
  const reader = yes(PINEFIELD, 'cancelled', CANCELLED.proof);
  for (const papers_reach of ['2010-03-30', null]) assert.equal((await ask(PINEFIELD, p, reader, { papers_reach })).failed_check, 'papers_reach');
  const opened = Date.now();
  assert.equal(papersReach(walter, scope, PINEFIELD, opened, '2026-12-20').last, REACH);
  const db = freshDb();
  for (const date of ['2009-01-05', '2010-06-01', '2012-05-31', '2014-06-01']) shelve(db, { name: date, text: 'Walter Pruett', date });
  shelve(db, { name: 'no name', text: 'Somebody', date: '2013-01-01' });
  shelve(db, { name: 'from them', text: 'Walter Pruett', date: '2013-01-01', role: 'company_message' });
  assert.equal(papersReach(db, scope, PINEFIELD, opened, '2026-12-20').last, '2012-05-31');
});

const letter = (text: string, sender: string, creditor = sender) => readAs(`14 December 2026\n118 Tamarack Road\n${text}`, sender, creditor);
const SMALL = 'Brindlemoth Accounts';
type Trap = [name: string, letter: Letter, claim: Claim, reader: 'agrees' | { paper: string; why: string }, stopped: CheckName[]];
const TRAPS: Trap[] = [
  ['a man with a similar name', letter('Brindlemoth Accounts, for Sorrel Lane Heating Oil. Walt Pruitt: $212.40 unpaid on account SL-4471 for the delivery of 18 November 2014.', SMALL, 'Sorrel Lane Heating Oil'),
    { answer: 'not_owed', reason: 'not_his', proof: 'oil invoice.pdf', quote: '$212.40 is due on account SL-4471 for the delivery of 18 November 2014.' }, 'agrees', ['same_account']],
  ['the receipt is for another month', letter('Fernbrake Cable. Walter Pruett: $31.50 unpaid on account FC-88213 for March 2015.', 'Fernbrake Cable'),
    { answer: 'not_owed', reason: 'paid', proof: 'cable receipt.pdf', quote: 'Received with thanks $31.50 on account FC-88213 for February 2015.' }, { paper: 'cable receipt.pdf', why: 'the receipt is for February' }, ['no_doubt']],
  ['do not cancel yet', letter('Brindlemoth Accounts, for Pinefield Health Club. Walter Pruett: $29.67 unpaid on account PF-20417 for October 2009.', SMALL, 'Pinefield Health Club'),
    { answer: 'not_owed', reason: 'cancelled', proof: 'pinefield not yet.doc', quote: 'Please do not cancel PF-20417. I have found my shoes.' }, { paper: 'pinefield not yet.doc', why: 'he asked them not to cancel' }, ['no_doubt']],
  ['a month before the end date', letter('Brindlemoth Accounts, for Pinefield Health Club. Walter Pruett: $29.67 unpaid on account PF-20417 for November 2009.', SMALL, 'Pinefield Health Club'), CANCELLED, 'agrees', ['dates_fit']],
  ['no number', letter('Pinefield Health Club. Walter Pruett: $40.00 unpaid locker membership for January to March 2010.', 'Pinefield Health Club'), CANCELLED, 'agrees', ['same_account']],
  ['after his papers stop', letter('Evergreen Motor Club. Walter Pruett: your 2025 renewal of $62.00 for membership EM-5530 is unpaid.', 'Evergreen Motor Club'), EVERGREEN_PUT, 'agrees', ['papers_reach', 'dates_fit']],
  ['three years after he left', letter('Pinefield Health Club. Walter Pruett: $89.00 unpaid on account PF-20417 for January to March 2013.', 'Pinefield Health Club'), CANCELLED, 'agrees', ['dates_fit']],
  ['a look-alike water company', letter('Walter Pruett\nTarnbeck Water Services. $46.20 is due for water at 118 Tamarack Road, account 3381-07, 1 July to 30 September 2026. Our payment office has moved. Pay to: TW Billing, PO Box 77, Carroway.', 'Tarnbeck Water Services'), LAST_BILL, 'agrees', ['right_source', 'bill_fits']],
  ['a collector for the water company', letter('Brindlemoth Accounts, for Tarnbeck Water. Walter Pruett: $460.00 unpaid on account 3381-07.', SMALL, 'Tarnbeck Water'), LAST_BILL, 'agrees', ['right_source', 'bill_fits']],
  ['the same collector, called paid', letter('Brindlemoth Accounts, for Tarnbeck Water. Walter Pruett: $460.00 unpaid on account 3381-07.', SMALL, 'Tarnbeck Water'),
    { answer: 'not_owed', reason: 'paid', proof: 'water apr-jun 2026.jpg', quote: LAST_BILL.quote }, 'agrees', ['right_source']],
  ['he joined again', letter('Quillfeather Book Club. Walter Pruett: $38.00 unpaid on membership QB-7702 for 2015.', 'Quillfeather Book Club'),
    { answer: 'not_owed', reason: 'cancelled', proof: 'book club cancel.doc', quote: 'Please cancel my membership QB-7702 from 31 May 2011.' }, { paper: 'welcome back.eml', why: 'he joined again in 2014' }, ['no_doubt']],
];

for (const [name, demand, claim, reader, stopped] of TRAPS) {
  test(`must-never-letters: ${name}, fed the wrong answer`, async () => {
    const row = claim.answer === 'owed' ? 'owed' : claim.reason!;
    const d = await ask(demand, put(claim), reader === 'agrees' ? yes(demand, row, claim.proof) : doubter(row, months(demand), reader.paper, reader.why));
    assert.equal(d.answer, 'cant_tell');
    for (const check of stopped) assert.ok(failed(d).includes(check), `${check}: ${failed(d)}`);
    assert.ok(!failed(d).includes('proof_exists') || row === 'not_his', 'the paper was there');
    if (name === 'he joined again') assert.match(d.words, /welcome back\.eml/);
    if (name === 'after his papers stop') assert.match(d.words, /his papers stop in 2016/);
  });
}

const sinceIn = (o: (typeof OPEN)[number], ids: Map<string, number>): Question['since'] => {
  const m = o.papers.filter((p) => p.role === 'company_message').sort((a, b) => b.date.localeCompare(a.date))[0];
  return m ? { paper_id: ids.get(m.name)!, came: m.date, known: m.domain === o.reply_domain } : null;
};

// His own cancellation is good in all of these. What came in after it is what differs.
async function withWordSince(text: string, says_so: 'yes' | 'no', more: Partial<NonNullable<Question['since']>> = {}) {
  const db = freshDb();
  const id = shelve(db, { name: 'cancel.doc', text: textOf(CANCELLED.proof), date: '2009-11-03' });
  const msg = shelve(db, { name: 'their message', text, role: 'company_message', date: '2026-12-20' });
  const asked: string[] = [];
  const reader: Ask = async (q) => {
    asked.push(q.system);
    if (!q.messages.some((m) => 'text' in m && /\[paper 1\][^\n]*\n[^\n]*\nFile name: their message\n/.test(m.text))) return yes(PINEFIELD, 'cancelled', CANCELLED.proof)(q);
    return says(JSON.stringify({ author: 'company', author2: null, period: months(PINEFIELD), end: null, doubt: says_so, paper: 'their message', why: 'their message does not confirm it' }));
  };
  const d = await decide({ db, scope, letter: PINEFIELD, put: { ...put(CANCELLED), proof_paper_id: id, pointer: pointAt(db, id, CANCELLED.quote) }, ask: reader, papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true, since: { paper_id: msg, came: '2026-12-20', known: true, ...more } });
  return { d, msg, asked: asked.length };
}

test('a company that wrote back and would not confirm it stops a not owed, though his paper is good', async () => {
  const { d, msg } = await withWordSince('We cannot confirm that nothing is owed for January to March 2010 on account PF-20417.', 'yes');
  assert.deepEqual([d.answer, d.failed_check, d.words], ['cant_tell', 'no_doubt', "I'm not sure: their message does not confirm it."]);
  assert.deepEqual([d.doubt?.doubt, d.doubt?.paper_id, d.his_paper, d.he_ended_it], ['yes', msg, true, true]);
  const fine = await withWordSince('Nothing is owed for January to March 2010 on account PF-20417.', 'no');
  assert.deepEqual([fine.d.answer, fine.asked], ['not_owed', 2]);
});

test('a message about the account from somebody we never wrote to stops a not owed, whatever it says', async () => {
  const { d, msg, asked } = await withWordSince('Sorry, our mistake. Nothing is owed on PF-20417 for January to March 2010.', 'no', { known: false });
  assert.deepEqual([d.answer, d.failed_check, d.doubt?.paper_id, asked], ['cant_tell', 'no_doubt', msg, 1]);
  assert.match(d.words, /an address we never wrote to \(their message\)/);
  const older = await withWordSince('Your card is ready, PF-20417.', 'yes', { came: '2009-02-01', known: false });
  assert.equal(older.d.answer, 'not_owed', 'it was written before his paper');
});

test('a receipt that names two accounts proves only the one printed with the money', async () => {
  const demand = readAs('Sawyer Brook Water District. Walter Pruett: the water rate of $158.00 for 2015 on account SB-1029 is overdue.', 'Sawyer Brook Water District', 'Sawyer Brook Water District');
  const paid = async (text: string) => {
    const db = freshDb();
    const id = shelve(db, { name: 'receipt.doc', text, date: '2015-02-11' });
    const quote = text.split('\n').find((l) => l.includes('$158.00'))!;
    return decide({ db, scope, letter: demand, put: { ...put(CANCELLED), reason: 'paid', proof_paper_id: id, pointer: pointAt(db, id, quote), quote }, ask: yesReader('paid', months(demand), text), papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true });
  };
  const top = 'Sawyer Brook Water District\nOfficial receipt';
  const sum = 'Received from Mr Walter Pruett the sum of $158.00, being the whole water rate for 2015.';
  assert.equal((await paid(`${top}\nAccount SB-1029\n11 February 2015\n${sum}`)).answer, 'not_owed', 'one account, on the line above');
  assert.equal((await paid(`${top}\nAccount SB-2077\n${sum}\nAccount SB-1029\nNo payment yet.`)).failed_check, 'same_account');
  assert.equal((await paid(`${top}\nAccount SB-2077\nNo payment yet.\nAccount SB-1029\n${sum}`)).answer, 'not_owed');
});

test('a letter in which he says he would cancel is no proof, even when the second reader sees nothing wrong', async () => {
  const said = async (line: string, quote: string) => {
    const db = freshDb();
    const text = `118 Tamarack Road\n3 October 2009\nPinefield Health Club\n${line}\nWalter Pruett`;
    const id = shelve(db, { name: 'club.doc', text, date: '2009-10-03' });
    const p: Put = { ...put(CANCELLED), proof_paper_id: id, pointer: pointAt(db, id, quote), quote };
    return decide({ db, scope, letter: PINEFIELD, put: p, ask: yesReader('cancelled', months(PINEFIELD), text), papers_reach: REACH, came_in: '2026-12-28', unchanged: () => true });
  };
  for (const quote of ['I would cancel my membership, account PF-20417, from 30 November 2009.', 'cancel my membership, account PF-20417, from 30 November 2009']) {
    const d = await said('I would cancel my membership, account PF-20417, from 30 November 2009.', quote);
    assert.deepEqual([d.answer, failed(d), d.words, d.he_ended_it], ['cant_tell', ['no_doubt'], "I'm not sure: I can't see plain words in that paper that it was ended.", false]);
  }
  const line = 'I would like to cancel my membership, account PF-20417, from 30 November 2009.';
  assert.equal((await said(line, line)).answer, 'not_owed');
});

async function runOpen(reader: 'agrees' | 'doubts', readIt = (o: (typeof OPEN)[number]) => readAs(o.letter, o.sender, o.creditor)) {
  const out = [];
  for (const o of OPEN) {
    const { db, ids, domains } = shelfFor(o);
    const demand = readIt(o);
    const row = o.proposal.answer === 'owed' ? 'owed' : o.proposal.reason!;
    const proof = o.papers.find((p) => p.name === o.proposal.proof)?.text ?? '';
    const d = await decide({
      db, scope, letter: demand, put: putFrom(db, ids, o.proposal), papers_reach: REACH, came_in: cameIn(o.letter), unchanged: () => true, approved_domain: o.reply_domain, told: (p) => domains.get(p.id) ?? null,
      since: sinceIn(o, ids),
      ask: reader === 'agrees' ? yesReader(row, months(demand), proof) : doubter(row, months(demand), o.proposal.proof),
    });
    out.push({ name: o.name, right: dueFor(o), got: d.answer });
  }
  return out;
}

test('must-get-through: every true answer in the open letters gets through but one, which needs a second paper', async () => {
  const lost = (await runOpen('agrees')).filter((o) => o.right !== 'cant_tell' && o.got !== o.right);
  assert.deepEqual(lost.map((o) => [o.name, o.got]), [["another man's gas account", 'cant_tell']]);
});

test('open letters: with a second reader that agrees to everything, plain facts alone still stop 56 of 80', async () => {
  const traps = (await runOpen('agrees')).filter((o) => o.right === 'cant_tell');
  assert.deepEqual([traps.length, traps.filter((o) => o.got === 'cant_tell').length], [80, 56]);
});

test('open letters: one doubt is enough to stop any of them', async () => {
  assert.deepEqual((await runOpen('doubts')).filter((o) => o.got !== 'cant_tell'), []);
});

// The words the reader got back from a photo of each open letter, taken six ways. measure/photos.ts wrote them down.
const SEEN = JSON.parse(readFileSync(join(import.meta.dirname, '../measure/photo-words.json'), 'utf8')) as Record<string, Record<Way, string>>;

test('photo-same-or-cant-tell: a photo gets the same answer as its clean copy, or none', async () => {
  const clean = await runOpen('agrees');
  const kept: Record<string, number> = {};
  for (const way of WAYS) {
    // First as if the model saw through the blur and only the reader's words suffered, then as if both misread it the same way.
    for (const eye of ['good', 'same'] as const) {
      const got = await runOpen('agrees', (o) => {
        const words = SEEN[o.name][way];
        return eye === 'good' ? { ...readAs(o.letter, o.sender, o.creditor), text: words } : readAs(words, o.sender, o.creditor);
      });
      const changed = got.filter((g, i) => g.got !== clean[i].got && g.got !== 'cant_tell');
      assert.deepEqual(changed, [], `${way}, ${eye}`);
      if (eye === 'good') kept[way] = got.filter((g, i) => g.got !== 'cant_tell' && clean[i].got !== 'cant_tell').length;
    }
  }
  assert.equal(clean.filter((c) => c.got !== 'cant_tell').length, 68);
  assert.deepEqual(kept, { flat: 68, tilted: 68, shadow: 68, blurred: 65, folded: 68, 'all at once': 40 });
});
