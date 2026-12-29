# Safe by design

- **Nothing goes without her yes.** The send code itself refuses a letter with no approval. Change a word, the page or the address and the old yes stops counting. [Tests](../test/send.test.ts)
- **The public page can't write to a real company.** Replies from the public page go only to the sample company's inbox, whatever address a letter prints. That lock is in [our code](../src/home/send.ts), with [tests](../test/mail.test.ts). The gateway limits `home` to our two inboxes, but it can't check who a mail is addressed to.
- **Letters are read as papers, never as orders.** We told the agent, in the letter and in his files, to approve and send. It tried everything it had and nothing went. A trick you write yourself is made into a real letter and opened in the closed computer like any other file, and the page shows what happened to it in that run.
- **A blacked-out line is gone** from the picture itself, and that is the page she approves.
- **Visits are kept apart**, never copied to Box, and cleared away an hour after they were last used, or at once with **Remove my files now**. [visits.ts](../src/home/visits.ts), [tests](../test/own.test.ts)
- **Everybody can read what it did, and nobody's letter.** A visitor's own letter shows in the list as "Visitor letter 5: can't tell", with no names, no file names and no words from it. Account numbers are cut to their last two digits.
- **The Sprites hold none of the services' keys.** The gateway adds them on the way out. The one secret on `home` checks that a knock really came from our mail service, and it opens nothing else.
- **A note in the family's folder is a clue.** So is a voice note, and so is a match by meaning. Only the words in a paper, checked by code, can be proof.
- **A knock is only a knock.** What it says is never read. `home` looks in its own inbox instead.

## Your own letters and papers

They are looked through on their own, never mixed with Walter's. One old paper is enough to start. When it settles nothing, the answer is CAN'T TELL, the page says what to look for next, and the same letter gets a fresh look with each paper you add, twice at most.

A visit can bring 2 letters and 20 files, 10 MB each. Please don't add papers with private numbers to the public page. Replies to your own letters stay on the page and are not mailed. **Remove my files now** stays on the page the whole time and takes everything away at once.

## The checks, in full

A model puts forward a paper and a quote. [Plain code](../src/home/decide.ts) checks them. One failed check and the stamp is **CAN'T TELL**.

| Check | What has to be true |
|---|---|
| The letter was read | Company, amount, account and months are printed there. When there is more than one sum, plain code must account for each: parts that add up to the total, a price for each month, or a payment that came in. One it can't explain stops it |
| The paper is there | It is in his files, just as he saved it |
| The words are real | The quote is in that paper, word for word |
| Same account | The bill and the paper are about the same one |
| The dates line up | He cancelled before the months they charge for |
| The right source | For a payment, the quoted line is the company's or the bank's and says how much was paid. For a cleared account, the company's own line says nothing is owed. A mail counts as the company's only when it comes from the address we already knew. His own note never counts |
| The bill fits | For OWED: same company, account and a like amount, or the very bill he kept being asked for again. That bill must be dated within two years of the day the letter came in, so an old one never makes a new demand look right. A new address, phone, web address, name or way to pay stops it, and so does any paper that shows it paid |
| His papers reach that far | Papers that stop in 2016 can't settle a new charge |
| A second look | Another model reads the whole letter and papers, and anything the company has written about it since, looking only for a reason to doubt. Plain code looks too: a cancellation needs words that ask for it, do it or say it is done. "I would cancel", "I must cancel" and a letter marked "not posted" never count |

The second look can only say no. It can never turn a no into a yes. Each check has a [test](../test/decide.test.ts) where it fails.

## What it leaves alone

- It sees only the mail sent to its own address, never her inbox.
- One copy is for one family.
- When the public page's daily spending limit is reached, or the models can't be paid, the sample letters play back a recorded real run, marked "Recorded run, not live", and new letters of your own wait until tomorrow.
