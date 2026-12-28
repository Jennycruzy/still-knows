import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILY } from '../src/home/db.ts';
import { askPapers } from '../src/home/question.ts';
import { wholeHouse } from './desk.ts';
import { freshDb, shelve } from './shelf.ts';

// Her own questions, put to everything on his computer. The words alone answer here, without the search by meaning.

// What she asks, the paper that should lie on top, and words that should be underlined on it.
const HAS_AN_ANSWER: [string, RegExp, RegExp][] = [
  ['When did he last pay the house insurance, and how much?', /^house insurance 2026/, /612\.00.*2 February 2026/s],
  ['Did he cancel Pinefield?', /cancel pinefield/, /cancel my membership/],
  ['Who has the water account now?', /water/, /Tarnbeck|water/],
  ['How are the tomatoes?', /./, /tomato/i],
  ['When did he end the storage room?', /cancel storage/, /31 August 2007/],
  ['What did the dentist cost?', /dentist paid/, /85\.00/],
  ['How much was the last electricity bill?', /light sep 2026/, /71\.30/],
  ['When was his last phone bill?', /phone sep 2026/, /2026/],
  ['What is the lawn man\'s account number?', /cancel lawn/, /GL-3310/],
  ['When did he retire from the parts counter?', /ray retired|counter/, /./],
  ['Did he pay the cable in May 2015?', /cable receipt may/, /May 2015/],
  ['Is the cable account closed?', /cable closed/, /closed/],
  ['How much was the heating oil?', /oil/, /212\.40|198\.75/],
  ['When did he cancel the gardening magazine?', /cancel magazine/, /2013/],
  ['Did he renew the book club?', /welcome back/, /renewed/],
  ['Which records club was he in?', /records club/, /BR-7751/],
  ['What goes in the tomato soup?', /recipe tomato soup/, /./],
  ['Where is the shed key?', /shed key/, /./],
  ['When did he buy the computer?', /first letter|computer/, /./],
  ['How much is the newspaper now?', /paper jul-sep 2026/, /39\.00/],
  ['When did he last pay the water?', /water paid 2015/, /December 2015/],
  ['Did he tell Evergreen to stop?', /evergreen cancel/, /cancel/],
  ['What does the refuse cost now?', /refuse jul-sep 2026/, /27\.50/],
  ['Where did he leave the good scissors?', /scissors|garden|part|list|to do/, /scissors/],
  ['When did he last pay the dentist?', /dentist paid/, /85\.00|1 July 2013|June 2013/],
  ['How much does he pay for the phone now?', /phone sep 2026/, /32\.80/],
  ['Has he left the motor club?', /evergreen cancel/, /cancel/],
  ['When did he stop the lawn cutting?', /cancel lawn/, /31 March 2013/],
  ['What was the last rubbish bill?', /refuse jul-sep 2026/, /27\.50|2026/],
  ['Did he ever have a gym membership?', /pinefield/, /membership/],
  ['What is Lou\'s Fernbrake number?', /from lou cable/, /FC-88240/],
  ['When did the water company change his account number?', /water new number/, /3381-07|1998/],
  ['Did he rent a locker?', /pinefield locker/, /locker/],
  ['How much was the cable television?', /cable bill|cable receipt/, /31\.50/],
  ['What did he say about the cribbage board?', /cribbage board/, /./],
  ['Where is the green umbrella?', /green umbrella/, /./],
  ['Did he complain about the pothole?', /pothole/, /pothole/],
  ['When did he pay for the oil delivery?', /oil paid 2012/, /198\.75/],
  ['How does he make onion gravy?', /onion gravy/, /./],
  ['What did he plant in the garden in 2016?', /garden .*2016/, /./],
  ['Is the polka record his to keep?', /records club/, /polka/],
  ['Who insures the house?', /house insurance/, /Marrowby/],
  ['When did he buy a mower?', /cancel lawn/, /mower/],
  ['What did the paint cost?', /receipt tin/, /\$/],
  ['Did he join the book club again?', /welcome back/, /renewed|back/],
  ['What did he pay for electricity in January 2010?', /light jan 2010/, /2010/],
  ['What did Ray say about the goose?', /goose/, /goose/],
  ['Which songs did the choir ask him to stop?', /choir/, /choir/],
];
const HAS_NONE = [
  'What is his blood type?', 'What is his doctor\'s phone number?', 'Where is his passport?', 'Which bank is he with?',
  'Who is his lawyer?', 'What is the wifi password?', 'When was his wedding?', 'How much is left on the mortgage?',
  'What is his pension?', 'Is he allergic to anything?', 'Which medicine does he take?', 'What is the number plate of the car?',
  'What is his social security number?', 'What songs does he want at his funeral?', 'Which hospital was he in?', 'Did he file his tax return?',
  'Does he have a credit card?', 'Does he have life insurance?', 'Does he pay for Netflix?', 'What is the combination of the safe?',
  'How much are his savings?', 'When is his next eye test?', 'Who is his landlord?', 'When does the internet contract end?',
  'What is his shoe size?', 'Who is his next of kin?', 'Where is his birth certificate?', 'Did he make a will?',
  'What is his bank account number?', 'Does he have a pacemaker?', 'When is his hip operation?', 'Who services the boiler?',
  'What is the alarm code?', 'Did he sell the car?', 'Which optician does he use?', 'What is his email password?',
  'Does he get a veterans benefit?', 'How much was the new roof?', 'Did he pay the plumber?', 'When was his last flu jab?',
  'Which church did he marry in?', 'Is the television licence paid?', 'Does he have a mobile contract?', 'What did the hearing aid cost?',
  'Did he cancel the milk?', 'Who is his accountant?', 'How much rent does he pay?', 'Is there a warranty on the fridge?',
];

