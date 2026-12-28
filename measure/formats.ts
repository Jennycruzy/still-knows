import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readerAt } from '../src/home/reader_client.ts';

// Hands one file of each kind to the closed reader and looks for words we know are in it.
// Old files that somebody else saved years ago are fetched from two open source test sets and never kept here.
//   READER_URL=http://... node measure/formats.ts

const TIKA = 'https://raw.githubusercontent.com/apache/tika/a3bcbca7924abb6cd74ee0159d85c505b130dbf5/tika-parsers/tika-parsers-standard/';
const POI = 'https://raw.githubusercontent.com/apache/poi/71467e94b5b8e0d4365d71fe63848491836ef9ed/test-data/';
const tests = (name: string, module?: string) => `${TIKA}${module ? `tika-parsers-standard-modules/tika-parser-${module}-module` : 'tika-parsers-standard-integration-tests'}/src/test/resources/test-documents/${name}`;
const his = (path: string) => join(import.meta.dirname, '../fixtures/walter', path);

const TIKA_SAID = 'saved by that program, from the Apache Tika test files';
const POI_SAID = 'saved by that program, from the Apache POI test files';
const WORKS = 'This is an example document made with Microsoft Works Word Processor 7.0';
const SQUARES = 'Sample Excel Worksheet - Numbers and their Squares';

type Row = { kind: string; made: string; from: string; words: string | null; sound?: true };
const ROWS: Row[] = [
  { kind: 'Word 6', made: POI_SAID, from: `${POI}document/Word6.doc`, words: 'The quick brown fox jumps over the lazy dog' },
  { kind: 'Word 95', made: POI_SAID, from: `${POI}document/Word95.doc`, words: 'The quick brown fox jumps over the lazy dog' },
  { kind: 'Word 97', made: POI_SAID, from: `${POI}document/simple.doc`, words: 'This is a simple file created with Word 97-SR2.' },
  { kind: 'Word 97 to 2003', made: 'written by LibreOffice', from: his('Letters/Cancellations/cancel pinefield.doc'), words: 'Please cancel my membership, account PF-20417, from 30 November 2009.' },
  { kind: 'Word 2007 and later', made: TIKA_SAID, from: tests('testOptionalHyphen.docx'), words: 'optionalhyphen' },
  { kind: 'Works 3', made: TIKA_SAID, from: tests('testWORKSWordProcessor3.0.wps'), words: WORKS },
  { kind: 'Works 4', made: TIKA_SAID, from: tests('testWORKSWordProcessor4.0.wps'), words: WORKS },
  { kind: 'Works 2000', made: TIKA_SAID, from: tests('testWORKS2000.wps'), words: WORKS },
  { kind: 'Works 7', made: TIKA_SAID, from: tests('testWORKS.wps'), words: WORKS },
  { kind: 'Works letter', made: 'written byte by byte by fixtures/oldformats.ts', from: his('Misc/old budget.wps'), words: 'Water, light, telephone and paper: 96 dollars a month.' },
  { kind: 'Works 7 spreadsheet', made: TIKA_SAID, from: tests('testWORKSSpreadsheet7.0.xlr', 'microsoft'), words: 'This is an example spreadsheet made with Microsoft Works Spreadsheet 7.0' },
  { kind: 'WordPerfect 4.2', made: TIKA_SAID, from: tests('testWordPerfect_42.doc', 'miscoffice'), words: 'Sluwe Sjaantje sloeg de slome slager' },
  { kind: 'WordPerfect 5.0', made: TIKA_SAID, from: tests('testWordPerfect_5_0.wp', 'miscoffice'), words: 'astronaut Shannon W. Lucid accepts a congratulatory phone call' },
  { kind: 'WordPerfect 5.1', made: TIKA_SAID, from: tests('testWordPerfect_5_1.wp', 'miscoffice'), words: 'Western Gulf of Alaska Petroleum Development Scenarios' },
  { kind: 'WordPerfect 6 and later', made: TIKA_SAID, from: tests('testWordPerfect.wpd', 'miscoffice'), words: 'On or about the test' },
  { kind: 'Windows Write', made: TIKA_SAID, from: tests('testMSWriteFile.wri'), words: 'Document Register' },
  { kind: 'Rich text', made: TIKA_SAID, from: tests('testRTF.rtf', 'microsoft'), words: 'Test d’indexation Word' },
  { kind: 'OpenDocument letter', made: TIKA_SAID, from: tests('testPhoneNumberExtractor.odt'), words: 'This is a test document with a list of phone numbers' },
  { kind: 'Excel 4', made: TIKA_SAID, from: tests('testEXCEL_4.xls', 'microsoft'), words: 'Recommended and Average Recommended Additional Tax After Examination' },
  { kind: 'Excel 5', made: TIKA_SAID, from: tests('testEXCEL_5.xls', 'microsoft'), words: SQUARES },
  { kind: 'Excel 97 to 2003', made: TIKA_SAID, from: tests('testEXCEL.xls', 'microsoft'), words: SQUARES },
  { kind: 'Excel 2007 and later', made: TIKA_SAID, from: tests('test-columnar.xlsx', 'microsoft'), words: 'This is row 0 of 10' },
  { kind: 'OpenDocument spreadsheet', made: TIKA_SAID, from: tests('test-columnar.ods'), words: 'This is row 0 of 10' },
  { kind: 'Lotus 1-2-3, .wks', made: TIKA_SAID, from: tests('testLotus123.wks'), words: 'X Y Z 1 10 10' },
  { kind: 'Lotus 1-2-3, .wk1', made: TIKA_SAID, from: tests('testLotus123.wk1'), words: 'OBSERV DATE X Y SOIL TEXT DEPTH' },
  { kind: 'Lotus 1-2-3, .wk3', made: TIKA_SAID, from: tests('testLotus123.wk3'), words: 'NO DATE VMC5_10' },
  { kind: 'Lotus 1-2-3, .wk4', made: TIKA_SAID, from: tests('testLotus123-lotusftp.wk4'), words: '67543 Mordocs Arthur' },
  { kind: 'Plain text', made: 'typed text, saved as it is', from: his('Garden/garden spring 2000.txt'), words: '18 April 2000. Robin sat on the fork handle and supervised.' },
  { kind: 'Saved email, .eml', made: TIKA_SAID, from: tests('testRFC822', 'mail'), words: 'RFC822 messages not parsed' },
  { kind: 'Saved web page', made: TIKA_SAID, from: tests('testHTML.html', 'html'), words: 'Test Indexation Html' },
  { kind: 'PDF', made: 'written by LibreOffice', from: his('Bills/cable receipt dec.pdf'), words: 'Received with thanks $31.50 on account FC-88213 for December 2015.' },
  { kind: 'PDF of a scan', made: TIKA_SAID, from: tests('testOCR.pdf', 'pdf'), words: 'Happy New Year 2003!' },
  { kind: 'JPEG', made: TIKA_SAID, from: tests('testOCR.jpg', 'ocr'), words: 'Apache Tika OCR Testing' },
  { kind: 'PNG', made: TIKA_SAID, from: 'https://raw.githubusercontent.com/apache/tika/a3bcbca7924abb6cd74ee0159d85c505b130dbf5/tika-parsers/tika-parsers-extended/tika-parsers-extended-integration-tests/src/test/resources/test-documents/testOCR.png', words: 'This file contains some words.' },
  { kind: 'TIFF, two pages', made: TIKA_SAID, from: tests('testTIFF_multipage.tif', 'ocr'), words: 'Multipage TIFF Example Page 2' },
  { kind: 'iPhone photo, .heic', made: 'a page of ours saved by the pillow-heif library', from: join(import.meta.dirname, 'letter.heic'), words: 'account PF-20417' },
  { kind: 'WAV sound', made: 'spoken by a voice service', from: his('Garden/note pinefield.wav'), words: null, sound: true },
  { kind: 'MP3 sound', made: TIKA_SAID, from: tests('testMP3id3v1.mp3', 'audiovideo'), words: null, sound: true },
  { kind: 'Old phone recording, .amr', made: TIKA_SAID, from: tests('testAMR.amr'), words: null, sound: true },
  { kind: 'PowerPoint', made: TIKA_SAID, from: tests('testPPT.ppt', 'microsoft'), words: 'Sample Powerpoint Slide' },
  { kind: 'dBase', made: TIKA_SAID, from: tests('testDBF.dbf', 'miscoffice'), words: 'Whan that aprill' },
  { kind: 'Word with a password', made: POI_SAID, from: `${POI}document/PasswordProtected.doc`, words: null },
  { kind: 'Excel with a password', made: POI_SAID, from: `${POI}spreadsheet/xor-encryption-abc.xls`, words: null },
];

