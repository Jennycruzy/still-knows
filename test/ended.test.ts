import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endsIt, isLetter } from '../src/home/ended.ts';
import { saysNothingOwed, saysPaid } from '../src/home/facts.ts';

const ENDS = [
  'Please cancel my membership from 30 June.',
  'Please cancel my membership.',
  'I would like to cancel my membership.',
  'I wish to end my membership.',
  'This is to cancel my membership.',
  'I am cancelling my membership.',
  'I hereby end my membership.',
  'I have cancelled my membership.',
  'My membership was cancelled on 3 May.',
  'The account is closed.',
  'I will not renew my membership.',
  'Please cancel it if it has not already been done.',
  'Cancel it from 30 June.',
  'Please cancel my membership. If you need the card back, tell me.',
  'I want to cancel my membership at the end of June.',
  'Kindly close my account as of 1 May 2014.',
  'Would you please end my contract on 31 October.',
  'Could you please stop my subscription.',
  "I'd like to close my account, please.",
  'Please accept this letter as notice that I am ending my membership.',
  'Please take this as my notice to end the contract on 31 May.',
  "I hereby give one month's notice on my storage room.",
  'I am writing to cancel my subscription.',
  'I am writing to tell you that I am closing my account.',
  'We have closed your account.',
  'Your account has been closed.',
  'Your membership ended on 30 June 2014.',
  'Your cancellation is confirmed.',
  'We confirm the cancellation of your membership.',
  'This confirms that your subscription was cancelled.',
  'As you asked, your policy ended on 1 May.',
  'We received your letter and have cancelled your membership.',
  'I shall not be renewing my subscription.',
  'I do not wish to renew.',
  'Do not renew my membership.',
  'Please do not renew my membership.',
  'I resign my membership from 30 June.',
  'I no longer want the service; please end it.',
  'I moved away and I closed my account in March.',
  'Please stop my home delivery for good.',
  'Please terminate the agreement on 31 May.',
  'Please discontinue the service.',
  'Please let my policy lapse on 1 May.',
  'Please have my account closed.',
  'I should like my membership ended on 30 June.',
  'Because my knees are bad, please cancel my membership.',
  'I do not swim any more, so please cancel my membership.',
  'I cannot come any longer and I am ending my membership.',
  'Your service was disconnected on 15 August 2016.',
  'Unit vacated and account closed 31 July 2016.',
  'Status: closed 3 May 2012.',
  'I would be grateful if you would cancel my membership.',
  'Please consider my membership ended.',
  'I have decided to end my membership.',
  'Mr. Pruett cancelled this account on 3 May 2012.',
  'Please cancel my membership No. PF-20417 at once.',
  'Please cancel my membership even if I have paid for July.',
  'You stopped coming in May and the contract was ended.',
  'Please remove me from your list of members.',
  'I am giving up my locker on 31 May.',
  'Please cancel my policy with effect from 1 May 2012.',
  'I am leaving the club on 31 May 2012 and will not be back.',
  'I am writing to let you know that I wish to end my contract on 31 May.',
  'Please take my name off your books and close my account.',
  'We have cancelled your subscription as you asked.',
  'Your contract was terminated at your request on 31 May 2012.',
  'We are sorry to see you go. Your membership has now been cancelled.',
  'Please stop my newspaper from Monday 2 May 2012.',
  'Please treat my membership as ended from 31 May 2012.',
  'Would you kindly close my account from 31 May 2012?',
  'I have sold the car. Please cancel the policy from 31 May 2012.',
  'Please could you end my subscription with the May number.',
  'We have closed the account. If you want to come back, ring us.',
  'I enclose my key and am giving up my locker today.',
  'My rental ended on 31 May 2012.',
  'Subscription cancelled 31 May 2012.',
  'I do not want my contract renewed after 31 May 2012.',
  'I shall not be renewing when the year is up.',
  'We hereby confirm that your policy was cancelled on 31 May 2012.',
  'Please cancel my membership and send me what I am owed.',
  'I wish to cancel my telephone line from 31 May 2012.',
  'Please end the service at the end of May.',
  'I must ask you to close my account on 31 May 2012.',
  'Please cancel this at your earliest convenience.',
  'I no longer need the service. Please stop it on 31 May 2012.',
  'Please cancel my membership from 31 May 2012, and let me know if there is a form to sign.',
  'I would ask you to end my rental on 30 April 2016.',
  'You said I could cancel at any time, so please cancel it from 1 May 2012.',
];

