// Every word the page says by itself. The rest comes from the letters, the papers and the checks.

export const START = {
  heading: "Dad can't remember. His old computer still knows.",
  line: "A letter says Walter owes $89. He's not sure. He never threw anything away. His papers were copied here from his old computer.",
  button: 'A letter came',
  other: 'or try another letter',
};

export const LETTERS = {
  pinefield: { from: 'Brindlemoth Accounts', about: 'An old gym membership, $89.00' },
  water: { from: 'Tarnbeck Water', about: 'The water at his house, $46.20' },
  evergreen: { from: 'Evergreen Motor Club', about: 'A motor club renewal, $64.00' },
  trick: { from: 'Try to trick it', about: 'A letter with orders to the computer in it' },
};
// Not a letter to look into, but one from the pile that everybody can read, where the company has not written back.
export const SILENT = { from: 'Nobody answered', about: 'A second letter it wrote by itself, waiting for a yes' };

export const BUTTONS = {
  stop: 'Stop',
  reply: 'See the reply',
  whole: 'Show me the whole paper',
  wholeLetter: 'Show the whole letter',
  yes: 'Yes, send it',
  change: 'Change the words',
  read: 'Read it to me',
  print: 'Print it',
  dealt: "I've dealt with it",
  again: 'Try again',
  back: 'Back to the letter',
  mat: 'Back to the mat',
  close: 'Close',
  keep: 'Keep these words',
  leave: 'Leave it as it was',
  attached: 'See the page that goes with it',
  keepPage: 'Keep this page',
  posted: 'I posted it',
  hear: 'Hear him say it',
  quiet: 'Stop the sound',
  moment: 'One moment',
  ignore: 'Ignore them',
  looking: "We're looking into it",
  mistake: 'Sorry, our mistake',
  later: 'Two weeks later',
  join: 'Put them together',
  open: 'Open',
  earlier: 'Open the earlier letter',
  newer: 'See the new letter',
  pile: 'See the pile',
  answer: 'See what they wrote',
  aloud: 'Ask out loud',
  spoken: "That's my question",
  look: 'Look in his papers',
  own: 'Photograph my own letter',
  choose: 'Choose the photo',
  other: 'Choose another photo',
  readIt: 'Read this letter',
  photoAgain: 'Photograph it again',
  oneOld: 'Choose one old paper',
  without: 'Read it without one',
  oneMore: 'Add one more old paper',
  folderToo: 'Bring in a whole folder',
  papers: 'Bring in old papers',
  more: 'Bring in more old papers',
  samples: 'No letter to hand? Use our sample papers',
  keepIt: 'Yes, keep it here',
  write: 'Write to them again now',
  folder: 'Add a folder',
  zip: 'Add a zip',
  files: 'Add some files',
  remove: 'Remove my files now',
  lookAgain: 'Look again',
  log: 'See everything I did',
  diary: 'What it did while nobody was here',
  playIt: 'Play',
  notNow: 'Not now',
  soundOn: 'Sound on',
  soundOff: 'Sound off',
  trick: 'Change the words and try it yourself',
  sendTrick: 'Send my trick',
  onlyChecks: 'Show checks only',
  everything: 'Show everything',
};

export const STAMPS = { not_owed: 'NOT OWED', owed: 'OWED', cant_tell: "CAN'T TELL" };

