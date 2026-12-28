import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf } from '../src/reader/kind.ts';
import { unzip, ZipRefused } from '../src/reader/zip.ts';
import { readableStrings, wordCount } from '../src/reader/words.ts';
import { makeZip } from './make.ts';

const limits = { files: 20, bytes: 1_000_000 };
const letter = Buffer.from('A letter about water.');

test('zip names cannot point outside, and links are dropped', () => {
  const files = unzip(makeZip([
    { name: '../../etc/passwd', bytes: letter },
    { name: 'C:\\Letters\\water.txt', bytes: letter },
    { name: 'Bills/water.txt', bytes: letter },
    { name: 'shortcut', bytes: Buffer.from('/etc/shadow'), link: true },
  ]), limits);
  assert.deepEqual(files.map((f) => f.name), ['passwd', 'water.txt', 'water (2).txt']);
});

test('marks that turn letters round are taken out of zip names', () => {
  const files = unzip(makeZip([{ name: 'bill\u2066\u202egpj.exe', bytes: Buffer.from('a') }]), { files: 5, bytes: 1000 });
  assert.equal(files[0].name, 'billgpj.exe');
});

test('a zip that is too much is refused whole', () => {
  const many = Array.from({ length: 21 }, (_, i) => ({ name: `${i}.txt`, bytes: letter }));
  assert.throws(() => unzip(makeZip(many), limits), ZipRefused);
  assert.throws(() => unzip(makeZip([{ name: 'big.txt', bytes: Buffer.alloc(1_000_001) }]), limits), ZipRefused);
  assert.throws(() => unzip(makeZip([{ name: 'in.zip', bytes: makeZip([{ name: 'a.txt', bytes: letter }]) }]), limits), ZipRefused);
});

test('a zip that lies about its size stops at the size it gave', () => {
  assert.throws(() => unzip(makeZip([{ name: 'bomb.txt', bytes: Buffer.alloc(50_000_000), claimedSize: 10 }]), limits));
});

test('a file is judged by its bytes and not by its name', () => {
  assert.equal(kindOf(Buffer.from('%PDF-1.4 ...'), 'holiday.jpg').is, 'pdf');
  assert.equal(kindOf(Buffer.from('just words'), 'virus.exe').is, 'text');
  assert.equal(kindOf(Buffer.alloc(0), 'empty.doc').is, 'unknown');
});

test('damaged files give back only lines with real words', () => {
  const sentence = 'Please cancel my magazine, account GF-1190, from today.';
  const junk = Buffer.from(Array.from({ length: 400 }, (_, i) => (i * 73) % 256));
  const latin = readableStrings(Buffer.concat([junk, Buffer.from(sentence), junk]));
  const wide = readableStrings(Buffer.concat([junk, Buffer.from(sentence, 'utf16le'), junk]));
  assert.ok(latin.includes(sentence));
  assert.ok(wide.includes(sentence));
  assert.ok(wordCount(readableStrings(junk)) < 5);
});

test('a Lotus sheet is known by its first bytes, and a saved page under the notes it starts with', () => {
  const lotus = (version: number, mark: number) => Buffer.from([0, 0, version, 0, 0, mark, 1, 2, 3, 200, 0, 0]);
  assert.deepEqual(kindOf(lotus(2, 4), 'water.xls'), { is: 'office', ext: 'wk1' });
  assert.deepEqual(kindOf(lotus(0x1a, 0x10), 'water'), { is: 'office', ext: 'wk3' });
  assert.equal(kindOf(Buffer.from('<?xml version="1.0"?>\n<!-- one --><!-- two -->\n<html><body>Hello</body></html>'), 'a').is, 'html');
  assert.equal(kindOf(Buffer.from('<!-- one --> just words'), 'a').is, 'text');
  const began = Date.now();
  assert.equal(kindOf(Buffer.from('<!-- -->'.repeat(200_000)), 'a').is, 'text');
  assert.equal(kindOf(Buffer.from('<!--'.repeat(200_000)), 'a').is, 'text');
  assert.ok(Date.now() - began < 2000);
});
