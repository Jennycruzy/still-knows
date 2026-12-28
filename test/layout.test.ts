import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { decide, papersReach, type Letter } from '../src/home/decide.ts';
import { notRenewed, onlyAWish, periodIn, strangePayee, type Period } from '../src/home/facts.ts';
import { askedOn, markedPaid, restExplained } from '../src/home/sums.ts';
import { pointAt, yesReader } from './letters.ts';
import { freshDb, shelve } from './shelf.ts';

// Real letters print more than one sum, write months in many ways and leave things out. Each rule that lets
// such a letter through is attacked here by one that would use it to slip something past.

const YEAR: Period = ['2010-01-01', '2010-03-31'];
const stands = (text: string, asked: number, period: Period | null = YEAR) => restExplained(text, asked, period);

test('several sums on a letter are fine when the parts add up, or a line says one was already paid', () => {
  assert.equal(stands('January 2010 ..... $25.00\nFebruary 2010 .... $25.00\nMarch 2010 ....... $25.00\nTotal to pay ..... $75.00', 7500), true);
  assert.equal(stands('Three months at $25.00 a month, January to March 2010. Please pay $75.00.', 7500), true);
  assert.equal(stands('Balance $75.00 (3 x $25.00)', 7500), true);
  assert.equal(stands('Rent $60.00\nWater $15.00\nAmount due $75.00', 7500), true);
  assert.equal(stands('Your last payment of $24.00 was received on 4 January 2010.\nAmount now due $75.00', 7500), true);
  assert.equal(stands('Last bill $24.00\nPayment received $24.00\nAmount now due $75.00', 7500), true);
});

test('a second sum that nothing explains stops the letter, however small the print', () => {
  const bill = 'Dues for January to March 2010\nAmount due $75.00\n';
  for (const more of [
    'A late charge of $5.00 also applies.',
    'a handling cost of $4.50 is payable with this',
    'If not paid by 31 May, $90.00 will be due.',
    'Collection fee $12.00',
    'Also $12.00 is due on your account for October 2009.',
    'Previous balance $24.00',
    'Previous balance $24.00\nPayment received $24.00 has been returned by your bank.',
    'We have not received your payment of $24.00.',
    'Your payment of $24.00 was not received.',
    'You have paid $24.00 so far.',
    'Payment received $24.00\nPayment due $24.00',
    'Pay $75.00 now, or $30.00 a month.',
    'A deposit of $24.00 was received and will be kept.\nAdmin $3.00',
  ]) assert.equal(stands(bill + more, 7500), false, more);
});

test('parts must add up to the penny, belong to the months charged, and be ordinary', () => {
  assert.equal(stands('January 2010 $25.00\nFebruary 2010 $25.00\nMarch 2010 $25.00\nTotal $80.00', 8000), false);
  assert.equal(stands('January 2010 $25.00\nFebruary 2010 $25.00\nLate fee $25.00\nTotal $75.00', 7500), false);
  assert.equal(stands('December 2009 $25.00\nJanuary 2010 $25.00\nFebruary 2010 $25.00\nTotal $75.00', 7500), false);
  assert.equal(stands('Dues $50.00\nInterest $25.00\nTotal $75.00', 7500), false);
  assert.equal(stands('Dues $50.00\nArrears brought forward $25.00\nTotal $75.00', 7500), false);
  assert.equal(stands('Early closing charge: 3 x $25.00\nTotal $75.00', 7500), false, 'an extra charge written like a price');
  assert.equal(stands('Amount due $75.00\nA charge of $20.00 a month will be added', 7500), false, 'a price that makes up no sum here');
});

test('the sum on a bill he kept is read only when just one of them can be the one asked for', () => {
  assert.equal(askedOn('January 2010 $25.00\nFebruary 2010 $25.00\nMarch 2010 $25.00\nTotal $75.00', YEAR), 7500);
  assert.equal(askedOn('Water $25.00\nSewer $31.00', YEAR), null);
});

test('months listed in a row are one time, and a gap in them is none', () => {
  assert.deepEqual(periodIn('January, February and March 2010'), YEAR);
  assert.deepEqual(periodIn('December 2009, January 2010 and February 2010'), ['2009-12-01', '2010-02-28']);
  assert.deepEqual(periodIn('January 2010 $25.00\nFebruary 2010 $25.00\nMarch 2010 $25.00\nTotal $75.00'), YEAR);
  assert.equal(periodIn('January and March 2010'), null);
  assert.equal(periodIn('January 2010 $25.00\nMarch 2010 $25.00\nTotal $50.00'), null);
});

test('"do not renew it in April" ends it before April, and nothing softer does', () => {
  assert.equal(notRenewed('Please cancel it. Do not renew it in April.', '2011-03-14'), '2011-03-31');
  assert.equal(notRenewed('Do not renew it in April.', '2011-04-20'), '2012-03-31');
  for (const soft of ['If the price goes up, do not renew it in April.', 'I asked whether you do not renew it in April.', 'Do not renew it in April unless I write.', 'Why do not renew in April?', 'You said you do not renew in April.']) {
    assert.equal(notRenewed(soft, '2011-03-14'), null, soft);
  }
});

