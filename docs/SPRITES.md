# How it is built on Sprites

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

A letter is read, then his nearest papers are laid out with it before the helper takes its first step. The helper has five tools: search, open a paper, list past letters, propose, draft. None of them can approve or send. TypeScript runs directly on Node 24, and the database is SQLite.

## Every part of the platform we use

| Part | What it does here | File |
|---|---|---|
| A lasting Sprite, `home` | Keeps his papers, the search and the page. Sleeps when nobody is there and wakes for a visitor | [main.ts](../src/home/main.ts) |
| A forked Sprite, `reader`, on a throwaway disk | Opens old files, where a bad one can do no harm | [reader/main.ts](../src/reader/main.ts) |
| A cold stop after each visitor's file | Wipes `reader` clean before the next file goes in. The same is done after his own old Word file, which `reader` opens again while the letter is being looked into. The answer never waits for that, and a visitor's file goes first. Only a letter and the one old paper that same visitor brought with it share a stay, and `reader` itself turns everybody else away until the wipe. It is ready again in 4.4 seconds | [reader_client.ts](../src/home/reader_client.ts), [own.test.ts](../test/own.test.ts), [beside.test.ts](../test/beside.test.ts), [hostile.test.ts](../test/hostile.test.ts) |
| A checkpoint of `reader-base` | The clean copy `reader` is made from | [convert.ts](../src/reader/convert.ts) lists the openers it needs |
| Closed network rule | Nothing inside `reader` can reach the outside. While it opens a visitor's file it tries the door itself, and the page says "no way out" only when that try was refused. `home` may fetch from one address, where AgentMail keeps the files sent with a letter, and nowhere else | [reader/main.ts](../src/reader/main.ts), [reader.test.ts](../test/reader.test.ts) |
| A grant to one service | `home` may call the file opener on `reader`, and nothing else there | [reader_client.ts](../src/home/reader_client.ts) |
| OpenRouter, through the gateway | One small model searches and drafts, another takes the second look | [model.ts](../src/connectors/model.ts) |
| Pinecone, through the gateway | Finds a paper when the letter uses other words, picks extra papers for the second look, and puts the papers that speak of her own question in a better order. When a letter comes under a new name and a new number, it finds the earlier letter it may belong with, and she is asked. The new letter still gets an answer of its own | [meaning.ts](../src/home/meaning.ts), [question.ts](../src/home/question.ts) |
| Deepgram, through the gateway | Writes down his voice notes so each sentence can be searched, writes down a question she asks out loud, and reads answers to her | [voice.ts](../src/home/voice.ts), [sound.ts](../src/home/sound.ts) |
| Box, through the gateway | A letter dropped in the family's folder gets the same dig and the same checks as one on the page. Each case gets its own folder with the letter, the proof and a note. A line the family writes in the note brings a fresh look | [door.ts](../src/home/door.ts), [familycopy.ts](../src/home/familycopy.ts) |
| AgentMail, through the gateway | Every letter is a case with its own mail address, its own answer and its own yes. The approved reply goes out with the proof page attached, and the company's answer comes back to the same case and is read there. A photo of a letter can be mailed in from the family's own address, and is looked into with nobody at the page | [agentmail.ts](../src/connectors/agentmail.ts), [mail.ts](../src/home/mail.ts), [forwarded.ts](../src/home/forwarded.ts) |
| One public service beside a private one | Arriving mail knocks on `home`, wakes it if it sleeps, and opens nothing but that one door | [hook.ts](../src/home/hook.ts) |
| An automation, every morning | Wakes `home`, looks for answers, and writes again where nobody answered. What it writes waits for her yes | [daily.ts](../src/home/daily.ts), [chase.ts](../src/home/chase.ts) |
| The keep-awake lease | Holds `home` up while it reads a letter or a mail that came with nobody watching, then lets it sleep | [awake.ts](../src/home/awake.ts) |

The folder is looked at when somebody opens the page, and every five minutes while `home` is awake. What the family writes there is a hint about where to look. Only words in his papers can prove anything, and a letter from the folder or the mail waits for her yes like any other.

If the search by meaning is down, his words are still searched. If the voice is down, all the words are on the page. If Box is down, the answer stands and the copy is made at the next look. If mail is down, the page says the mail is paused, the reply goes at a later wake, and it is never sent twice.

## What we found building on Sprites

Good and bad, each one run on the real machines. [Results](../measure/machines.json)

- **A closed Sprite really is closed.** From inside `reader` we tried names, plain addresses, another name server, port 22, IPv6, ping and the other Sprites. None got through, and it can't change its own rule.
- **A warm stop does not wipe a throwaway disk.** Our mark was still there. Only `sprite-env stop --cold` cleared it, and the machine was ready again in 4.4 seconds.
- **A fork brings its network rule and services along, but not its labels.**
- **A job with no open request freezes when the Sprite sleeps.** Ours stopped after 4 lines of 30. With `sprite-env keep-awake` all 30 came.
- **An automation wakes a sleeping Sprite by itself.** Ours was due at 21:05:00, the job was done at 21:05:05, and `home` was asleep again within a minute. Start it again while it is running and you get a 409, so plan for that.
- **The first visitor after a sleep waits.** The first byte took 0.1 to 0.3 seconds awake and 1.6 to 2.7 from sleep.
- **Mail can wake a sleeping Sprite.** Twice we let `home` fall asleep and had an answer sent to it. The mail service's knock woke it, and the answer was read 5 and 7 seconds after it arrived. The gateway registers the knock only on the Sprite's own address, and adds a marker after a `?`, so compare the path alone.
- **An empty file "opens".** The converter turned a zero-byte Word file into a nearly blank page, so we count no words as not opened.
