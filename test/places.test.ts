import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endsMonth, payDetails } from '../src/home/facts.ts';

test('a month by name is an end only on its last day, and never when a day is printed with it', () => {
  assert.equal(endsMonth('Your subscription ends with the June 2008 issue.', '2008-06-30'), true);
  assert.equal(endsMonth('Your subscription ends with the June 2008 issue.', '2008-06-01'), false);
  assert.equal(endsMonth('Written on 12 May 2008.', '2008-05-31'), false);
});

test('an address stops at the end of its line, and an address for questions is no place to pay', () => {
  const bill = 'Walter Pruett, 118 Tamarack Road\n\nAccount CT-22075\nPay to: Copperfinch Telephone, 33 Exchange Row.\nQuestions can be sent to help@copperfinch.example.';
  assert.deepEqual([...payDetails(bill).keys()], ['pay to:copperfinchtelephone33exchangerow', 'address:118tamarackroad', 'address:33exchangerow']);
  assert.ok([...payDetails('You can now pay at www.copperfinch-pay.example instead.').keys()].some((k) => k.startsWith('online address')));
  assert.ok(payDetails('Post it to Copperfinch Telephone, 33 Exchange Row, or pay by phone on 555-0131.').has('pay to:copperfinchtelephone33exchangerow'));
  assert.equal(payDetails('Is something not right? Email desk@copperfinch.example and we will look into it.').size, 0);
  for (const line of ['We have a new way to pay. Email desk@else.example.', 'See www.copperfinch-new.example for more.', 'Our new address is desk@else.example.', 'Questions about payment go to desk@else.example.', 'Questions? www.else.example'])
    assert.ok([...payDetails(line).keys()].some((k) => k.startsWith('online address')), line);
  assert.ok([...payDetails('Send the money to pay@else.example.').keys()].some((k) => k.startsWith('online address')));
});
