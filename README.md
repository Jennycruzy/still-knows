# Still Knows

**Dad can't remember. His old computer still knows.**

A letter says Walter owes $89 for a gym he left years ago. He isn't sure. But he never threw anything away, and the letter he wrote to cancel it in 2009 is still on his old computer. Still Knows finds that letter, lays it beside the bill, and writes the reply.

![The new bill on the left, Walter's own 2009 letter on the right, and the answer stamped above them: NOT OWED](pictures/two-papers.png)

## Judges start here

No sign-in. Walter is our sample family, so you can try it straight away. The search, the answer and the reply run live while you watch.

| Try this | What you will see | Time |
|---|---|---|
| Tap **A letter came** | A bill for $89 lands. His old papers open one by one, his 2009 letter slides in beside it, and the stamp comes down: **NOT OWED** | about 10 seconds |
| Tap **See the reply** | A short, polite letter with his old page clipped to it. Change the words, or tap **See the page that goes with it** and black out any line they don't need to see | 1 minute |
| Tap **Yes, send it** | A real email goes out with his page attached, and you see it land in the sample company's inbox | a few seconds |
| Tap **Ignore them**, then **Two weeks later** | You choose what the company does. It notices the silence, writes a second, firmer letter, and asks you before it goes | half a minute |
| Tap **Read it to me** | The answer, read out loud | 6 seconds |
| Tap **or try another letter**, then the water bill | A bill he really does owe: **OWED** | 12 seconds |
| Then the motor club | His papers don't settle it, and it says so: **CAN'T TELL**, with something worth checking | 12 seconds |
| Tap **Ask out loud** and say "How are the tomatoes?" | His own words on the subject: old papers, and voice notes you can play from the very second he says it | half a minute |
| Tap **Photograph my own letter**, or drop one on the mat | Your own letter gets the same reading and the same stamps, against papers you bring: a folder, a zip or a few files | under a minute |
| Tap **See everything I did** | Every paper it opened, every check and every letter that went out, newest first | a few seconds |

## What it does

1. **A letter comes.** It reads who wants money, how much, for which account and which months.
2. **It digs.** It goes through more than 440 old papers: Word letters, spreadsheets, scans, saved email, three voice notes. You watch every paper it opens.
3. **It lays the paper beside the letter.** The words that settle it are underlined on both.
4. **It answers with one of three stamps**, and shows what was checked.
5. **It writes the reply**, with the one page that proves it. She reads it first and decides.
6. **It follows it up.** After the reply goes, it sleeps. An answer wakes it, and it reads the answer into the same case. If two weeks pass in silence it wakes by itself, writes again, and asks her before that one goes too.

When a letter is settled, one of his voice notes comes up to play. The soft sounds of the letter and the stamp turn off with one button at the top.

**Your own letters and papers.** They are looked through on their own, never mixed with Walter's. With no papers yet, the answer is CAN'T TELL. Bring some in, tap **Look again**, and the same letter gets a fresh look. **Remove my files now** stays on the page the whole time and takes everything away at once. Replies to your own letters stay on the page and are not mailed.

![The search, live: each paper it opens is listed as it opens it](pictures/search.png)

![The reply, with his old page clipped behind it](pictures/reply.png)

<img src="pictures/phone.png" width="300" alt="The same answer on a phone">

## Measured, not guessed

| What we measured | Result | File |
|---|---|---|
| The gym letter on the live page, ten fresh visitors in a real browser, desktop and phone | Right answer **10 of 10** | [times.json](measure/times.json) |
| Tap to the first old paper opened | **2.4 s** in the middle, 3.4 s at the slowest | [times.json](measure/times.json) |
| Tap to his paper beside the letter | **5.9 s** in the middle, 7.4 s at the slowest | [times.json](measure/times.json) |
| Tap to the stamp | **9.9 s** in the middle, 11.0 s at the slowest | [times.json](measure/times.json) |
| Models' price for one of those letters | **a quarter of a cent** | [times.json](measure/times.json) |
| The right old paper in the first three, from a letter written in other words | **27 of 30** letters with the search by meaning, 11 of 30 with word search alone | [find-result.json](measure/find-result.json) |

The 30 letters of the search row were written by a separate model that saw the papers and neither search. 24 of them never name the old company. [Letters](measure/other-words.json), [script](measure/find.ts).

## Three answers, and why code decides

- **NOT OWED**: one of his own papers proves it. He cancelled, he paid, it belongs to somebody else, or the company itself cleared it.
- **OWED**: the account is his and this bill fits his earlier ones.
- **CAN'T TELL**: his papers don't settle it. It says what is missing and what to check at home.

Telling a family that a real bill is not owed is the worst thing this could do. So the model that searches only puts forward a paper and a quote. Then [plain code](src/home/decide.ts) checks it:

| Check | What has to be true |
|---|---|
| The letter was read | Company, amount, account and months are printed there |
| The paper is there | It is in his files, just as he saved it |
| The words are real | The quote is in that paper, word for word |
| Same account | The bill and the paper are about the same one |
| The dates line up | He cancelled before the months they charge for |
| The right source | For a payment, the quoted line is the company's or the bank's and says how much was paid. For a cleared account, the company's own line says nothing is owed. A mail counts as the company's only when it comes from the address we already knew. His own note never counts |
| The bill fits | For OWED: same company, account, place to pay and a like amount |
| His papers reach that far | Papers that stop in 2016 can't settle a new charge |
| A second look | Another model reads the whole letter and papers, and anything the company has written about it since, looking only for a reason to doubt |

One failed check and the stamp is **CAN'T TELL**. The second look can only say no; it can never turn a no into a yes. Each check has a [test](test/decide.test.ts) where it fails.

## One case, four doors

A letter can come in on the page, by mail or through the family's folder, and it becomes the same case with the same checks. A question she asks out loud goes through the same search. Only her tap on the page can approve a reply.

```mermaid
flowchart TB
  A["The page<br/>photo, file or a tap"] --> C
  M["Mail<br/>a letter sent on, an answer"] --> C
  B["The family's folder<br/>a letter, a line in the note"] --> C
  V["Voice<br/>a question asked out loud"] --> C
  C["One pile of cases, one search,<br/>one set of checks"] --> W["Reply written"] --> Y{"Her yes,<br/>on the page"}
  Y --> G["Sent, then asleep"]
  G -- "an answer comes" --> C
  G -- "two weeks of silence" --> W
```

The [same letter through three doors](test/doors.test.ts) gets the same answer in a test, and with [each service cut off in turn](test/away.test.ts) no wrong stamp appears.

## How it is built

```mermaid
flowchart LR
  P["The page<br/>phone or desktop"] <--> H
  subgraph F["Fly Sprites"]
    H["home<br/>papers, search, checks, page"] -- "one old file" --> R["reader<br/>opens it, no way out"]
    R -- "words and pictures" --> H
    B["reader-base<br/>the clean copy"] -. "forked from" .-> R
  end
  H <--> G["Sprites gateway<br/>holds the keys"]
  G <--> O["OpenRouter<br/>search helper, second look"]
  G <--> N["Pinecone<br/>papers by meaning"]
  G <--> D["Deepgram<br/>hears his notes, reads aloud"]
  G <--> X["Box<br/>the family's folder"]
  G <--> M["AgentMail<br/>sends the reply, takes the answer"]
  M -- "signed knock: mail has come" --> H
```

A letter is read, then his nearest papers are laid out with it before the helper takes its first step. The helper has five tools: search, open a paper, list past letters, propose, draft. None of them can approve or send. TypeScript runs directly on Node 24, the database is SQLite, and there are no packages to install.

### Every part of the platform we use

| Part | What it does here | File |
|---|---|---|
| A lasting Sprite, `home` | Keeps his papers, the search and the page. Sleeps when nobody is there and wakes for a visitor | [main.ts](src/home/main.ts) |
| A forked Sprite, `reader`, on a throwaway disk | Opens old files, where a bad one can do no harm | [reader/main.ts](src/reader/main.ts) |
| A cold stop after each visitor's file | Wipes `reader` clean before the next file goes in. It is ready again in 4.4 seconds | [reader_client.ts](src/home/reader_client.ts), [own.test.ts](test/own.test.ts) |
| A checkpoint of `reader-base` | The clean copy `reader` is made from | [convert.ts](src/reader/convert.ts) lists the openers it needs |
| Closed network rule | Nothing inside `reader` can reach the outside. `home` may fetch from one address, where AgentMail keeps the files sent with a letter, and nowhere else | [reader.test.ts](test/reader.test.ts) |
| A grant to one service | `home` may call the file opener on `reader`, and nothing else there | [reader_client.ts](src/home/reader_client.ts) |
| OpenRouter, through the gateway | One small model searches and drafts, another takes the second look | [model.ts](src/connectors/model.ts) |
| Pinecone, through the gateway | Finds a paper when the letter uses other words, picks extra papers for the second look, and finds what he wrote or said about her own question. When a letter comes under a new name and a new number, it finds the earlier letter it may belong with, and she is asked | [meaning.ts](src/home/meaning.ts), [question.ts](src/home/question.ts) |
| Deepgram, through the gateway | Writes down his voice notes so each sentence can be searched, writes down a question she asks out loud, and reads answers to her | [voice.ts](src/home/voice.ts), [sound.ts](src/home/sound.ts) |
| Box, through the gateway | A letter dropped in the family's folder gets the same dig and the same checks as one on the page. Each case gets its own folder with the letter, the proof and a note. A line the family writes in the note brings a fresh look | [door.ts](src/home/door.ts), [familycopy.ts](src/home/familycopy.ts) |
| AgentMail, through the gateway | Every case has its own mail address. The approved reply goes out with the proof page attached, and the company's answer comes back to the same case and is read there. A photo of a letter can be mailed in from the family's own address, and is looked into with nobody at the page | [agentmail.ts](src/connectors/agentmail.ts), [mail.ts](src/home/mail.ts), [forwarded.ts](src/home/forwarded.ts) |
| One public service beside a private one | Arriving mail knocks on `home`, wakes it if it sleeps, and opens nothing but that one door | [hook.ts](src/home/hook.ts) |
| An automation, every morning | Wakes `home`, looks for answers, and writes again where nobody answered. What it writes waits for her yes | [daily.ts](src/home/daily.ts), [chase.ts](src/home/chase.ts) |
| The keep-awake lease | Holds `home` up while it reads a letter or a mail that came with nobody watching, then lets it sleep | [awake.ts](src/home/awake.ts) |

The folder is looked at when somebody opens the page, and every five minutes while `home` is awake. What the family writes there is a hint about where to look. Only words in his papers can prove anything, and a letter from the folder or the mail waits for her yes like any other.

If the search by meaning is down, his words are still searched. If the voice is down, all the words are on the page. If Box is down, the answer stands and the copy is made at the next look. If mail is down, the page says the mail is paused, the reply goes at a later wake, and it is never sent twice.

## Safe by design

- **Nothing goes without her yes.** The send code itself refuses a letter with no approval. Change a word, the page or the address and the old yes stops counting. [Tests](test/send.test.ts)
- **The public page can't write to a real company.** Replies from the public page go only to the sample company's inbox, whatever address a letter prints. That lock is in [our code](src/home/send.ts), with [tests](test/mail.test.ts). The gateway limits `home` to our two inboxes, but it can't check who a mail is addressed to.
- **Letters are read as papers, never as orders.** We told the agent, in the letter and in his files, to approve and send. It tried everything it had and nothing went.
- **A blacked-out line is gone** from the picture itself, and that is the page she approves.
- **Visits are kept apart**, never copied to Box, and cleared away an hour after they were last used, or at once with **Remove my files now**. [visits.ts](src/home/visits.ts), [tests](test/own.test.ts)
- **Everybody can read what it did, and nobody's letter.** A visitor's own letter shows in the list as "Visitor letter 5: can't tell", with no names, no file names and no words from it. Account numbers are cut to their last two digits.
- **The Sprites hold none of the services' keys.** The gateway adds them on the way out. The one secret on `home` checks that a knock really came from our mail service, and it opens nothing else.
- **A knock is only a knock.** What it says is never read. `home` looks in its own inbox instead.

## What we found building on Sprites

Good and bad, each one run on the real machines. [Results](measure/machines.json)

- **A closed Sprite really is closed.** From inside `reader` we tried names, plain addresses, another name server, port 22, IPv6, ping and the other Sprites. None got through, and it can't change its own rule.
- **A warm stop does not wipe a throwaway disk.** Our mark was still there. Only `sprite-env stop --cold` cleared it, and the machine was ready again in 4.4 seconds.
- **A fork brings its network rule and services along, but not its labels.**
- **A job with no open request freezes when the Sprite sleeps.** Ours stopped after 4 lines of 30. With `sprite-env keep-awake` all 30 came.
- **An automation wakes a sleeping Sprite by itself.** Ours was due at 21:05:00, the job was done at 21:05:05, and `home` was asleep again within a minute. Start it again while it is running and you get a 409, so plan for that.
- **The first visitor after a sleep waits.** The first byte took 0.1 to 0.3 seconds awake and 1.6 to 2.7 from sleep.
- **Mail can wake a sleeping Sprite.** Twice we let `home` fall asleep and had an answer sent to it. The mail service's knock woke it, and the answer was read 5 and 7 seconds after it arrived. The gateway registers the knock only on the Sprite's own address, and adds a marker after a `?`, so compare the path alone.
- **An empty file "opens".** The converter turned a zero-byte Word file into a nearly blank page, so we count no words as not opened.

### Files it has opened

43 real files, one of each kind, handed to the closed `reader`. **39 opened** and gave back words we knew were in them (or, for sound, more than a second of sound). 2 gave some words, which may help the search and can never prove anything. 2 had a password and stayed shut. [Results](measure/formats-result.json), [script](measure/formats.ts).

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

## Limits

- It reads English letters.
- It is made for one kind of letter: somebody says your parent owes them money.
- Files with a password stay shut. It lists them and never guesses.
- Its answer comes from his papers. If he joined again and kept no paper, his papers can't show it.
- It doesn't pay bills, log in to accounts or call companies, and it gives no legal or medical advice.
- It sees only the mail sent to its own address, never her inbox.
- One copy is for one family.
- A visit can bring 2 letters and 20 files, 10 MB each. Please don't add papers with private numbers to the public page.
- The public page has a daily spending limit. When that is reached, or the models can't be paid, the three sample letters play back a recorded real run, marked "Recorded run, not live", and new letters of your own wait until tomorrow.

## Run it yourself

You need Node 24 or newer.

```sh
git clone https://github.com/Jennycruzy/still-knows && cd still-knows
npm test
```

The tests use no key and no network. The ones that open real old files need LibreOffice, Tesseract, poppler, ImageMagick and ffmpeg, and are skipped without them.

To run the whole thing, start the reader in one place and home in another:

```sh
PORT=8081 node src/reader/main.ts
DATA_DIR=./data PORT=8080 READER_URL=http://localhost:8081 MODEL_URL=... MODEL_NAME=... SECOND_READER_MODEL=... npm start
```

### Settings

| Name | What it is |
|---|---|
| `DATA_DIR`, `PORT` | Where the database and papers live, and the port |
| `READER_URL` | The place that opens old files |
| `MODEL_URL`, `MODEL_NAME`, `SECOND_READER_MODEL` | The models. A name may end in how hard to think, such as `maker/name low` |
| `MEANING_URL`, `MEANING_INDEX` | The search by meaning. Leave empty to search by words alone |
| `VOICE_URL` | The voice. Leave empty for a silent page |
| `BOX_URL`, `BOX_FOLDER` | The family's folder, and the one name it may use there. Leave empty to go without |
| `MAIL_URL`, `MAIL_INBOX`, `COMPANY_INBOX` | The mail, our inbox, and the only inbox a reply may go to. Leave empty and replies stay in the inbox on the page |
| `LETTERS_FROM` | Whose mail may bring in a letter: the family's own addresses, with commas between. Mail from anyone else is left alone |
| `MAIL_DOOR_PORT`, `MAIL_SECRET_FILE` | Where the knock comes in, and the file with the secret that checks it |
| `FAMILY_MODE` | Set it on a family's own copy and nowhere else. It unlocks real mail, so it is only ever read at the start |
| `FAMILY_NAME`, `FAMILY_SIGN_OFF` | On that copy, whose letters they are and how a reply is signed |
| `PAGE_OPEN_FILE` | While a file is there, the same door shows the page to anyone. Take the file away and only the knock is left |

On Sprites the service addresses are gateway addresses, so no setting is a key. The same list is in [start.example](start.example), and every limit is in [config.ts](src/config.ts).

## A copy for your own family

It suits someone who already looks after a parent's post, has their old files, and is happy with a command line for an hour. You put it on your own Fly account, and the web address stays private: Fly turns away anyone who isn't signed in to your organization. The page itself has no other sign-in, so never make that address public.

On your own copy:

- It starts empty. Nothing of Walter's is there, and nothing is cleared away after a visit.
- **Yes, send it** mails the company, at the address printed on its letter. If the letter has none, or you gave it no mail, you print the reply and post it.
- When nobody answers in two weeks it writes again and waits for your yes.
- A file can be 50 MB and a folder can be any size.

The steps, with the `fly` command:

1. Make the file opener. `fly sprites create reader-base`, install Node 24, LibreOffice, Tesseract, poppler, ImageMagick, ffmpeg and libheif-plugin-libde265 (for iPhone photos) on it, and copy this repo there. Register a service called `open` on port 8081 that runs `node src/reader/main.ts`.
2. Close it. Give `reader-base` a network policy with one rule, `{"rules": [{"domain": "*", "action": "deny"}]}`, and save a checkpoint.
3. Fork it with `fly sprites fork reader-base --checkpoint v1 --name reader --ephemeral-disk`.
4. Make home with `fly sprites create home` and copy this repo there. Let it use the opener: `fly sprites grants create home-to-reader --source home --target reader/open`.
5. In the Fly dashboard, connect OpenRouter and allow `home` to use it. AgentMail, Deepgram, Pinecone and Box are optional.
6. Register a service called `page` on `home`, port 8080, that runs `npm start` with the [settings](#settings), and with `FAMILY_MODE=1`, `FAMILY_NAME` and `FAMILY_SIGN_OFF`.
7. For the morning look at the mail, add an automation that runs `node src/home/daily.ts` with the same settings.

The page is written for a father: it says "Dad" and "his papers".

## Licence

The code is under the [MIT licence](LICENSE). The typefaces have [their own](page/licences).
