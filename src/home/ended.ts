import { holdsName, squash, unbroken } from './facts.ts';

// Do the words of a paper really end something? They have to ask for it, do it, or say that it is done.
// What he might do, means to do or wrote down to do one day has none of these words, so it never counts.

// "No. PF-20417" and "Mr. Pruett" do not end a sentence.
const SHORT = /(?:\b(?:No|Nos|Mr|Mrs|Ms|Dr|St|Rd|Ave|Co|Inc|Ltd|Acct|Ref|Mem|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|[A-Z]))\.$/i;

function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let open = false;
  for (const line of text.split('\n')) {
    open = false;
    for (const piece of line.split(/(?<=[.!?]["')\]]?)\s+/)) {
      if (!piece.trim()) continue;
      if (open) out[out.length - 1] += ` ${piece}`;
      else out.push(piece);
      open = SHORT.test(piece);
    }
  }
  return out.map((s) => s.replace(/\s+/g, ' ').trim());
}

const DO = '(?:cancel|end|stop|close|terminate|discontinue|disconnect|finish|cut off|shut (?:off|down)|wind up|call off|(?:take|strike|cross|drop|remove) (?:me|us|my|our)\\b|bring [^.;!?]{1,60}? to an end)';
const LEAVE = `(?:${DO}|leave|quit|resign|give up|withdraw|vacate|move out|be released|come off)`;
const DOING = '(?:cancell?ing|ending|stopping|closing|terminating|discontinuing|giving up|leaving|quitting|resigning|withdrawing|vacating|moving out|not (?:be )?renewing)';
const DONE = '(?:cancell?ed|ended|stopped|closed|terminated|discontinued|disconnected|cut off|shut off|wound up|vacated|brought to an end|taken off|removed)';
const THING = '(?:member(?:ship)?|account|subscription|service|supply|policy|contract|agreement|plan|rental|tenancy|lease|unit|locker|berth|delivery|cover(?:age)?|insurance|monitoring|cable|telephone|line|number|enrol?lment|[a-z]{1,4}-?\\d{3,}(?:-\\d+)*|\\d{2,}-\\d{2,})';
const WAY = '(?:(?:now|also|then|just|hereby|herewith|therefore|kindly|please|formally|both|at once|immediately|accordingly|permanently|today|officially|respectfully|finally|,[^,.;!?]{1,40},) ?){0,3}';
const NOTICE = '(?:notice|resignation|cancellation|request)';

const ACTS = [
  // He asks for it.
  `\\b(?:please|kindly)\\b,? ?(?:(?:would|will|could|can) you )?${WAY}(?:(?:arrange|proceed|be (?:so |very )?(?:kind|good)(?: enough| as)?) to |go ahead and )?${DO}\\b`,
  `\\b(?:please|kindly) (?:arrange|have|see|ensure|make sure|get|consider|treat|regard|mark|enter|show)\\b[^.;!?]{1,80}? (?:${DONE}|at an end|to end|cancellation|closure)\\b`,
  '\\b(?:please|kindly) (?:let|allow)\\b[^.;!?]{1,60}? (?:to )?(?:end|lapse|expire|run out|stop|drop)\\b',
  `\\b(?:consider|treat|regard) (?:my|our|this|the)\\b[^.;!?]{1,60}? (?:${DONE}|at an end)\\b`,
  `\\b(?:accept|take|consider|treat|regard|this(?: letter| note)? is|here is|receive|find)\\b[^.;!?]{0,30}? (?:my|our|formal|written|as|a|the|\\S+ days['’]?|\\S+ month['’]?s) (?:[a-z]+ ){0,2}?${NOTICE}\\b`,
  `\\bthis(?: letter| note)? is (?:my (?:notice|request) )?to (?:(?:tell|inform|notify|advise|ask|let) you (?:know )?(?:that |to )?(?:I (?:am|have|wish to|want to) )?)?${WAY}(?:${LEAVE}|${DOING}|${DONE})\\b`,
  `\\b(?:I|we)(?: (?:would|should)|['’]d) ${WAY}(?:like|wish|prefer|be (?:glad|pleased|happy)) ${WAY}to ${WAY}${LEAVE}\\b`,
  `\\b(?:I|we) (?:do )?${WAY}(?:wish|want|request|ask|choose|elect|have (?:now )?(?:decided|chosen)|must ask|have to ask) ${WAY}(?:you )?(?:to|that you) ${WAY}${LEAVE}\\b`,
  `\\b(?:I|we)(?: (?:would|should|must|have to|do|now|hereby)|['’]d)* (?:like|want|wish|ask|request|ask for)(?: for)? (?:my|our|the|this|that)\\b[^.;!?]{1,60}? (?:to be |to )?(?:${DONE}|end|stop|not renewed)\\b`,
  `\\b(?:grateful|glad|obliged|thankful|pleased|appreciate it|thank you) if you (?:would|could|will) ${WAY}${DO}\\b`,
  `\\b(?:ask|asking|request|requesting|instruct|instructing|writing) (?:you )?to ${WAY}(?:${LEAVE})\\b`,
  `\\b(?:request|asking for|ask for|request for) (?:the |a |an )?(?:immediate )?(?:cancellation|closure|termination|end)\\b`,
  `\\b(?:would|could|can|will) you ${WAY}${DO}\\b`,
  // He does it.
  `\\b(?:I|we)(?: am| are|['’]m|['’]re)(?: writing to say(?: that)? I am)? ${WAY}${DOING}\\b`,
  `\\band am ${WAY}${DOING}\\b`,
  `\\b(?:I|we) ${WAY}(?:hereby|herewith|now) ${WAY}${LEAVE}\\b`,
  '\\b(?:I|we) (?:hereby |herewith |now |formally )?resign\\b',
  `\\b(?:I|we)(?: am| are)?(?: hereby| herewith| now| formally)? (?:give|giving|gave|have given)\\b[^.;!?]{0,40}? notice\\b(?! (?:board|of (?:a|the) (?:meeting|change)))`,
  // Not renewing is an ending too.
  "\\b(?:do not|don['’]t|not to|will not|shall not|won['’]t|shan['’]t|am not|not be|not wish to|not want to|not want (?:it|this|that|my \\w+)(?: to be)?|would (?:like|prefer) (?:it|this) not to be) (?:be )?(?:renew|renewed|renewing|sign (?:me|us) up)\\b",
  '\\b(?:I|we) no longer (?:want|wish|require|need)\\b(?: to (?:be|belong|receive|take|have|continue|keep|subscribe)\\b| (?:my|the|this|your|it)\\b)',
  // It is done.
  `\\b(?:have|has) (?:now |already |since |today )?${DONE} (?:it|my|our|your|the|this)\\b`,
  `\\b(?:I|we|you|he|Mr\\.? \\w+)(?: have|['’]ve| has)? (?:now |already |since |recently |today |both )?(?:cancell?ed|ended|stopped|closed|terminated|discontinued|disconnected|vacated|resigned|left|gave up|given up|withdrew|withdrawn|quit)\\b`,
  `\\b${THING}\\b(?:[^.;!?]{0,90}?)(?: (?:has|have) (?:now |already |since )?been| was| were| is| are| will be|,| stands| now|)(?: now| already| since| duly| finally| hereby| therefore| permanently)? ${DONE}\\b`,
  `\\b(?:it|this|that|they)(?: (?:has|have) (?:now |already |since )?been| was| is| will be)(?: now| already| since| duly| hereby)? (?:cancell?ed|ended|terminated|discontinued|disconnected|at an end)\\b`,
  `\\b${THING}\\b[^.;!?]{0,60}? (?:(?:has|have) (?:now )?(?:ended|expired|lapsed|ceased|come to an end)|came to an end|ends|ceased|ceases|lapsed|expired|will end|will cease|is at an end|is not being renewed|was not renewed)\\b`,
  '\\b(?:confirm|confirms|confirmed|confirming|accept|accepted|received|processed|acknowledge|noted|completed)\\b[^.;!?]{0,40}? (?:cancellation|closure|termination|resignation)\\b',
  '\\b(?:cancellation|closure|termination|resignation)\\b[^.;!?]{0,40}? (?:confirmed|accepted|received|processed|complete|completed|effective|takes effect|took effect)\\b',
  `\\b(?:date (?:cancell?ed|closed|ended)|cancellation date|closing date|closure date|status|cancell?ed|closed|vacated)(?: on|:) *(?:cancell?ed|closed|ended|terminated|\\d|[A-Z][a-z]+ \\d)`,
].map((act) => new RegExp(act, 'gi'));
// The bare order, "Cancel it from 30 June." At the head of a sentence only.
const ORDER = /^(?:Dear [^,]{1,40}, |so |then |and |therefore,? )?(?:cancel|end|stop|close|terminate|discontinue) (?:it|my|our|this|that|the|all)\b/i;

const NOT = "\\b(?:not|never|nor|neither|cannot|without|instead of|rather than|against|no (?:need|wish|plans?|intention|reason|desire)|unable|nobody|nothing|refuse[ds]?|\\w+n['’]t)\\b";
const DENIED = new RegExp(`${NOT}(?:(?!\\b(?:so|and|but|because|please|therefore|hence|which is why|now)\\b)[^,;:.!?]){0,80}$`, 'i');

// An "if" that nothing hangs on.
const ONLY_MANNERS = new RegExp([
  "\\b(?:grateful|glad|obliged|thankful|pleased|appreciate it|kind|help|thank you) if you (?:would|could|will)\\b",
  "\\bif (?:it|this|that|you)(?: has| have|['’]ve)?(?: (?:not|already|yet)|n['’]t)+(?: (?:been|already|yet|done|so))*\\b", '\\bif not (?:already )?done\\b', '\\bif not already\\b',
  '\\bif (?:you|there|we)(?: have| has| are| is)? (?:any|a|more|other|further)? ?(?:questions?|quer(?:y|ies)|problems?|doubts?)\\b',
  '\\bif (?:you|we|I) (?:need|require|want|wish|would like) (?:anything|any|more|further|me|to (?:speak|talk|ask|reach|contact|rejoin|come back|return|join|see|discuss))\\b',
  '\\bif (?:possible|convenient|you please|I may|necessary|any)\\b', '\\b(?:even|as) if\\b', '\\b(?:tell|write to|ring|call|let) (?:me|us)(?: know)? if\\b', '\\bif (?:I owe|anything is (?:owed|owing|due|still due))\\b',
  '\\b(?:paid|covered|good|runs?|valid|keep (?:it|them|me)|stay)(?: up)? until\\b(?! (?:it|I|you|we|they|he)\\b)', '\\buntil (?:then|the end|\\d|(?:January|February|March|April|May|June|July|August|September|October|November|December)\\b)', '\\bunless (?:I|you|we) hear\\b',
].join('|'), 'gi');
const HANGS_ON = /\b(?:if|unless|until|provided|providing|whether|in case|in the event|depending|depends|otherwise|or else|suppose|supposing|assuming|as long as|so long as|on condition|subject to|only when|as soon as (?!possible|you can|convenient)|when (?:I|we) (?:say|tell|ask|write|ring|call|let|give)|(?<!at )once|should (?:you|your|the|it|its|this|that|he|she|they|we|I|my|our|things|prices?|dues)|were (?:you|the|it) to|(?:how|where|when|why|whom|right|able|free|way|ways|allowed) to (?:cancel|end|stop|close|leave)|(?:after|before|when|until|day|time) you (?:have |cancel|end|close|leave))\b/i;
const ONE_DAY = /\b(?:to[- ]?do\b|remember to|reminder|note to self|(?:don['’]t|not) forget|forgot|some ?day|one (?:of these )?days?\b|some ?time|tomorrow|maybe|perhaps|probably|possibly|eventually|thinking|meaning to|meant to|mean to|nearly|almost|tempted|wonder(?:ing)?|not (?:just )?yet|have(?: not|n['’]t) (?:yet )?(?:written|sent|posted|mailed|told|asked|rung|done|got round|signed)|(?:will|shall|must|going to|intend to|plan to|need to|have to|want to|might|may|could|should|would|['’]ll) (?:have to |need to )?(?:write|say|tell|ask \w+ (?:about|if|whether|how))\b)/i;
// What might have been, what can be done, and what was turned down.
const NEVER_WAS = /\b(?:would|should|could|might|may|must|wish|wished|thought|ought to|if only|had) (?:(?:that )?(?:I|we|you) )?(?:had|have|only|cancell?ed|ended|stopped|closed)\b|\b(?:can|may|must|might|could|should|would|only|about to|(?:is|are|has|have|needs?|ready|waiting) to) be (?:\w+ )?(?:cancell?ed|ended|stopped|closed|terminated|discontinued|disconnected)\b|\b(?:cancell?ed|closed) only\b|\b(?:been|was|is|were) (?:\w+ )?(?:refused|declined|rejected|denied|turned down)\b|\b(?:cannot|can['’]t|unable to|could not|not able to) (?:be )?(?:accept|process|act|agree|cancel|close|end)|\b(?:cancell?ed|withdrawn|withdrew|set aside) (?:your|the|my) (?:request|cancellation|notice|letter|instructions?)\b/i;
const GOES_ON = /\b(?:carr(?:y|ies) on|goes on|continues?|stays? (?:open|on)|remains? (?:open|active|in force)|renews? (?:itself|automatically|each|every)|in error|by mistake|re-?opened|re-?instated)\b/i;
// He ends something else: how it is paid, or the letters about it.
const SOMETHING_ELSE = /^ ?(?:(?:my|our|the|your|this|that|these|those|all|any|sending|me|us|with|further|more|monthly|annual|of) )*(?:direct debits?|standing orders?|reminders?|letters?|e-?mails?|calls?|calling|ringing|writing|phoning|cheques?|checks?|payments?|order|appointment|gate|doors?|(?:late |extra |second |spare )?(?:fees?|fines?|cop(?:y|ies)|towels?)|(?:two|both|extra|second|late|spare)|nothing|autopay|automatic payments?|debits?)\b/i;

const NOT_SENT = [
  /(?:^|\n)\W*(?:(?:first|rough|second|my|a) )?draft\b(?! (?:beer|horse))/i, /\bdraft\b ?(?:[-–—:(,]|only|letter|copy|version|not)/i, /\(\s*draft\s*\)|\bthis is (?:only |just )?a draft\b/i, /\bunsent|unposted\b/i,
  /(?<!\b(?:you|they|you have|they have|was|were|been)(?: \w+)? )\b(?:not|never)(?: \w+)? (?:sent|posted|mailed|handed in|delivered)(?= (?:it|this|that|the letter|my letter|off|in|yet)\b|\s*(?:[.,;!?)\]\n-]|$))/i,
  /\b(?:did not|didn['’]t|forgot to|never did|must still|still (?:have )?to|yet to|have not|haven['’]t|not going to|decided not to) (?:send|sent|post|posted|mail|mailed)(?: (?:it|this|that|the letter|my letter)\b|\s*(?:[.,;!?)\]\n]|$))/i,
  /\b(?:letter|this|it)\b[^.;!?\n]{0,30}? (?:to be|was never|was not|has not been|never got|is not) (?:sent|posted|mailed)\b/i,
  /\b(?:ignore|disregard|tear up|do not (?:send|post)|don['’]t (?:send|post)) (?:this|the|my|that)(?: last)? (?:letter|note|request)\b/i,
  /[.!?]\s+(?:but |and |that is,? )?(?:only|not) (?:if|when|unless|until|yet)\b/i,
];
const A_LIST = /^\W*(?:(?:my|some|walter['’]s|family) )?(?:notes?|diary|list|jobs?|shopping|reminders?|journal|log ?book|calendar|scratch pad|errands)\b|(?:^|\n)\W*(?:to[- ]?do\b|things to do|jobs to do|note to self)/i;

// The act itself has to stand free of any "not", and its sentence may hang on nothing.
function acts(sentence: string): boolean {
  const plain = sentence.replace(ONLY_MANNERS, ' # ');
  if (HANGS_ON.test(plain) || ONE_DAY.test(sentence) || GOES_ON.test(sentence) || NEVER_WAS.test(sentence)) return false;
  const asked = /\?["')]?$/.test(sentence);
  const found = [...ACTS.flatMap((act) => [...sentence.matchAll(act)]), ...(ORDER.exec(sentence) ? [ORDER.exec(sentence)!] : [])];
  return found.some((m) => {
    if (asked && !/\b(?:would|could|can|will) you\b|\bask you to\b|\bplease\b/i.test(sentence)) return false;
    if (SOMETHING_ELSE.test(sentence.slice(m.index + m[0].length))) return false;
    // His asking, told back to him, does nothing yet.
    if (/^(?:ask|request)/i.test(m[0]) && /\byour(?: \w+){0,6} $/i.test(sentence.slice(0, m.index))) return false;
    const inside = m[0].replace(/\b(?:not|n['’]t)\b(?=[^.;]{0,25}(?:renew|sign (?:me|us) up))/gi, '').replace(/\b(?:don|won|shan)['’]t\b/gi, '');
    return !new RegExp(NOT, 'i').test(inside) && !DENIED.test(sentence.slice(0, m.index));
  });
}

// The quoted words, and the whole sentence they stand in, however the paper breaks its lines.
export function endsIt(words: string, paper = words): boolean {
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  if (A_LIST.test(paper.trim()) || [paper, flat(paper)].some((t) => NOT_SENT.some((no) => no.test(t)))) return false;
  const quoted = flat(words);
  const good = (text: string) => {
    const all = sentencesOf(text);
    const around = all.filter((s) => s.includes(quoted) || quoted.includes(s) || sentencesOf(quoted).some((q) => s.includes(q)));
    return (around.length ? around : sentencesOf(quoted)).some(acts);
  };
  // A sentence on two lines may have its "if" on the second.
  return good(unbroken(paper)) && good(flat(paper));
}

// A letter is written to somebody or signed. What he only jotted down is neither.
export function isLetter(paper: string, name: string | null, to: string | null): boolean {
  if (/\b(?:Dear|Sirs?|Madam|Gentlemen|To whom|Yours|Sincerely|Faithfully|Respectfully|Regards)\b|^\s*(?:To|Attn|Attention|Subject)\b ?:/im.test(paper)) return true;
  const lines = paper.split('\n').map((l) => l.trim()).filter(Boolean);
  // A bill to "Mr. Pruett" names no more than the end of his signature.
  const last = name ? squash(name.trim().split(/\s+/).at(-1)!) : '';
  const signed = (l: string) => /^(?:[A-Z][\w.]*\s+){0,3}[A-Z][\w'’-]*\.?$/.test(l) && !!last && squash(l.split(/\s+/).at(-1)!) === last;
  return lines.some((l) => l.length < 60 && ((!!name && holdsName(l, name)) || signed(l) || (!!to && squash(l) === squash(to))));
}
