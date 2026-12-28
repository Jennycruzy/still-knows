# Letters it has answered, and files it has opened

## 60 letters never used while building

Another writer wrote 60 letters with their old papers, and the right answer for each. They went through the finished code twice, with the live models.

| | First run | Second run |
|---|---|---|
| Right, by the answers as first written | 53 of 60 | 54 of 60 |
| Right, with two of those answers corrected | 55 of 60 | 56 of 60 |
| Real bills called NOT OWED | 0 | 0 |
| Unsure letters called NOT OWED | 0 | 0 |
| Letters wrongly called OWED | 0 | 0 |
| NOT OWED with another proof than expected | 0 | 0 |
| Right answers held back as CAN'T TELL | 7 as first written, 5 corrected | 6 as first written, 4 corrected |

**Every miss was a CAN'T TELL.** It asked the family to check a letter that his papers could have settled. It never gave a wrong stamp.

The two answers were corrected before the runs. They leaned on a damaged file, and here a damaged file never counts as proof.

## Questions put to his papers

"Ask his papers" was tried with 96 questions on the sample family's papers, by the words alone: 48 that a paper answers and 48 that none does. The first 48 were used while mending it. The other 48 were written before they were tried.

| | Before the mend | After, first 48 | After, other 48 at first try | After, all 96 |
|---|---|---|---|---|
| The right paper on top | 10 of 24 | 24 of 24 | 21 of 24 | 45 of 48 |
| Nothing shown when nothing fits | 14 of 24 | 22 of 24 | 20 of 24 | 42 of 48 |

A few everyday words were added after that first try, so the last column is no longer a blind count. A paper is shown when it speaks of at least six tenths of what was asked, with rare words weighing more. [The questions, as a test](../test/questions.test.ts).

## Files of every kind

43 real files, one of each kind, handed to the closed `reader`. **39 opened** and gave back words we knew were in them (or, for sound, more than a second of sound). 2 gave some words, which may help the search and can never prove anything. 2 had a password and stayed shut. [Results](../measure/formats-result.json), [script](../measure/formats.ts).

<details>
<summary>Every kind, with the file it was tried on</summary>

