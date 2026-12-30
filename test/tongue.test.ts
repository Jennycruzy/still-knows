import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answerIn, joined, turn, wholly } from '../page/tongue.js';
import { LINES, ONLY, WORDS } from '../page/tongues.js';

const LANGS = ['es', 'fr', 'de', 'it'] as const;
const slots = (line: string) => [...line.matchAll(/\{([^}:]+)\}/g)].map((m) => m[1].replace(/^H/, 'h')).sort();
const numbers = (text: string) => (text.match(/\d+(?:[.,]\d+)*/g) ?? []).sort();

test('every line is there in all five languages, with the same names, sums and dates to fill in', () => {
  for (const row of [...LINES, ...WORDS]) {
    assert.equal(row.length, 5, row[0]);
    for (const [i, to] of row.slice(1).entries()) {
      assert.ok(to.trim(), `${LANGS[i]}: ${row[0]}`);
      // German and the others may leave out whose papers they are, but never a name, a sum or a date.
      const facts = (line: string) => [...new Set(slots(line).filter((s) => !/^(his|he|this|kind)\d?$/.test(s)))];
      assert.deepEqual(facts(to), facts(row[0]), `${LANGS[i]}: ${row[0]}`);
      assert.deepEqual(numbers(to.replace(/\{[^}]*\}/g, '')), numbers(row[0].replace(/\{[^}]*\}/g, '')), `${LANGS[i]}: ${row[0]}`);
    }
  }
  assert.equal(new Set(LINES.map(([en]) => en)).size, LINES.length, 'no line is there twice');
  for (const row of Object.values(ONLY)) assert.ok(row.slice(1).every(Boolean));
});

test('the answer comes from the list, and the three can never be taken for one another', () => {
  assert.deepEqual(LANGS.map((l) => [answerIn(l, 'NOT OWED'), answerIn(l, 'OWED'), answerIn(l, "CAN'T TELL")]), [
    ['No se debe', 'Se debe', 'No lo puedo saber'],
    ['Ce n’est pas dû', 'C’est dû', 'Je ne peux pas le dire'],
    ['Das ist nicht geschuldet', 'Das ist geschuldet', 'Das kann ich nicht sagen'],
    ['Non è dovuto', 'È dovuto', 'Non posso dirlo'],
  ]);
});

// Sentences the way the code puts them together, one for each shape.
const SAID = [
  "His papers stop in 2016, so I can't see what came later.",
  'He ended it long before, and after 2011 there are months with no paper of his.',
  'I found gym letter.doc, but the file is damaged and I could only read parts of it. That is not enough to be sure. Look for the same letter on paper, or another copy.',
  "This does not match his last bill: I could not read his last bill for sure.",
  'This may be paid already: see bank june.pdf.',
  'This is the bill you already kept: his account, the same months and the same $46.20. I found nothing showing it was paid.',
  'This one looks right. It is his account, and the last bill you kept was $44.10. I found nothing showing this one was paid.',
  "He cancelled this in 2009, before the months they are charging for. Here is his letter.",
  "This was paid. Here is the bank's own paper that says so.",
  "He cancelled in 2011. But his papers stop in 2016, so I can't see if he joined again. Check: any Evergreen Motor Club card in his wallet, or a payment on a recent bank statement.",
  "He ended it long before, in 2009. That alone can't settle a charge for 2026.",
  'You wrote on 2 December 2026 about $89.00 on account PF-20417 for January to March 2010.',
  'Walter Pruett cancelled this membership in writing on 3 November 2009, to end on 30 November 2009.',
  'A copy is attached. Please confirm in writing that nothing is owed.',
  'Please tell us in writing what this charge is for and which dates it covers, and send a copy of anything Walter Pruett signed.',
  'Carol, helping her father Walter with his post.',
];

test('what the code says is known in every language, and every sum, number and year is still there', () => {
  for (const lang of LANGS) for (const en of SAID) {
    const parts = turn(en, lang);
    assert.ok(wholly(parts), `${lang}: ${parts.filter((p) => p.to === null).map((p) => p.en).join(' | ')}`);
    assert.deepEqual(numbers(joined(parts)), numbers(en), `${lang}: ${joined(parts)}`);
    for (const name of ['Evergreen Motor Club', 'Walter Pruett', 'PF-20417', 'gym letter.doc']) assert.equal(joined(parts).includes(name), en.includes(name), `${lang}: ${en}`);
  }
});

test('every fixed sentence in the decision and the replies is on the list', () => {
  for (const file of ['decide', 'run', 'shown', 'replies', 'view']) {
    const code = readFileSync(join(import.meta.dirname, `../src/home/${file}.ts`), 'utf8');
    const said = [...code.matchAll(/'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)"/g)].map((m) => (m[1] ?? m[2]).replaceAll("\\'", "'")).filter((s) => /^[A-Z][a-z' ].* .*[.]$/.test(s) && !/JSON|^Dear/.test(s));
    for (const en of said) for (const lang of LANGS) assert.ok(wholly(turn(en, lang)), `${file}, ${lang}: ${en}`);
  }
});

test('a sentence that is not on the list is never guessed at', () => {
  for (const en of ['Pay this at once.', 'Your father owes nothing at all.', 'Not owed, or so they say.', 'His wallet.']) for (const lang of LANGS) assert.deepEqual(turn(en, lang), [{ en, to: null }]);
  // A name may hold a full stop, but never a whole sentence.
  assert.equal(wholly(turn('You wrote about $5.00 on account X-1. It is all owed.', 'es')), false);
});

test('a name taken from a letter is carried over as it stands, whatever it says', () => {
  const en = 'You wrote about $5.00 on account Not owed.';
  for (const lang of LANGS) assert.match(joined(turn(en, lang)), /Not owed/);
});

test('the closed computer line says only what that run did, and it and the sample papers are known in every language', async () => {
  Object.assign(globalThis, { document: { documentElement: { dataset: {} } } }); // the page's words ask the page whose copy it is
  const { BUTTONS, SAYS, whyClosed } = await import('../page/words.js');
  const why = 'Old files can carry hidden orders or viruses, so his old Word file ';
  const lines = [
    [{ waiting: true }, 'is being opened on a second computer, away from all his other papers.'],
    [{ wiped: 5204 }, 'was opened on a second computer, away from all his other papers.'],
    [{ closed: true }, 'was opened on a second computer that cannot reach the internet.'],
    [{ closed: true, wiping: true }, 'was opened on a second computer that cannot reach the internet, and that computer is being wiped now.'],
    [{ closed: true, wiped: 5204 }, 'was opened on a second computer that cannot reach the internet, and that computer was then wiped.'],
  ] as const;
  for (const [did, said] of lines) assert.equal(whyClosed(did as any), why + said);
  for (const lang of LANGS) for (const line of [...lines.map(([did]) => whyClosed(did as any)), BUTTONS.samples, ...Object.values(SAYS.samples)]) assert.ok(wholly(turn(line as string, lang)), `${lang}: ${line}`);
});