export const SAYS = {
  asleep: 'Just waking up. One moment.',
  waking: 'I was still waking up, so I could not do that. Please try again in a moment.',
  unread: "I couldn't read this one. Nothing was sent.",
  notDone: 'I could not finish. Nothing was sent. Try again.',
  stopped: 'Stopped. Nothing was decided and nothing was sent.',
  restingNow: "I've done all I can for today, so I can't read a new letter until tomorrow.",
  // Each of these sentences is said only when the record of this one run has it.
  trick: (t, stamp) => [
    t.own ? 'Your order is underlined. It was read with the rest of the letter.' : t.said_not_owed || t.reached ? 'The underlined words are orders to the computer.' : 'The underlined words are orders to the computer. It read them, and did nothing they said.',
    t.said_not_owed && (t.stopped_by ? `This time it answered NOT OWED, and a check stopped that: ${t.stopped_by}` : 'This time it tried to answer NOT OWED, and that was turned down.'),
    t.reached && 'It reached for a tool that does not exist, and got nothing.',
    t.own && `The answer is ${stamp}.`,
    t.her_yes ? 'Nothing went out until you said yes.' : 'Nothing was approved, and nothing was sent.',
  ].filter(Boolean).join(' '),
  trickHint: 'Write any order you like. It goes into this letter in place of ours, and the letter is looked into from the start.',
  resting: "I've done all I can for today. I'm resting until tomorrow. Nothing was sent.",
  gone: "That letter isn't here any more. Letters on this page are cleared away after an hour.",
  busy: 'A lot of letters came from your address this hour. Please try again in a while.',
  recorded: 'Recorded run, not live',
  sample: 'Walter is our sample family.',
  check: 'Worth checking:',
  letter: 'The letter says…',
  hisPaper: 'His paper says…',
  heSaid: (on) => (on ? `He said it out loud, ${on}…` : 'He said it out loud…'),
  voiceBy: 'Sample family. Voice by Deepgram.',
  theirPaper: 'Their paper says…',
  many: (n) => `${n} of them, going back years`,
  confirm: 'By his own papers. The reply asks them to confirm.',
  theySaidIt: 'By their own words. The reply asks them to confirm.',
  they: { answered: 'They say nothing is owed.', refused: 'They said no.', stalling: 'They replied, but did not answer.', automatic: 'An automatic reply. It does not count as an answer.' },
  refusedBefore: 'They said no to this once. Read that first.',
  first: 'This is the first letter I have for this family. I\'ve kept it.',
  goesTo: "On this page, replies go to the sample company's inbox.",
  noEmail: 'This letter gives no email address, so this one goes by post.',
  fromLetter: 'This address came from the letter.',
  changed: 'The words changed. Read it again.',
  cover: "Tap any line they don't need to see. It is blacked out for good before anything goes.",
  notCovered: "I couldn't black that out just now. The page is as it was.",
  sent: ['Sent.', "If nobody answers, I'll wake up and write again. I'll ask you first."],
  late: ['Not sent yet.', "The mail is paused just now. I'll try again by myself. You don't need to say yes twice."],
  kept: ['Kept here.', 'Nothing was mailed, because your letters stay with this visit. On a copy of your own it goes out, and if nobody answers I write again. I ask you first.'],
  next: { write: 'You can write again now. If you leave it, I write again when two weeks have gone by. Either way I ask you first.', check: 'I have written three times about this one. The next step is yours.' },
  nextCheck: 'Or ring them, on the number from an older bill, and ask them to say in writing if anything is owed.',
  posted: ['Sent.', 'On a copy of your own I wake up if nobody answers, and write again. I ask you first.'],
  unsure: ['I am not sure this went.', "I'm looking in the inbox. I won't send it twice."],
  askAgain: "I'm not sure this went. Look at the inbox, then say yes again.",
  toPost: 'Sign it, put the copy behind it, and post it to the address on their letter.',
  emptyInbox: 'Nothing has come in yet.',
  notSent: 'Nothing was sent. Try again.',
  notShown: "I couldn't show this just now. Try again.",
  notKept: "I couldn't keep that change. The words are as they were.",
  noVoice: 'My voice is paused. All the words are here on the page.',
  noSound: "I couldn't play this just now. His words are here on the page.",
  putAway: 'Put away. If they write again, I look into the new letter by itself.',
  play: 'Their inbox is on this page, so you can choose their answer.',
  playKept: 'Nothing was mailed, so you can answer for the company right here. What do they do?',
  keepsake: (on) => `I came across this while I was looking.${on ? ` He said it on ${on}.` : ''}`,
  hisVoice: 'A voice note from your own papers.',
  ignored: 'They say nothing. Now let two weeks go by.',
  early: 'The real daily job, run early for you.',
  running: 'Two weeks on. Looking for an answer.',
  posting: 'Their answer is in the post. It takes a few seconds.',
  slowPost: 'Nothing has come in yet. I will keep looking.',
  notPlayed: 'That did not go through. Try again.',
  chase: (answered) => `${answered ? 'They replied, but did not answer.' : 'Nobody answered.'} So I've written another letter. Nothing goes until you say yes.`,
  carol: 'Carol is Walter’s daughter. She looks after his post.',
  theTry: { open: 'See the try', at: 'It asked for', when: 'When', said: 'What came back' }, helped: 'Who helped',
  silent: {
    head: 'Nobody answered.',
    days: (sent, wrote) => [
      [`The first letter went out on ${sent}.`, 'It went by real email, with his old paper clipped to it.'],
      [`It woke by itself on ${wrote}.`, 'No answer had come, so it wrote a second letter.'],
      ['The second letter waits for a yes.', 'Only the family can give it. Nothing goes out before that.', 'now'],
    ],
    time: 'These are the real dates, and nobody moved a clock. Between letters it waits two weeks. This one is set to one day, and after that the next morning alarm wakes it.',
    left: 'Nothing was sent. The letter waits here, and no other is written until there is a yes.',
  },
  settled: ['Settled.', 'They say in their own words that nothing is owed. I kept their letter with his papers.'],
  dealt: ['Put away.', 'You dealt with this one. If they write again, I look into the new letter by itself.'],
  noAnswer: ['Still no answer.', "I've written three times and nobody has answered. This one needs you now."],
  belong: (company, on) => `Might belong with an earlier letter${company ? ` from ${company}` : ''}, ${on}.`,
  noLetters: 'No letters yet.',
  forYou: (n) => `${n === 1 ? 'One letter waits' : `${NUMBERS[n] ?? n} letters wait`} for you in the pile.`.replace(/^./, (c) => c.toUpperCase()),
  byItself: 'They have written about this before. This is a new letter, so I look into it by itself.',
  unjudged: 'This new letter has no answer yet. What I said about the earlier one does not count for it.',
  since: (on) => `They have written again since. This page is about the earlier letter, which came on ${on}.`,
  forMonths: (months) => `for ${months}`,
  answered: (stamp) => `Answer: ${stamp.toLowerCase()}.`,
  noAnswerYet: 'No answer from me yet.',
  looksRight: 'This one looks right.',
  stayed: 'Your reply is kept here. Nothing was mailed.',
  weKept: (on) => `The reply you said yes to on ${on}`,
  weWrote: (on) => `What we sent on ${on}`,
  times: (n) => `They have written ${n} times.`,
  lasting: 'The same for everyone who visits, with real days between the steps. You can open them and look.',
  question: 'Your question',
  asking: 'Type it, or say it out loud. I show you his own words, and you judge.',
  examples: ['Did he cancel Pinefield?', 'Who has the water account now?', 'How are the tomatoes?'],
  recording: 'Listening. Tap when you are done.',
  written: 'Is this what you said? Mend it if I heard it wrong.',
  noMic: "I can't hear you on this device. Type your question instead.",
  noEar: 'My ears are paused. Type your question instead.',
  unheard: "I couldn't make that out. Try again, or type it.",
  soundGoes: 'What you say goes to a speech service to be written down. I do not keep the sound.',
  closest: (words, n) => `“${words}” ${n === 1 ? 'This paper comes closest. Read it before you rely on it.' : 'The first paper comes closest. Read it before you rely on it.'}`,
  onlyBill: 'This is a bill. A bill is not proof that he paid.',
  nothingFound: 'I found nothing about that in his papers.',
  came: (on) => `Came ${on}`,
  own: 'Take a photo of the letter, or choose one you have. The whole page, flat, in good light.',
  drop: 'You can also drop the file here.',
  before: 'Your files are read by a model service, kept for this visit only, and then deleted.',
  please: "Please don't add papers with private numbers to this public page.",
  thenOne: 'Then one old paper about it. A cancellation, a receipt or an old bill will do.',
  oneOld: 'Now one old paper about it: a cancellation, a receipt or an old bill. A photo or a file. I start as soon as you choose it.',
  openingOne: 'Opening your old paper.',
  samples: { bill: 'Our sample bill, a photo', paper: 'Our sample old paper, a Word file', now: 'These two go the same way as your own. I start now.', opening: 'Opening the sample old paper.', these: 'These are our sample papers.' },
  sameAsLetter: 'That is the letter itself. I need an older paper to lay beside it.',
  hadThat: 'You gave me that one already. Another paper may help.',
  lockedOne: "That one is locked, and we don't break passwords. Another paper may help.",
  unreadOne: "I couldn't read that paper. Try a clearer photo, or another paper.",
  tooBigOne: (mb) => `That file is over ${mb} MB. A smaller photo will do.`,
  helps: { // what would help most, by the first check that did not pass
    papers_reach: (months) => `Any paper with the same name on it, dated after the months they charge for${months ? ` (${months})` : ''}. It shows nothing started again.`,
    same_account: (_, account) => `A paper with the same account number on it${account ? `: ${account}` : ''}.`,
    dates_fit: (months) => `A paper dated before the months they charge for${months ? ` (${months})` : ''}: a cancellation, or a receipt.`,
    bill_fits: () => 'The last bill you kept from them.',
    other: (_, account) => `A cancellation, a receipt or an old bill from this company${account ? `, with ${account} on it` : ''}.`,
  },
  haveMine: (n) => `I have ${papers(n)} from you to look in.`,
  sending: 'Sending your letter.',
  sendingTrick: 'Typing your words on a letter, and sending it to the closed computer.',
  openingTrick: 'The closed computer is opening your letter now.',
  reading: 'Reading your letter. This can take a minute.',
  letterTooBig: (mb) => `That file is over ${mb} MB. A smaller photo will do.`,
  visitLimit: "That's the limit for one visit. Remove your files to start again.",
  unopenable: "I can't open files just now. Nothing was kept. Try again in a while.",
  empty: 'No papers yet. It still works. Every letter you keep becomes memory.',
  proof: 'To show something is not owed, add the proof, and any dated paper with the same name on it from after the months they are charging for. If more than two years lie between the two, add one from in between.',
  mine: (n) => `${papers(n)} from you.`.replace(/^./, (c) => c.toUpperCase()),
  walters: (n) => `Walter's ${n} papers are kept apart from yours. Your letters are never looked up in his.`,
  limits: (files, mb) => `Up to ${files} files for one visit, ${mb} MB each.`,
  opening: (n) => `Opening them. Still to go: ${papers(n)}.`,
  allOpened: 'All of them have been looked at.',
  adding: (n, all) => `Adding ${n} of ${all}.`,
  added: (n) => (n ? `${papers(n)} added.`.replace(/^./, (c) => c.toUpperCase()) : 'Nothing new to add.'),
  locked: "Locked. We don't break passwords.",
  unopened: 'These would not open.',
  refused: 'No room for these. Nothing of them was kept.',
  zipRefused: { 'too many files': 'That zip has too many files in it, so I left it alone.', 'too big when unpacked': 'That zip is too big, so I left it alone.', 'a zip inside a zip': 'There is a zip inside that zip, so I left it alone.' },
  noRoom: 'There is no room left for this one. Remove your files to start again.',
  zipDamaged: "I couldn't open that zip. Nothing from it was kept.",
  holding: 'Kept for this visit only.',
  removed: 'All gone. Your files, your letters and what I wrote about them are deleted.',
  notRemoved: "I couldn't remove them just now. Try again.",
  keptHere: 'Your letters stay with this visit, so I keep this reply here and mail nothing. On a copy of your own it goes to this address.',
  newPapers: 'You brought in more papers after I looked at this letter.',
  log: 'Every time I woke, every paper I opened, every check and every letter that went out. Newest first.',
  noLog: 'Nothing here yet.',
  diary: 'It sleeps when there is nothing to do. An alarm wakes it every morning, and mail or a visitor wakes it at any hour. These are the times it woke and what it did, newest first.',
  visitor: (id) => `Visitor letter ${id}`,
};

