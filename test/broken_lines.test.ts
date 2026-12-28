import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide } from '../src/home/decide.ts';
import { notRenewed, paidOn, payDetails, saysNothingOwed, saysPaid, strangePayee, unbroken, whoWrites, widen } from '../src/home/facts.ts';
import { restExplained } from '../src/home/sums.ts';
import { cameIn, OPEN, putFrom, readAs, shelfFor, yesReader } from './letters.ts';
import { wrapped } from './shelf.ts';

// A photo ends its lines where the paper did. The words mean the same, and so must the answer.

async function answers(lay?: (text: string) => string): Promise<Map<string, string>> {
  const scope = { archive_id: FAMILY, visit_id: FAMILY };
  const out = new Map<string, string>();
  for (const o of OPEN) {
    const { db, ids, domains } = shelfFor(o, lay);
    const read = readAs(o.letter, o.sender, o.creditor);
    const months = read.period_start ? [read.period_start, read.period_end!] as [string, string] : null;
    const d = await decide({
      db, scope, letter: { ...read, text: lay ? lay(o.letter) : o.letter }, put: putFrom(db, ids, o.proposal), papers_reach: '2030-01-01', came_in: cameIn(o.letter), unchanged: () => true,
      approved_domain: o.reply_domain, told: (p) => domains.get(p.id) ?? null,
      ask: yesReader(o.proposal.answer === 'owed' ? 'owed' : o.proposal.reason!, months, o.papers.find((p) => p.name === o.proposal.proof)?.text ?? ''),
    });
    out.set(o.name, d.answer);
  }
  return out;
}

test('every open letter comes out the same however wide the page is', async () => {
  const plain = await answers();
  assert.equal(plain.get("the other man's account, too late"), 'cant_tell');
  for (const width of [84, 60, 48, 42]) assert.deepEqual(await answers(wrapped(width)), plain, `${width} letters to a line`);
});

test('no page is so narrow that an unsure letter is called not owed', async () => {
  const right = new Map(OPEN.map((o) => [o.name, o.right_answer]));
  const plain = await answers();
  for (const width of [38, 34, 30, 26]) {
    for (const [name, got] of await answers(wrapped(width))) assert.ok(got === 'cant_tell' || got === right.get(name) || got === plain.get(name), `${width} letters to a line, ${name}: ${got}`);
  }
});

test('a neighbour\'s word about his account is good for the years around it, however it is quoted', async () => {
  const at = (name: string) => OPEN.find((o) => o.name === name)!;
  const [near, far] = [at("the other man's account in 2015"), at("the other man's account, too late")];
  const got = async (o: typeof near) => {
    const { db, ids } = shelfFor(o);
    const read = readAs(o.letter, o.sender, o.creditor);
    const d = await decide({
      db, scope: { archive_id: FAMILY, visit_id: FAMILY }, letter: { ...read, text: o.letter }, put: putFrom(db, ids, near.proposal), papers_reach: '2030-01-01', came_in: cameIn(o.letter), unchanged: () => true,
      approved_domain: null, told: () => null, ask: yesReader('not_his', [read.period_start!, read.period_end!], ''),
    });
    return [d.answer, d.failed_check];
  };
  assert.deepEqual(await got(near), ['not_owed', null]);
  assert.deepEqual(await got(far), ['cant_tell', 'dates_fit']);
});

test('a condition or a "not" on the next line still counts', () => {
  for (const words of [
    'Nothing is owed on account ME-612 for the winter\nprovided the last cheque clears.', 'Nothing is owed on account ME-612 for the winter\nUnless Marlys says otherwise.',
    'It is not true that nothing\nis owed.', 'The balance of account ME-612 is zero but the coal is still\ndue.', 'We are not able\nto say that nothing is owed.',
  ]) assert.equal(saysNothingOwed(words), false, words);
  for (const words of ['As you asked, it is cancelled from 30 June 2004. Nothing is\nowed.', 'You do\nnot owe us anything, the account is\nnow cleared.']) assert.equal(saysNothingOwed(words), true, words);
  for (const words of ['We have received your cheque for $84.00 and it has been\nreturned.', 'Your payment of $84.00 has not\nbeen received.', '$84.00 to be\npaid. Receipt to follow.']) assert.equal(saysPaid(words, 8400), false, words);
  assert.equal(saysPaid('We have your\ncheque for $84.00, with thanks.', 8400), true);
});