test('a receipt line counts as paid, and a request to pay does not', () => {
  for (const yes of ['PAID 3 May 2016', 'Payment received $40.00', 'Paid by cheque no. 114', 'Received with thanks $40.00']) assert.equal(markedPaid(yes), true, yes);
  for (const no of ['This must be paid by 3 May', 'We have not been paid', 'Unpaid', "It hasn't been paid", 'Your last payment was received']) assert.equal(markedPaid(no), false, no);
});

const NAME = 'Sawyer Brook Water District';
const OLD_BILL = [NAME, '8 Millrace Lane', '5 October 2026', 'Walter Pruett, 118 Tamarack Road', 'Account SB-1029', 'Water, 1 July 2026 to 30 September 2026', 'Amount due $40.00', `Pay to: ${NAME}, 8 Millrace Lane, or call 555-0171`].join('\n');
const reminder = (o: { months?: string; sum?: string; end?: string } = {}) => [NAME, '10 November 2026', 'Walter Pruett, 118 Tamarack Road', 'Account SB-1029', `This bill is still open: ${o.months ?? '1 July 2026 to 30 September 2026'}.`, `Amount due ${o.sum ?? '$40.00'}`, o.end ?? 'Please pay at 8 Millrace Lane.'].join('\n');

async function owed(text: string, extra: { name: string; text: string; date?: string | null }[] = [], bill = OLD_BILL, proofSays = 'Amount due $40.00', came_in = '2026-12-28', kept: string | null = '2026-10-05') {
  const db = freshDb();
  const scope = { archive_id: FAMILY, visit_id: FAMILY };
  const id = shelve(db, { name: 'water bill.pdf', text: bill, date: kept });
  for (const p of extra) shelve(db, p);
  const sum = /Amount due \$(\d+\.\d\d)/.exec(text)?.[1] ?? null;
  const months = periodIn(text);
  const letter: Letter = { text, sender: NAME, creditor: NAME, name: 'Walter Pruett', account: 'SB-1029', amount: sum, period_start: months?.[0] ?? null, period_end: months?.[1] ?? null };
  return decide({
    db, scope, letter, papers_reach: '2026-12-01', came_in, unchanged: () => true, ask: yesReader('owed', months, bill, sum),
    put: { answer: 'owed', reason: null, ruled_out: null, proof_paper_id: id, pointer: pointAt(db, id, proofSays), quote: proofSays, proof2_paper_id: null, pointer2: null, quote2: null, clues: [] },
  });
}
const failed = (d: Awaited<ReturnType<typeof owed>>) => [d.answer, d.failed_check];

test('a reminder for the very bill he kept is owed, though it repeats less than the bill did', async () => {
  const d = await owed(reminder());
  assert.deepEqual([d.answer, d.failed_check], ['owed', null], JSON.stringify(d.checks.filter((c) => !c.passed)));
  assert.match(d.words, /the bill you already kept: his account, the same months and the same \$40\.00/);
  assert.equal((await owed(reminder({ end: 'Please pay at the office.' }))).answer, 'owed');
});

test('an old bill never makes a new demand look right, whatever day the demand prints', async () => {
  const on = (came_in: string, kept?: string | null, text = reminder()) => owed(text, [], OLD_BILL, 'Amount due $40.00', came_in, kept);
  assert.deepEqual(failed(await on('2028-10-05')), ['owed', null], 'two years to the day');
  assert.deepEqual(failed(await on('2028-10-06')), ['cant_tell', 'bill_fits']);
  assert.deepEqual(failed(await on('2026-12-28', null)), ['cant_tell', 'bill_fits'], 'a bill without a day');
  assert.deepEqual(failed(await on('2026-12-28', '2029-01-01')), ['cant_tell', 'bill_fits'], 'a bill from years ahead');
  for (const printed of ['10 November 2026', '1 October 2026']) assert.deepEqual(failed(await on('2030-01-02', '2026-10-05', reminder().replace('10 November 2026', printed))), ['cant_tell', 'bill_fits']);
});

test('a reminder for a bill he did pay is never owed', async () => {
  const receipt = { name: 'receipt.pdf', text: `${NAME}\nReceipt\n20 October 2026\nAccount SB-1029\nReceived with thanks $40.00 for 1 July 2026 to 30 September 2026.` };
  const note = { name: 'to do.txt', text: `${NAME} SB-1029 $40.00, paid 19 October 2026`, date: '2026-10-19' };
  const undated = { name: 'scrap.txt', text: 'Water SB-1029, $40.00 paid at the counter', date: null };
  for (const p of [receipt, note, undated]) {
    const d = await owed(reminder(), [p]);
    assert.deepEqual(failed(d), ['cant_tell', 'bill_fits'], p.name);
    assert.match(d.checks.find((c) => c.check === 'bill_fits')!.words, new RegExp(`paid already: see ${p.name.replace('.', '\\.')}`));
  }
  assert.deepEqual(failed(await owed(reminder(), [], `${OLD_BILL}\nPAID by cheque 19 October 2026`)), ['cant_tell', 'bill_fits'], 'marked on the bill itself');
});

