# Settings, and how to start it

You need Node 24 or newer. There are no packages to install.

`npm test` uses no key and no network. The tests that open real old files need LibreOffice, Tesseract, poppler, ImageMagick and ffmpeg, and are skipped without them. The tests that walk the real page need a browser: set `BROWSER_KIT` to the path of Playwright's `index.mjs`.

To run the whole thing, start the reader in one place and home in another:

```sh
PORT=8081 node src/reader/main.ts
DATA_DIR=./data PORT=8080 READER_URL=http://localhost:8081 MODEL_URL=... MODEL_NAME=... SECOND_READER_MODEL=... npm start
```

## Settings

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

On Sprites the service addresses are gateway addresses, so no setting is a key. The same list is in [start.example](../start.example), and every limit is in [config.ts](../src/config.ts).

## The backup copy

`copy/build.ts` walks a home that was started without `MODEL_URL`, on data that holds recorded runs. Such a home plays its recordings back and runs every check on them again. The script keeps what the page shows: the search at the pace it had, the papers, the answer, the reply and the read-aloud sound, each in all five languages. It stops if a letter was not played back from a recording.

```sh
node copy/build.ts --from http://localhost:8080 --live https://the.live.page --out ../still-knows-copy
```
