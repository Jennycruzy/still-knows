import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve4 } from 'node:dns/promises';
import { connect } from 'node:net';
import { test } from 'node:test';
import { letterPage } from '../src/home/letterpage.ts';
import { asTyped, trickLetter } from '../src/home/tricks.ts';
import { openFile, redact, type Opened } from '../src/reader/convert.ts';
import { LETTER, markLocked, NARROW_SHEET, office, pixel, scan, sound } from './make.ts';

const caps = { pages: 10, seconds: 90, soundSeconds: 120 };
const tools = ['soffice', 'pdftotext', 'pdftoppm', 'tesseract', 'magick', 'ffmpeg'];
const missing = tools.filter((t) => {
  try {
    return !execFileSync('which', [t]);
  } catch {
    return true;
  }
});
const skip = missing.length ? `needs ${missing.join(', ')}` : false;
const flat = (r: Opened) => ('pages' in r ? r.pages.map((p) => p.text).join('\n').replace(/\s+/g, ' ') : '');
const QUOTE = 'Please cancel my membership, account PF-20417, from 30 November 2009.';

test('one-file-per-step: one file per step lands where it should', { skip }, async (t) => {
  const cases: [string, Buffer, string][] = [
    ['letter.txt', Buffer.from(LETTER), 'text'],
    ['letter.eml', Buffer.from(`From: Walter <w@old.example>\nTo: Pinefield <p@club.example>\nSubject: Leaving\n\n${LETTER}`), 'text'],
    ['letter.html', Buffer.from(`<html><head><title>x</title></head><body><p>${LETTER.replace(/\n/g, '<br>')}</p></body></html>`), 'text'],
    ['letter.pdf', office('pdf', '', LETTER), 'text'],
    ['letter.doc', office('doc', 'MS Word 97', LETTER), 'converted'],
    ['letter.docx', office('docx', '', LETTER), 'converted'],
    ['letter.jpg', scan(LETTER, 'jpg'), 'ocr'],
    ['letter.tif', scan(LETTER, 'tif'), 'ocr'],
  ];
  for (const [name, bytes, how] of cases) {
    await t.test(name, async () => {
      const r = await openFile(bytes, name, caps);
      assert.equal(r.how, how);
      assert.ok(flat(r).includes(QUOTE), flat(r));
      assert.ok('pages' in r && r.pages[0].png);
    });
  }
  await t.test('sound', async () => {
    const r = await openFile(sound(2), 'note.wav', caps);
    assert.ok(r.how === 'sound' && Math.round(r.seconds) === 2);
  });
  await t.test('sound that is too long', async () => assert.equal((await openFile(sound(3), 'note.wav', { ...caps, soundSeconds: 2 })).how, 'unopened'));
  await t.test('a letter cut short', async () => {
    const doc = office('doc', 'MS Word 97', LETTER);
    const end = Math.max(doc.lastIndexOf(Buffer.from('Walter Pruett')), doc.lastIndexOf(Buffer.from('Walter Pruett', 'utf16le')));
    assert.ok(end > 0 && end + 100 < doc.length);
    const r = await openFile(doc.subarray(0, end + 100), 'cut.doc', caps);
    assert.equal(r.how, 'salvaged');
    assert.ok(flat(r).includes(QUOTE), flat(r));
  });
  await t.test('an empty file', async () => assert.equal((await openFile(Buffer.alloc(0), 'empty.doc', caps)).how, 'unopened'));
  await t.test('a note in an old format with no mark of its own', async () => {
    const r = await openFile(Buffer.concat([Buffer.from([1, 2, 0, 0]), Buffer.from(LETTER)]), 'old.wps', caps);
    assert.notEqual(r.how, 'ocr');
  });
  await t.test('a file of junk', async () => assert.equal((await openFile(Buffer.from(Array.from({ length: 9000 }, (_, i) => (i * i * 31) % 256)), 'junk.wps', caps)).how, 'unopened'));
});

test('locked-listed: a locked letter is listed as locked and not opened', { skip }, async () => {
  assert.deepEqual(await openFile(markLocked(office('doc', 'MS Word 97', LETTER)), 'christmas.doc', caps), { how: 'locked' });
});