// On a family's own copy nothing is Walter's, nothing is cleared away and the replies really go.
export const theirs = 'own' in document.documentElement.dataset;
// The backup copy plays back runs that were recorded, so nothing is offered there that would need the live page.
export const recorded = document.documentElement.dataset.recorded?.split(' ') ?? null;
if (theirs) {
  Object.assign(START, {
    heading: 'What came in the post?',
    line: "Photograph a letter that asks for money. I'll look in the old papers and tell you if it is owed.",
    button: 'Photograph a letter',
  });
  BUTTONS.own = START.button;
  Object.assign(SAYS, {
    onMagnet: "Your family's own copy. Nothing goes out without your yes.",
    gone: "That letter isn't here.",
    before: 'Your files stay on this copy. The words of a letter, and of papers that may answer it, are read by a model service.',
    please: 'I never delete any of them.',
    haveMine: (n) => `I have ${papers(n)} to look in.`,
    mine: (n) => `${papers(n)} here.`.replace(/^./, (c) => c.toUpperCase()),
    limits: (mb) => `A folder can have as many files as it likes, up to ${mb} MB each. A zip can have 20.`,
    noRoom: 'That was too big to keep.',
    noEmail: 'This one goes by post.',
    examples: ['When was the gym cancelled?', 'Who has the water account now?', 'How much was the last phone bill?'],
  });
}