const DOES_NOT = [
  'I must cancel my membership.',
  'I need to cancel my membership.',
  'Remember to cancel my membership.',
  'To do: cancel my membership.',
  'Ask Ray about cancelling my membership.',
  'Thinking of cancelling my membership.',
  'I am going to cancel my membership.',
  'I will cancel my membership.',
  "I'll cancel my membership.",
  'I plan to cancel my membership.',
  'I want to cancel but I have not written yet.',
  'I keep meaning to cancel my membership.',
  'I was going to cancel but never posted it.',
  'I meant to cancel my membership.',
  'Draft - not sent. Please cancel my membership.',
  'If you raise the price again I will cancel.',
  'Unless this is put right I shall close my account.',
  'Should I cancel?',
  'Please do not cancel my membership.',
  'I would cancel my membership.',
  'Cancel membership.  Ring them Monday.',
  'Carol wants me to cancel my membership.',
  'How do I cancel my membership?',
  'May I cancel my membership at any time?',
  'I have not cancelled my membership.',
  'I never cancelled my membership.',
  'My membership was not cancelled.',
  'Your membership has not been cancelled.',
  'We cannot cancel your membership.',
  'We are unable to close your account.',
  'Your account will be closed if you do not pay.',
  'You may cancel at any time.',
  'To cancel your membership, write to us.',
  'I ought to cancel my membership.',
  'I hope to end my membership this year.',
  'I had hoped to close the account.',
  'Carol says I should close the account.',
  'I am considering ending my contract.',
  'I have half a mind to stop my subscription.',
  'I tried to cancel my membership.',
  'I asked how to end my contract.',
  'I might stop my subscription in the spring.',
  'Cancel my membership? No, I will keep it.',
  'I have decided against closing my account.',
  'I changed my mind about ending my membership.',
  'Your request to cancel has been refused.',
  'We received your cancellation request but cannot accept it.',
  'Your cancellation was not accepted.',
  'Please keep my account open and do not close it.',
  'I would like to know how to cancel my membership.',
  'I would like to think about ending my membership.',
  'When my knee is worse I will end my membership.',
  'My neighbour cancelled his membership.',
  'Please cancel my order for the hat.',
  'Please cancel my appointment on Tuesday.',
  'I would have closed my account by now.',
  'I am cancelling my membership as soon as Carol agrees.',
  'I wish I had cancelled my membership.',
  'I should have cancelled my membership.',
  'I could have closed the account.',
  'I thought I had cancelled my membership.',
  'We have cancelled your request to end the membership.',
  'Please cancel my membership. Not posted.',
  'Please cancel my membership. I never sent this.',
  'Please cancel my membership when I write again.',
  'Your membership can be cancelled by letter.',
  'Memberships are cancelled only in writing.',
  'Your account may be closed.',
  'Your account must be closed in writing.',
  'Your subscription will be cancelled unless you pay.',
  'I do not want to cancel my membership.',
  'It is not that I am cancelling my membership.',
  'I am not cancelling my membership.',
  'Before I cancel my membership, tell me the price.',
  'Please send me the form to cancel my membership.',
  'Please tell me what it costs to end my contract.',
  'Please confirm whether my account is closed.',
  'Is my account closed?',
  'Carol cancelled her membership.',
  'I promise to cancel my membership.',
  'I expect to close my account in May.',
  'Time to cancel my membership.',
  'Reminder: cancel gym.',
  'Your cancellation could not be processed.',
  'Your membership is about to be cancelled.',
  'Had I cancelled my membership, this would be simpler.',
  'I will be cancelling my membership once the snow goes.',
  'I have written a letter to cancel my membership but it is still in the drawer.',
  'Carol has asked me to cancel my membership.',
  'Carol thinks I should cancel. I am not so sure.',
  'I have been told I can close the account by post.',
  'I refuse to end my contract.',
  'There is no need to cancel my membership.',
  'Rather than cancel my membership I will move to the cheaper one.',
  'I was tempted to stop my subscription.',
  'What happens if I cancel my membership?',
  'I shall cancel my membership in the new year.',
  'We are sorry to hear you want to cancel your membership.',
  'We are sorry that you are thinking of leaving us. Your account stays open.',
  'We have your letter asking to end your membership and will reply shortly.',
  'Please fill in the form below to cancel your membership.',
  'Please ring us to cancel your membership.',
  'Please write to us if you wish to cancel.',
  'Members who have cancelled may rejoin.',
  'The club is closed on Sundays.',
  'Our office is closed until 3 January.',
  'The pool was closed for repairs in May.',
  'Please close the gate behind you.',
  'Please stop sending me two copies.',
  'Please stop the late fee on my account.',
  'Please cancel the late fee on my membership.',
  'Please cancel the second towel on my membership.',
  'Your membership runs until it is cancelled.',
  'Your subscription is not ended.',
  'I would rather not close my account.',
  'Please cancel nothing.',
  'Please hold off cancelling my membership.',
  'Please ignore my letter asking to cancel my membership.',
  'I take back my letter. Please do not end my membership.',
  'Your account was closed in error and is open again.',
  'I asked Ray to cancel my membership.',
  'Cancel my membership some time in spring.',
  'My husband never cancelled the membership.',
  'I will have to end my membership.',
  'Shall I close the account?',
];