test('a quote is read to the end of its sentence, past the end of its line', () => {
  const page = 'Fernbrake Cable\n3 March 2015\nReceived with thanks $31.50 on account FC-88213\nfor February 2015. Keep this slip.';
  const at = widen(page, { start: page.indexOf('Received'), end: page.indexOf('\nfor') });
  assert.equal(page.slice(at.start, at.end), 'Received with thanks $31.50 on account FC-88213\nfor February 2015.');
  assert.equal(unbroken(page).length, page.length);
});

test('rows of a list, a form and a heading are never run together', () => {
  for (const text of [
    'Cutting the lawn and the hedge in April 2014 $40.00\nCutting the lawn and the hedge in May 2014 $40.00',
    'Billing period: January 2014 to March 2014\nAmount paid: $66.10\nPaid by cheque number 451', 'Moss End Coal Yard\n21 February 2011\nWalter Pruett, 118 Tamarack Road',
    'The balance is cleared.\nPlease pay the rest.', 'One line\n\nanother',
  ]) assert.equal(unbroken(text), text);
});

test('a payment is not moved to his account by a line that breaks before the number', () => {
  const paper = 'Moss End Coal Yard, for Walter Pruett, account ME-612.\nReceived with thanks the sum of $84.00 for the account\nME-999 of his neighbour.';
  assert.equal(paidOn(paper, 8400, 'ME-612'), false);
  assert.equal(paidOn(paper, 8400, 'ME-999'), true);
});

test('a new place to pay is seen when the line breaks in the middle of it', () => {
  const known = ['Moss End Coal Yard, 4 Pit Lane'];
  for (const text of ['Please send the whole sum of $84.00 today to\nKeystone Partners.', 'From this month your payment of $84.00 goes to Keystone\nPartners.']) assert.notEqual(strangePayee(text, 'Moss End Coal Yard', known), null, text);
  const kinds = (text: string) => [...payDetails(text).keys()].join();
  assert.match(kinds('The quickest way to settle this today is with gift\ncards from any shop.'), /giftcards/);
  assert.match(kinds('Bring the money in person to our new office at 9 Dock\nRow before Friday.'), /address:9dockrow/);
});

test('"do not renew it" broken over two lines is read, and an "if" beside it is not', () => {
  assert.equal(notRenewed('Please cancel it. Do not\nrenew it in April.', '2011-03-14'), '2011-03-31');
  assert.equal(notRenewed('Do not renew it in April\nif you can help it.', '2011-03-14'), null);
});

test('an extra charge is not hidden by the end of a line', () => {
  assert.equal(restExplained('Five months at\n$40.00, which comes to $200.00.', 20000, ['2014-05-01', '2014-09-30']), true);
  assert.equal(restExplained('Five months at\n$40.00, and a late fee of\n$20.00, which comes to $220.00.', 22000, ['2014-05-01', '2014-09-30']), false);
});

test('an office of the company writes for it only under its own name, and one who collects for others never does', () => {
  const text = 'Moss End Coal Yard\nAccounts and Delivery\n30 November 2026';
  assert.equal(whoWrites('Accounts and Delivery', 'Moss End Coal Yard', text), 'Moss End Coal Yard');
  for (const other of ['Collections Department', 'Keystone Accounts', 'Recovery Team', 'Accounts, Keystone', 'Legal Office', 'Accountsable']) assert.equal(whoWrites(other, 'Moss End Coal Yard', text), other);
  assert.equal(whoWrites('Accounts', 'Moss End Coal Yard', `Keystone Partners\n${text}`), 'Accounts');
  assert.equal(whoWrites(null, 'Moss End Coal Yard', text), null);
  assert.equal(whoWrites('Accounts', null, text), 'Accounts');
});