const { db } = await wholeHouse();
const scope = { archive_id: FAMILY, visit_id: FAMILY };
const ask = (words: string) => askPapers(db, scope, null, words);

test('the right paper lies on top for at least 45 of 48 questions, and at least 42 of 48 without an answer find nothing', async (t) => {
  const missed: string[] = [];
  for (const [words, name, says] of HAS_AN_ANSWER) {
    const [best] = (await ask(words)).papers as { name: string; says: string }[];
    if (!best || !name.test(best.name) || !says.test(best.says)) missed.push(words);
  }
  const shown: string[] = [];
  for (const words of HAS_NONE) if ((await ask(words)).papers.length) shown.push(words);
  t.diagnostic(`right on top ${HAS_AN_ANSWER.length - missed.length} of ${HAS_AN_ANSWER.length}, nothing found ${HAS_NONE.length - shown.length} of ${HAS_NONE.length}`);
  assert.deepEqual([HAS_AN_ANSWER.length, HAS_NONE.length], [48, 48]);
  assert.ok(missed.length <= 3, missed.join('\n'));
  assert.ok(shown.length <= 6, shown.join('\n'));
});

test('the last one is the newest, with the sum and the day on it, and a bill is not called a payment', async () => {
  const house = await ask('When did he last pay the house insurance, and how much?');
  const best = house.papers[0] as any;
  assert.deepEqual([best.name, house.only_bill], ['house insurance 2026.jpg', true]);
  assert.match(best.says, /\$612\.00 is due .*\sPay by 2 February 2026\.$/s);
  assert.doesNotMatch(best.says, /Pay to|By phone/);
  assert.ok(best.marks.length);
  assert.equal((await ask('When did he last pay the water?')).only_bill, false);
  assert.equal((await ask('How much is the house insurance now?')).only_bill, false, 'she did not ask whether he paid');
  assert.deepEqual((await ask('What is his blood type?')).papers, []);
});

test('papers with one thing in common are shown newest first when she asks for the last one', async () => {
  const db = freshDb();
  for (const [day, what] of [['2012-05-01', 'the hall'], ['2015-05-01', 'the kitchen'], ['2009-05-01', 'the landing']]) shelve(db, { name: `carpet ${day}.txt`, text: `The carpet in ${what} was laid.`, date: day });
  assert.deepEqual((await askPapers(db, scope, null, 'Which carpet came last?')).papers.map((p: any) => p.says), ['kitchen', 'hall', 'landing'].map((w) => `The carpet in the ${w} was laid.`));
});