test('words that ask for an ending, do it or say it is done count', () => {
  for (const words of ENDS) assert.equal(endsIt(words), true, words);
});

test('a wish, a plan, a refusal, a question, an order to himself or a draft ends nothing', () => {
  for (const words of DOES_NOT) assert.equal(endsIt(words), false, words);
});

test('only the sentence that ends it is judged, with the rest of that sentence', () => {
  const paper = 'Dear Sirs,\nIf it rains on Sunday I stay in. I will not swim in winter. Please cancel my membership from 30 June 2014.\nWalter Pruett';
  assert.equal(endsIt('Please cancel my membership from 30 June 2014.', paper), true);
  assert.equal(endsIt('I will not swim in winter. Please cancel my membership from 30 June 2014.', paper), true);
  assert.equal(endsIt('I will not swim in winter.', paper), false);
  // The half that was left out of the quote still counts.
  assert.equal(endsIt('cancel my membership', 'Please do not\ncancel my membership.'), false);
  assert.equal(endsIt('Please cancel my membership', 'Please cancel my membership\nif the price goes up.'), false);
});

test('a letter the paper says was never sent ends nothing', () => {
  const line = 'Please cancel my membership from 30 June 2014.';
  for (const more of ['(Not posted. Carol says wait.)', 'Never sent.', 'DRAFT', 'Draft only', "I didn't post it.", 'Still to post.', 'This letter was never sent.', 'I decided not to send it.', 'Unsent.']) {
    assert.equal(endsIt(line, `Dear Sirs,\n${line}\nWalter Pruett\n${more}`), false, more);
    assert.equal(endsIt(line, `${more}\nDear Sirs,\n${line}\nWalter Pruett`), false, more);
  }
  for (const more of ['Sent by post.', 'I have not received the June issue.', 'You never sent me a card.', 'Posted 3 June 2014.']) {
    assert.equal(endsIt(line, `Dear Sirs,\n${line}\n${more}\nWalter Pruett`), true, more);
  }
});

test('what he jotted down for himself is no letter', () => {
  assert.equal(isLetter('Told the girl I want the service stopped in June.', 'Walter Pruett', 'Pinefield Health Club'), false);
  assert.equal(isLetter('Pinefield Health Club\nPlease cancel my membership.', 'Walter Pruett', 'Pinefield Health Club'), true);
  for (const name of ['Walter Pruett', 'W. Pruett', 'Mr. Pruett', 'Mr W. Pruett']) {
    assert.equal(isLetter('Please cancel my membership.\nWalter Pruett', name, null), true, name);
    assert.equal(isLetter('Told them I want it stopped.\nRang about the gym.', name, null), false, name);
  }
  assert.equal(isLetter('Dear Sirs,\nPlease cancel my membership.', null, null), true);
  assert.equal(endsIt('Cancel my membership.', 'Notes\nCancel my membership.\nBuy milk.'), false);
  assert.equal(endsIt('Cancel my membership.', 'Things to do\nCancel my membership.\nBuy milk.'), false);
});

