# A copy for your own family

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
6. Register a service called `page` on `home`, port 8080, that runs `npm start` with the [settings](SETTINGS.md), and with `FAMILY_MODE=1`, `FAMILY_NAME` and `FAMILY_SIGN_OFF`.
7. For the morning look at the mail, add an automation that runs `node src/home/daily.ts` with the same settings.

The page is written for a father: it says "Dad" and "his papers".

<img src="../pictures/phone.png" width="300" alt="An answer on a phone: the stamp, his paper, and the bill">