const reader = process.env.READER_URL;
if (!reader) throw new Error('set READER_URL');
const open = readerAt(reader);
const flat = (text: string) => text.replace(/\s+/g, ' ');

const rows = [];
for (const r of ROWS) {
  const answer = r.from.startsWith('http') ? await fetch(r.from) : null;
  if (answer && !answer.ok) throw new Error(`${r.from}: ${answer.status}`);
  const bytes = answer ? Buffer.from(await answer.arrayBuffer()) : readFileSync(r.from);
  const got = await open(bytes, basename(r.from), 10);
  const text = 'pages' in got ? flat(got.pages.map((p) => p.text).join(' ')) : '';
  const right = r.sound ? got.how === 'sound' && got.seconds > 1 : r.words !== null && text.includes(r.words);
  const result = got.how === 'locked' ? 'locked' : !right ? 'not opened' : got.how === 'salvaged' ? 'some words' : 'opened';
  rows.push({ kind: r.kind, file: basename(r.from), made: r.made, sha256: createHash('sha256').update(bytes).digest('hex'), result, how: got.how });
  console.log(result.padEnd(11), r.kind, result === 'not opened' ? text.slice(0, 200) : '');
}
writeFileSync(join(import.meta.dirname, 'formats-result.json'), `${JSON.stringify({ run: new Date().toISOString(), rows }, null, 1)}\n`);