test('money he means to pay, or that did not arrive, is not paid', () => {
  for (const words of [
    'I will pay $66.10 on Monday.',
    'I must pay $66.10.',
    'Cheque for $66.10 to be sent.',
    '$66.10 not paid.',
    '$66.10 to pay.',
    'To pay: $66.10',
    'I need to pay $66.10.',
    'Remember to pay $66.10.',
    'I am going to pay $66.10.',
    "I'll pay $66.10.",
    'I meant to pay $66.10.',
    'Please pay $66.10.',
    '$66.10 has not been paid.',
    '$66.10 is still to be paid.',
    '$66.10 will be paid in May.',
    'If you agree I will have paid $66.10.',
    'Payment of $66.10 is due.',
    'Payment of $66.10 was returned.',
    'Cheque for $66.10 was refused by the bank.',
    'Your payment of $66.10 did not reach us.',
    'We have not received your payment of $66.10.',
    'When $66.10 is received we will close the account.',
    'I thought I paid $66.10.',
    'Have you paid $66.10?',
    'I would have paid $66.10.',
    'Once we have received $66.10 the balance is nil.',
    '$66.10 payment pending.',
    'A payment of $66.10 was reversed.',
    'Unless $66.10 is paid by May.',
    'I should have paid $66.10.',
  ]) assert.equal(saysPaid(words, 6610), false, words);
  for (const words of [
    'Received with thanks $66.10.',
    'Amount paid: $66.10',
    'Thank you for your payment of $66.10.',
    'Received from Mr Walter Pruett the sum of $66.10.',
    'We received your cheque for $66.10.',
    '$66.10 paid in full by check no. 1188.',
    'PAID 12 APRIL 2016 $66.10',
    'We acknowledge receipt of $66.10.',
  ]) assert.equal(saysPaid(words, 6610), true, words);
});

test('a company that may look into it has cleared nothing', () => {
  for (const words of [
    'We may write off the charge.',
    'We will look into the charge.',
    'We will look into whether nothing is owed.',
    'We may find that nothing is owed.',
    'Nothing may be owed.',
    'If nothing is owed we will tell you.',
    'We hope to withdraw the charge.',
    'We will write off the charge if you send proof.',
    'The charge could be withdrawn.',
    'We cannot say that nothing is owed.',
    'It is not true that nothing is owed.',
    'The charge has not been withdrawn.',
    'Once you pay, nothing is owed.',
    'We are thinking of writing off the charge.',
    'You asked us whether nothing is owed.',
    'You say that nothing is owed.',
    'The charge might be cancelled.',
    'We would write off the charge on receipt of a form.',
    'The charge will be withdrawn when you send the card back.',
    'After your payment the balance will be nil.',
    'We are checking whether the balance is zero.',
    'We are considering whether the charge should be withdrawn.',
    'Unless we hear from you nothing is owed.',
    'We should like to say nothing is owed.',
  ]) assert.equal(saysNothingOwed(words), false, words);
  for (const words of [
    'Nothing is owed for March 2016.',
    'The charge has been written off.',
    'The charge has been withdrawn.',
    'Your balance is zero.',
    'You do not owe us anything for February 2016.',
    'We confirm that nothing is owed.',
    'The reminder was sent by mistake and nothing is owed for March 2016.',
    'Your account stands at nil.',
  ]) assert.equal(saysNothingOwed(words), true, words);
});

test('a very long line is judged in no time', () => {
  const start = Date.now();
  for (const bit of ['please now ', 'account ', 'I would now ', 'your request ', 'if not ', 'not sent ', 'membership is ', '.) ', 'a'])
    endsIt('Please cancel my membership.', bit.repeat(Math.ceil(200_000 / bit.length)));
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});