test('the same months with another sum, or months that overlap, are not the bill he kept', async () => {
  assert.deepEqual(failed(await owed(reminder({ sum: '$41.00' }))), ['cant_tell', 'bill_fits']);
  assert.deepEqual(failed(await owed(reminder({ months: '1 August 2026 to 31 October 2026' }))), ['cant_tell', 'bill_fits']);
});

test('anything new about where or how to pay stops it, even with the old place printed beside it', async () => {
  for (const end of [
    'Pay at 8 Millrace Lane, or at our new office, 40 Culvert Road.',
    'Pay at 8 Millrace Lane or call 555-0199.',
    'Call 555-0171 or ring 0800 555 0199 to pay.',
    'Pay at 8 Millrace Lane or at sawyerbrook-pay.example.com.',
    'Pay at 8 Millrace Lane, or send it by Zelle.',
    'Please send payment to Millrace Recoveries, 8 Millrace Lane.',
    'Cheques payable to Ridgeway Holdings, 8 Millrace Lane.',
    'Cheques payable to cash, 8 Millrace Lane.',
    'Pay by gift card at 8 Millrace Lane.',
    'Pay at 12 Cooper Wharf.',
    'Scan the code to pay: QR code below.',
    'Make a bank transfer, sort code 11-22-33.',
  ]) assert.deepEqual(failed(await owed(reminder({ end }))), ['cant_tell', 'bill_fits'], end);
});

test('ordinary talk about paying names nobody new', () => {
  for (const line of ['Please pay to bring this up to date.', 'Payment is to reach us by 4 May.', 'Send it to us at the office.', `Cheques payable to ${NAME}.`, 'Send a cheque to the accounts department.', 'Please post payment to the address above.']) {
    assert.equal(strangePayee(line, NAME, []), null, line);
  }
  assert.equal(strangePayee('Send the money to Kirkby Agents.', NAME, []), 'Kirkby Agents');
  assert.equal(strangePayee(`Payable to ${NAME.replace('Water', 'Wafer')}.`, NAME, []) !== null, true, 'one letter changed');
});

test('two sums asked for at once stop it even when the second reader agrees with the first', async () => {
  const d = await owed(reminder({ end: 'Please pay at 8 Millrace Lane.\nA reminder charge of $6.00 is payable too.' }));
  assert.deepEqual(failed(d), ['cant_tell', 'letter_read']);
});

test('a letter to a surname alone reaches as far as the papers of the person it names', () => {
  const db = freshDb();
  const scope = { archive_id: FAMILY, visit_id: FAMILY };
  const paper = (name: string, who: string, date: string) => shelve(db, { name, text: `Dear ${who},\nthank you.`, date });
  paper('one.txt', 'Walter Pruett', '2015-03-01');
  const reach = () => papersReach(db, scope, { name: 'Mr. Pruett' }, Date.now(), '2026-12-28').last;
  assert.equal(reach(), '2015-03-01');
  // As many papers for a brother: it cannot be known which of them is meant.
  paper('two.txt', 'Raymond Pruett', '2019-03-01');
  assert.equal(reach(), null);
});

test('what he might do is no cancellation, and a polite way of asking still is one', () => {
  for (const words of [
    'I would cancel my membership, account PF-20417, from 30 November 2009.', "I'd stop my subscription GM-7730 from June.",
    'I could end my rental on 30 April 2016.', 'I might close the account on 1 May 2012.', 'I may leave the club from 1 May 2012.',
    'I would then have to\ncancel my policy EM-40112 from 1 February 2016.', 'We would, in that case, cancel from 1 May 2012.',
    'I am thinking of cancelling my membership from 1 May 2012.', "I'm considering giving up the paper from 1 May 2012.",
    'I would gladly stop my delivery from 1 June 2016, but please do not cancel it.',
  ]) assert.equal(onlyAWish(words), true, words);
  for (const words of [
    'I would like to stop my subscription GM-7730 when the June 2008 number has come.', 'Please cancel my membership from 30 November 2009.',
    'I would be grateful if you would cancel my policy from 1 May 2012.', 'I would ask you to end my rental on 30 April 2016.',
    'Would you please cancel my account from 1 May 2012.', 'You said I could cancel at any time, so please cancel it from 1 May 2012.',
    'I would now like to close the account on 1 May 2012.', 'I am cancelling my subscription LG-3108 as of 30 June 2014.',
    'We confirm that you have cancelled your account TC-9041 effective 28 February 2015.', 'I wish to end my rental on 30 April 2016.',
  ]) assert.equal(onlyAWish(words), false, words);
});