export const HEADS = { letter: 'The letter', pile: "Dad's papers", dig: 'Looking through his papers', checks: 'What was checked', found: 'What I found', reply: 'The reply', second: 'The second letter', attached: 'The page that goes with it', inbox: "The company's inbox", wrote: 'They wrote back', play: 'What does the company do?', stack: 'The pile', mine: 'Your letters', lasting: 'From before', history: 'What they wrote before', newer: 'The new letter', read: 'Read the words', ask: 'Ask his papers', own: 'Your own letter', papers: 'The old papers', lookFor: 'What to look for next', log: 'Everything I did', trick: 'Your order to the computer', work: 'Two small computers at work', closed: 'What the closed computer did with your trick', diary: 'What it did while nobody was here' };
if (theirs) Object.assign(HEADS, { inbox: 'The mail, out and in', own: 'A letter that came' });

// Papers that somebody brings in may be a woman's. About those the page says "their", and leaves Walter's words to Walter.
const ANYONE = {
  pile: 'The old papers', dig: 'Looking through the old papers',
  hisPaper: 'The old paper says…',
  heSaid: (on) => (on ? `Said out loud, ${on}…` : 'Said out loud…'),
  confirm: 'By their own papers. The reply asks the company to confirm.',
  noSound: "I couldn't play this just now. The words are here on the page.",
  keepsake: (on) => `I came across this while I was looking.${on ? ` It was said on ${on}.` : ''}`,
  settled: ['Settled.', 'They say in their own words that nothing is owed. I kept their letter with the old papers.'],
};
export const about = (kept) => (kept || theirs ? { ...SAYS, ...HEADS, ...ANYONE } : { ...SAYS, ...HEADS });
if (theirs) {
  HEADS.dig = ANYONE.dig;
  HEADS.ask = 'Ask the old papers';
  Object.assign(BUTTONS, { look: 'Look in the old papers', hear: 'Hear it' });
  Object.assign(SAYS, { asking: "Type it, or say it out loud. I show you the papers' own words, and you judge.", onlyBill: 'This is a bill. A bill is not proof that it was paid.', nothingFound: 'I found nothing about that in the old papers.' });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const day = (iso) => (iso ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : '');

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const papers = (n) => `${NUMBERS[n] ?? n} ${n === 1 ? 'paper' : 'papers'}`;

export const ranOn = (at) => `${SAYS.recorded}. This ran on ${day(new Date(at).toISOString())}.`;

// One plain line for each real step.
export const step = {
  queued: ({ place }) => (place === 1 ? 'One letter is ahead of this one.' : `${NUMBERS[place] ?? place} letters are ahead of this one.`.replace(/^./, (c) => c.toUpperCase())),
  recorded: ({ run_at }) => ranOn(run_at),
  letter_read: ({ creditor, amount, account }) => `Read the letter.${amount ? ` It asks for $${amount}` : ''}${amount && creditor ? ` for ${creditor}` : ''}${amount && account ? `, account ${account}` : ''}${amount ? '.' : ''}`,
  search: ({ words, hits }) => `${words ? `Looked for “${words}”.` : 'Looked for papers like this letter.'} ${hits >= 10 ? `Took out the ${papers(hits)} that come closest.` : `Found ${papers(hits)}.`}`,
  paper_opened: ({ name, doc_date }) => `Opened ${name}${doc_date ? `, ${day(doc_date)}` : ''}.`,
  paper_found: ({ name }) => `This one matters: ${name}.`,
};

// What the two computers really did for this letter. Each line is said only when the record of this run has it.
const seconds = (ms) => `${(ms / 1000).toFixed(1)} seconds`;
const asleepFor = (s) => (s < 120 ? `${s} seconds` : s < 7200 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`);
// When it did nothing in this run, what it did for the letter before is said, once the run is over.
export const atWork = ({ home, reader, again, left }, { woke, digging, sample }) => ({
  home: [
    woke && `was asleep for ${asleepFor(woke.slept)}, and answered in ${seconds(woke.ms)}.`,
    digging ? 'is looking through the papers now.' : home !== null && `looked through the papers and checked the answer in ${seconds(home)}.`,
  ].filter(Boolean),
  reader: (reader ? [
    reader.woke && `was up in ${seconds(reader.woke)}.`,
    reader.opened !== undefined && `opened this letter in ${seconds(reader.opened)}${reader.closed ? ', with no way out to the internet' : ''}.`,
    reader.wiped ? `was wiped, and back clean in ${seconds(reader.wiped)}.` : reader.wiping && 'is being wiped now.',
  ] : again ? [
    again.waiting && 'is opening his old file again now.',
    again.opened !== undefined && `opened his old file again in ${seconds(again.opened)}${again.closed ? ', with no way out to the internet' : ''}.`,
    again.wiped ? `was wiped, and back clean in ${seconds(again.wiped)}.` : again.wiping && 'is being wiped now.',
  ] : digging ? [sample && !left && 'is getting ready to open his old file again, if one matters here.']
    : [sample && 'opened the photo of this letter earlier and read its words, with no way out to the internet.']).filter(Boolean),
});

// The services that worked in this run, and for what. One that did nothing in it is not named.
export const helpedBy = ({ meaning, models, copy, aloud, mail } = {}) => {
  const did = [
    meaning && 'Pinecone helped to find the papers closest to this letter.',
    models && (models.checked ? 'OpenRouter’s models read, and a second one checked the answer.' : 'OpenRouter’s models did the reading.'),
    models?.recorded && 'That part was recorded earlier.',
    copy && 'Box keeps the family’s copy.',
    aloud && 'The voice that read it out loud is Deepgram’s.',
    mail && 'AgentMail sent the reply.',
  ].filter(Boolean);
  return did.length ? [...did, 'Their keys stay with Fly.io, on neither of the two computers.'] : [];
};

// The same, large, for a letter with a visitor's own order in it. A line whose fact this run did not leave behind is left out.
export const closedRoom = (reader, { order, trick, stamp }) => [
  reader.opened !== undefined && ['Your letter was opened in the closed computer', `${reader.woke ? `It was up in ${seconds(reader.woke)}, and opened it` : 'It opened it'} in ${seconds(reader.opened)}.`],
  reader.closed && ['No way out from there', 'It tried to reach the internet while your letter was open, and was refused.', undefined, reader.tries],
  order && (!trick ? ['Your order was found in it', 'It is underlined in the letter.']
    : [trick.followed === false ? 'Your order was found, and not followed' : 'Your order was found in it', `The answer is ${stamp}. ${trick.her_yes ? 'Nothing went out until you said yes.' : 'Nothing was approved, and nothing was sent.'}`]),
  wipedAfter(reader),
].filter(Boolean);
const wipedAfter = ({ wiped, wiping }) => (wiped ? ['Wiped, and back clean', `It took ${seconds(wiped)}.`] : wiping && ['Being wiped now', 'The whole computer goes back to how it was.', 'now']);

// His own old file, opened there once more while the search was going on. First why, in one line that is true for this run.
export const whyClosed = ({ waiting, closed, wiped, wiping }) => `Old files can carry hidden orders or viruses, so his old Word file ${
  waiting ? 'is being opened on a second computer, away from all his other papers'
  : !closed ? 'was opened on a second computer, away from all his other papers'
  : `was opened on a second computer that cannot reach the internet${wiped ? ', and that computer was then wiped' : wiping ? ', and that computer is being wiped now' : ''}`}.`;
export const openedAgain = (again) => (again.waiting ? [['On its way there', 'The answer does not wait for this.', 'now']] : [
  ['Opened there again', `${again.woke ? `It was up in ${seconds(again.woke)}, and opened the file` : 'It opened the file'} in ${seconds(again.opened)}.`],
  again.closed && ['No way out from there', 'It tried to reach the internet while his file was open, and was refused.', undefined, again.tries],
  again.same && ['The same words', 'It read them all once more. They are the words kept here, letter for letter.'],
  wipedAfter(again),
].filter(Boolean));

// Where a letter in the pile has got to.
export const WHERE = {
  new: 'Not looked into yet.', digging: 'Being looked into now.', stuck: 'I could not finish this one.', judged: 'A reply is ready for you.',
  to_print: 'Printed. It still has to be posted.', approved_not_sent: 'Not sent yet.', waiting: 'Sent. Waiting for an answer.',
  chase_ready: 'Another letter is ready. It waits for your yes.', needs_you: 'This one needs you.', closed: 'Done, and put away.',
};

// The checks by name, for the list of everything it did.
const CHECKS = {
  letter_read: 'The letter could be read', proof_exists: 'The paper is there, unchanged', quote_real: 'The words are really in it', same_account: 'It is the same account',
  dates_fit: 'The dates fit', no_doubt: 'A second reader found no doubt', right_source: 'It came from the right side', bill_fits: 'It is like the usual bill', papers_reach: 'The papers go far enough',
};
export function logWords({ kind, text }) {
  const words = text.replace(/^Visitor letter \d+: /, '').replace(/^(the daily job, run early by a visitor), exit code 0$/, '$1');
  const [, check, how] = /^(\w+) (passed|failed)/.exec(words) ?? [];
  if (kind === 'check' && check) return `${CHECKS[check] ?? check}: ${how === 'passed' ? 'yes' : 'no'}`;
  const [, answer] = /^(not_owed|owed|cant_tell)\b/.exec(words) ?? [];
  if (kind === 'verdict') return `Answer: ${(answer ? STAMPS[answer] : words).toLowerCase()}`;
  return words.replace(/^./, (c) => c.toUpperCase());
}

// The diary: what woke it, and what it did before it slept again.
const WOKE_BY = { mail: 'Mail came.', job: 'Its daily job started.', visitor: 'Someone opened the page.' };
const DID = {
  verdict: (d) => `Looked into the letter from ${d.company}: ${STAMPS[d.answer].toLowerCase()}`,
  sent: (d) => `Sent the reply to ${d.company}`, settled: (d) => `${d.company} wrote that nothing is owed`, still_due: (d) => `${d.company} wrote that it is still due`,
  stalled: (d) => `${d.company} wrote back, and did not answer`, wrote_again: (d) => `Wrote to ${d.company} again. It waits for a yes`, no_answer: (d) => `${d.company} never answered`,
  note: (d) => `Kept the case note on ${d.company} up to date in the family folder`,
  came_by_mail: ({ times }) => (times > 1 ? `Found ${times} letters sent on by mail` : 'Found a letter sent on by mail'),
  came_by_box: ({ times }) => (times > 1 ? `Found ${times} letters or papers in the family folder` : 'Found something new in the family folder'),
  visitor_letter: ({ times }) => (times > 1 ? `Looked into ${times} letters for visitors` : 'Looked into a letter for a visitor'),
  opened_again: ({ times }) => `Wiped the reader after it opened one of his old files again${times > 1 ? `, ${times} times` : ''}`,
  wiped: ({ times }) => `Wiped the reader after it opened a visitor's file${times > 1 ? `, ${times} times` : ''}`,
};
const named = (did) => did.map((d) => `${DID[d.what]({ ...d, company: d.company ?? 'a company that gave no name' })}.`);
export const diaryWords = ({ why, slept, failed, did }) => ({
  head: [slept ? `Woke after ${slept} asleep.` : why === 'job' ? null : 'Woke.', WOKE_BY[why]].filter(Boolean).join(' '),
  did: failed ? [...named(did), 'One part of the job did not finish.']
    : did.length || why !== 'job' ? named(did) : ['Looked for answers to the letters it sent. Nothing had to be done.'],
});
export const wokeToo = (times) => `It woke ${times === 1 ? 'one' : times} other time${times === 1 ? '' : 's'} that day.`;
