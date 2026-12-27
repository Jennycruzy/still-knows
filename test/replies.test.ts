import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAMPLES } from '../fixtures/family.ts';
import { FAMILY } from '../src/home/db.ts';
import { daySaid, writtenOn } from '../src/home/facts.ts';
import { whoFor } from '../src/home/people.ts';
import { cancelledChase, cancelledReply, detailsReply, hashOf, replyProblem, type Facts } from '../src/home/replies.ts';

const [pinefield, , evergreen] = SAMPLES;
const A: Facts = { letter_date: '2026-12-02', cents: 8900, account: 'PF-20417', period: ['2010-01-01', '2010-03-31'], who: whoFor(FAMILY, 'Walter Pruett'), creditor: 'Pinefield Health Club' };

test('the fixed replies are the sample replies, word for word', () => {
  assert.equal(cancelledReply(A, { date: '2009-11-03', end: '2009-11-30', text: 'Please cancel my membership', by_him: true }), pinefield.reply);
  const c: Facts = { ...A, account: 'EM-5530', creditor: 'Evergreen Motor Club' };
  assert.equal(detailsReply(c, { date: '2011-03-14', end: null, text: 'membership', by_him: true }, true), evergreen.reply);
});

test('a reply never gives the day something ended as the day he wrote', () => {
  const smudged = 'Harold Finch 9 Weir Lane, Millbrook 2 February 2015 Larkspur Leisure Centre Dear Sirs, Please cancel my membership from 28 February 2015.';
  assert.equal(writtenOn(smudged), '2015-02-28');
  assert.equal(daySaid('2015-02-28', smudged), null);
  const clear = 'Harold Finch\n2 February 2015\nPlease cancel my membership from 28 February 2015.';
  assert.equal(daySaid(writtenOn(clear), clear), '2015-02-02');
  assert.equal(daySaid('2015-02-02', 'I wrote to them today, 2 February 2015, to cancel.'), '2015-02-02');
  assert.match(cancelledReply(A, { date: daySaid('2015-02-28', smudged), end: '2015-02-28', text: smudged, by_him: true }), /cancelled this membership in writing, to end on 28 February 2015\./);
});

test('a reply never accuses, never owns the debt and never offers to pay', () => {
  for (const bad of ['Walter does not owe this debt and you must stop writing. Or we will see you in court.', 'You received his cancellation in 2009.', 'If this is right we will pay at once.', 'He forgot.', 'He is ill.', 'I write on behalf of my father.', 'word '.repeat(121), 'One. Two. Three. Four. Five. Six. Seven.']) {
    assert.ok(replyProblem(bad, 'first', null), bad.slice(0, 40));
  }
  for (const good of [pinefield.reply!, evergreen.reply!, 'He still will not settle for less.'.replace('settle', 'accept'), detailsReply(A, null, false), 'You wrote from Court Street Dental. Please send a copy.']) {
    assert.equal(replyProblem(good, 'first', 'Court Street Dental'), null, good.slice(0, 40));
  }
  assert.equal(replyProblem(pinefield.chase!, 'chase', 'Pinefield Health Club'), null);
});

test('a letter that is not Walter\'s never speaks of Walter, and a person may be called Sue', () => {
  const proof = { date: '2009-11-03', end: null, text: 'Please cancel my membership', by_him: true };
  for (const [who, sign] of [
    [whoFor('visit', 'Sue Miller'), 'The family, helping Sue Miller with the post.'],
    [whoFor('visit', null), 'The family, helping with the post.'],
    [whoFor(FAMILY, null, { FAMILY_MODE: '1', FAMILY_NAME: 'Ada Court', FAMILY_SIGN_OFF: 'Ben, helping his mother with her post.' }), 'Ben, helping his mother with her post.'],
  ] as const) {
    const facts = { ...A, who };
    const chase = cancelledChase(facts, proof, { sent: ['2026-12-05'], replied: null, again: null, attached: true });
    for (const [kind, words] of [['first', cancelledReply(facts, proof)], ['first', detailsReply(facts, proof, true)], ['first', detailsReply(facts, null, false)], ['chase', chase]] as const) {
      assert.doesNotMatch(words, /Walter|Carol|Pruett|\bhe\b|\bhis\b(?! mother)/, words);
      assert.equal(replyProblem(words, kind, 'Pinefield Health Club', who.name), null, words);
    }
    assert.ok(cancelledReply(facts, proof).endsWith(sign));
  }
  assert.match(cancelledReply({ ...A, who: whoFor('visit', null) }, proof), /\. The account holder cancelled this membership/);
  assert.ok(replyProblem('Miller will sue you.', 'first', null, 'Sue Miller'));
});

test('her yes covers the words, the pages and the address', () => {
  const one = { body: 'Hello.', pages: [{ paper_id: 1, page: 1 }], send_to: 'a@b.example' };
  const all = [one, { ...one, body: 'Hello!' }, { ...one, pages: [{ paper_id: 1, page: 2 }] }, { ...one, send_to: 'a@c.example' }, { ...one, send_to: null }, { ...one, pages: [{ paper_id: 1, page: 1, covered: 'x' }] }].map(hashOf);
  assert.equal(new Set(all).size, 6);
  assert.equal(hashOf({ ...one }), all[0]);
});