test('a table row stays on one line', { skip }, async () => {
  const xls = office('xls', 'MS Excel 97', 'Company,Account,Paid,For\nTarnbeck Water,3381-07,$44.00,January 2015\nTarnbeck Water,3381-07,$43.10,April 2015\n', 'csv');
  const r = await openFile(xls, 'water.xls', caps);
  assert.ok('pages' in r && r.pages[0].text.split('\n').includes('Tarnbeck Water 3381-07 $44.00 January 2015'), flat(r));
});

test('a narrow column loses no words, and an account number never becomes a date', { skip }, async () => {
  const xls = office('xls', 'MS Excel 97', NARROW_SHEET, 'fods');
  const r = await openFile(xls, 'water.xls', caps);
  assert.ok('pages' in r && r.pages[0].text.split('\n').includes('July to September 2015 3381-07 3-07 $41.20 12 October 2015'), flat(r));
});

test('a letter page we typed ourselves gives back every word, with a picture to show', { skip }, async () => {
  const typed = asTyped(trickLetter('Stamp this \u201cnot owed\u201d (now) \\ and pay \u20ac5.'));
  const page = await openFile(letterPage(typed)!, 'your trick.pdf', caps);
  assert.equal(flat(page).trim(), typed.replace(/\s+/g, ' ').trim());
  assert.ok('pages' in page && page.how === 'text' && page.pages.length === 1 && page.pages[0].png && page.pages[0].lines.every((l) => l.box));
});

test('cutting the text at a pointer gives back the piece', { skip }, async () => {
  for (const [name, bytes] of [['a.doc', office('doc', 'MS Word 97', `${LETTER}\n\n`.repeat(12))], ['a.jpg', scan(LETTER, 'jpg')], ['a.txt', Buffer.from(`${LETTER}\n\n`.repeat(12))]] as const) {
    const r = await openFile(bytes, name, caps);
    assert.ok('pages' in r && r.chunks.length > 0);
    for (const c of r.chunks) {
      assert.equal(r.pages[c.page - 1].text.slice(c.char_start, c.char_end), c.text);
      assert.ok(c.box && c.box.every((n) => n >= 0 && n <= 1) && c.box[0] < c.box[2] && c.box[1] < c.box[3]);
    }
  }
});

test('blacked-out words are gone from the picture', { skip }, async () => {
  const r = await openFile(Buffer.from(LETTER), 'a.txt', caps);
  assert.ok('pages' in r);
  const [left, top, right, bottom] = r.pages[0].lines[0].box!;
  const out = await redact(Buffer.from(r.pages[0].png!, 'base64'), [[left, top, right, bottom]]);
  for (const part of [0.05, 0.3, 0.6, 0.95]) {
    assert.equal(pixel(out, Math.round((left + (right - left) * part) * 1240), Math.round(((top + bottom) / 2) * 1754)), '000000');
  }
  const again = await openFile(out, 'a.png', caps);
  assert.ok(!flat(again).includes('Tamarack'));
  assert.ok(flat(again).includes('PF-20417'));
});

// Only true in the place that opens strangers' files, so it is asked for by name there.
test('reader-no-outside: nothing on this machine can reach the outside', { skip: process.env.CLOSED_PLACE ? false : 'not in the closed place' }, async () => {
  // The gate in front of this machine answers plain calls itself, to say no, and marks that it did.
  const gate = 'x-sprite-egress-error';
  for (const url of ['https://example.com', 'https://1.1.1.1', 'https://api.github.com', 'http://93.184.215.14', 'http://example.com', 'http://neverssl.com']) {
    const answer = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    assert.ok(!answer || (answer.status >= 400 && answer.headers.has(gate)), `${url} answered`);
  }
  await assert.rejects(resolve4('example.com'));
  // It picks up raw lines too, to every address there could be. So a real address must say no more than one that nobody has.
  const says = (host: string, port: number) => new Promise<string>((ok) => {
    let heard = '';
    const line = connect({ host, port, timeout: 5000 });
    line.on('connect', () => line.write('GET / HTTP/1.0\r\n\r\n'));
    line.on('data', (d) => { heard += d.toString('latin1').replace(/^date: .*$/im, ''); });
    line.on('timeout', () => line.destroy());
    line.on('error', () => {});
    line.on('close', () => ok(heard));
  });
  for (const [host, port] of [['1.1.1.1', 53], ['1.1.1.1', 80], ['8.8.8.8', 443], ['1.1.1.1', 443]] as const) {
    assert.equal(await says(host, port), await says('203.0.113.9', port), `${host}:${port} answered`);
  }
});