| Kind | File | Who made it | Result |
|---|---|---|---|
| Word 6 | `Word6.doc` | saved by that program, from the Apache POI test files | opened |
| Word 95 | `Word95.doc` | saved by that program, from the Apache POI test files | opened |
| Word 97 | `simple.doc` | saved by that program, from the Apache POI test files | opened |
| Word 97 to 2003 | `cancel pinefield.doc` | written by LibreOffice | opened |
| Word 2007 and later | `testOptionalHyphen.docx` | saved by that program, from the Apache Tika test files | opened |
| Works 3 | `testWORKSWordProcessor3.0.wps` | saved by that program, from the Apache Tika test files | opened |
| Works 4 | `testWORKSWordProcessor4.0.wps` | saved by that program, from the Apache Tika test files | opened |
| Works 2000 | `testWORKS2000.wps` | saved by that program, from the Apache Tika test files | opened |
| Works 7 | `testWORKS.wps` | saved by that program, from the Apache Tika test files | opened |
| Works letter | `old budget.wps` | written byte by byte by fixtures/oldformats.ts | opened |
| Works 7 spreadsheet | `testWORKSSpreadsheet7.0.xlr` | saved by that program, from the Apache Tika test files | opened |
| WordPerfect 4.2 | `testWordPerfect_42.doc` | saved by that program, from the Apache Tika test files | opened |
| WordPerfect 5.0 | `testWordPerfect_5_0.wp` | saved by that program, from the Apache Tika test files | opened |
| WordPerfect 5.1 | `testWordPerfect_5_1.wp` | saved by that program, from the Apache Tika test files | opened |
| WordPerfect 6 and later | `testWordPerfect.wpd` | saved by that program, from the Apache Tika test files | opened |
| Windows Write | `testMSWriteFile.wri` | saved by that program, from the Apache Tika test files | opened |
| Rich text | `testRTF.rtf` | saved by that program, from the Apache Tika test files | opened |
| OpenDocument letter | `testPhoneNumberExtractor.odt` | saved by that program, from the Apache Tika test files | opened |
| Excel 4 | `testEXCEL_4.xls` | saved by that program, from the Apache Tika test files | opened |
| Excel 5 | `testEXCEL_5.xls` | saved by that program, from the Apache Tika test files | opened |
| Excel 97 to 2003 | `testEXCEL.xls` | saved by that program, from the Apache Tika test files | opened |
| Excel 2007 and later | `test-columnar.xlsx` | saved by that program, from the Apache Tika test files | opened |
| OpenDocument spreadsheet | `test-columnar.ods` | saved by that program, from the Apache Tika test files | opened |
| Lotus 1-2-3, .wks | `testLotus123.wks` | saved by that program, from the Apache Tika test files | opened |
| Lotus 1-2-3, .wk1 | `testLotus123.wk1` | saved by that program, from the Apache Tika test files | opened |
| Lotus 1-2-3, .wk3 | `testLotus123.wk3` | saved by that program, from the Apache Tika test files | opened |
| Lotus 1-2-3, .wk4 | `testLotus123-lotusftp.wk4` | saved by that program, from the Apache Tika test files | opened |
| Plain text | `garden spring 2000.txt` | typed text, saved as it is | opened |
| Saved email, .eml | `testRFC822` | saved by that program, from the Apache Tika test files | opened |
| Saved web page | `testHTML.html` | saved by that program, from the Apache Tika test files | opened |
| PDF | `cable receipt dec.pdf` | written by LibreOffice | opened |
| PDF of a scan | `testOCR.pdf` | saved by that program, from the Apache Tika test files | opened |
| JPEG | `testOCR.jpg` | saved by that program, from the Apache Tika test files | opened |
| PNG | `testOCR.png` | saved by that program, from the Apache Tika test files | opened |
| TIFF, two pages | `testTIFF_multipage.tif` | saved by that program, from the Apache Tika test files | opened |
| iPhone photo, .heic | `letter.heic` | a page of ours saved by the pillow-heif library | opened |
| WAV sound | `note pinefield.wav` | spoken by a voice service | opened |
| MP3 sound | `testMP3id3v1.mp3` | saved by that program, from the Apache Tika test files | opened |
| Old phone recording, .amr | `testAMR.amr` | saved by that program, from the Apache Tika test files | opened |
| PowerPoint | `testPPT.ppt` | saved by that program, from the Apache Tika test files | some words |
| dBase | `testDBF.dbf` | saved by that program, from the Apache Tika test files | some words |
| Word with a password | `PasswordProtected.doc` | saved by that program, from the Apache POI test files | locked |
| Excel with a password | `xor-encryption-abc.xls` | saved by that program, from the Apache POI test files | locked |

</details>

## Letters photographed on a phone

We took 125 letters, each turned into six kinds of phone photo by a script. The reader's own programs read all 750, and the words they got back went through the same plain checks as a live letter. **No photo led to a different stamp from its clean copy.** When a photo was too poor, the answer became CAN'T TELL.

68 of the 125 letters get NOT OWED or OWED from their clean copy. This many kept it:

| The photo is | Kept its stamp, of 68 | Became CAN'T TELL |
|---|---|---|
| Flat | 68 | 0 |
| Tilted | 68 | 0 |
| In shadow | 68 | 0 |
| Folded | 68 | 0 |
| Blurred | 65 | 3 |
| Tilted, shadowed, folded and blurred at once | 40 | 28 |

No model was called. This tries the reading and the plain checks alone: what a model would put forward was written in beforehand, and the second look was set to always say yes. [The words read back](../measure/photo-words.json), [the script](../measure/photos.ts), [the test](../test/decide.test.ts).
