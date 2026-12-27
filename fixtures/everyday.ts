import { bill, HIM, HOUSE, inWords, PHONES, WALTER, type Format, type Paper } from './family.ts';

// Everything else on the old computer. No company from the papers that matter is named here.

let seed = 1996;
const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const between = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
const pick = <T>(list: T[]): T => list[between(0, list.length - 1)];
function some<T>(list: T[], many: number): T[] {
  const left = [...list];
  return Array.from({ length: Math.min(many, left.length) }, () => left.splice(between(0, left.length - 1), 1)[0]);
}
const day = (year: number, month: number, d = between(1, 28)) => `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const YEARS = Array.from({ length: 21 }, (_, i) => 1996 + i);

const SPRING = [
  'Peas in. Told them what was expected.', 'Soil still cold as a cellar step.', 'Dug the long bed. The long bed won.', 'Tomato seed on the kitchen sill, {n} pots.', 'Frost. Put newspaper over everything, including the good news.',
  'Robin sat on the fork handle and supervised.', 'Rhubarb up without being asked.', 'Bought string. Found last year\'s string.', 'Onions in, {n} of them, in what I will call a row.', 'Lou has started. I was going to start today anyway.',
  'Compost warm in the middle. A good sign in compost.', 'Planted lettuce for the rabbits, though I did not intend it so.', 'Mended the gate. It now shuts and no longer opens.', 'Rain from breakfast to supper. Sharpened the hoe.', 'First asparagus, one spear. Ate it standing up.',
  'Moved the water barrel. Should have emptied it first.', 'Beans soaked overnight. So was I.', 'Pruned the apple. Stood back. Pruned it again. Stopped in time.', 'Seed potatoes, {n} pounds, all looking at me.', 'Carol came and put the labels in. Now we shall know.',
];
const SUMMER = [
  'Tomatoes set on the lower trusses. {n} plants doing well, one sulking.', 'Picked beans. Picked beans again.', 'Watered at six. The hose has a new hole and a new plan.', 'Lou leaned on the fence for an hour. The fence is not what it was.', 'Slugs. Put out a saucer of beer. Good party, by the look of it.',
  'First ripe tomato, {n} days ahead of Lou.', 'Marrow found under a leaf, the size of a boot.', 'Too hot to weed. Weeds not too hot to grow.', 'Tied up the tomatoes by the fence.', 'Thunder and no rain. All talk.',
  'Gave marrows to the neighbours after dark.', 'Blackbird has learned about the strawberries.', 'Picked {n} pounds of tomatoes. Weighed them twice, for the record.', 'Carol took a bag of beans and a bag of tomatoes, and left a bag of tomatoes.', 'Cucumbers all came on Tuesday.',
  'Net over the currants. Caught one shirt sleeve.', 'Lettuce gone to seed. I know how it feels on a Monday.', 'Lou says his are bigger. Did not have my tape with me.', 'Sweet corn as high as the gate.', 'Sat down for five minutes. It was an hour and well spent.',
];
const AUTUMN = [
  'Last of the tomatoes in, green ones on the sill.', 'Tomatoes this year: {n} pounds and one I dropped.', 'Lifted the potatoes. More stones than potatoes, but the stones keep better.', 'Leaves down. Raked them. Wind put them back.', 'Bonfire. Lou brought a chair.',
  'Garlic in before the first frost.', 'Cleaned the tools and hung them up, all but one, which I cannot find.', 'Onions strung in the shed, {n} strings.', 'Pumpkin for Carol, too heavy for the barrow.', 'Saved seed from the best plant by the fence.',
  'Frost at last. The beans have retired.', 'Apple crop good. Pies agreed in principle.', 'Emptied the barrel. Found the missing trowel.', 'Dug in the compost. Wrote to nobody about it.', 'Covered the rhubarb and wished it luck.', 'Ordered nothing from the seed catalogue. Read it twice.',
  'Found the good scissors in the shed.', 'Swept the path. It looked surprised.',
];

function gardenNotes(): Paper[] {
  const out: Paper[] = [];
  for (const y of YEARS) {
    for (const [season, months, lines] of [['spring', [3, 4, 5], SPRING], ['summer', [6, 7, 8], SUMMER], ['autumn', [9, 10, 11], AUTUMN]] as [string, number[], string[]][]) {
      const chosen = some(lines, between(3, 6)).map((l) => l.replace('{n}', String(between(6, 38))));
      const dates = chosen.map(() => day(y, pick(months))).sort();
      out.push({ folder: 'Garden', name: `garden ${season} ${y}.${y < 2004 ? 'txt' : 'doc'}`, as: y < 2004 ? 'txt' : 'doc', date: dates.at(-1)!, text: [`Garden, ${season} ${y}`, ...chosen.map((l, i) => `${inWords(dates[i])}. ${l}`)] });
    }
  }
  return out;
}

const CRIB = ['card by post, nine days', 'played at his table', 'played at mine', 'he says he miscounted', 'I did miscount', 'a twenty-four hand, framed', 'board borrowed from Lou', 'he wants a recount', 'by telephone, disputed', 'his nobs, his luck', 'best of three, then of five'];
const cribbage = (): Paper[] => YEARS.map((y) => {
  const dates = Array.from({ length: between(6, 10) }, () => day(y, between(1, 11))).sort();
  let me = 0;
  const rows = dates.map((d) => {
    const mine = next() < 0.66;
    if (mine) me++;
    return `| ${inWords(d)} | ${mine ? 121 : between(78, 119)} | ${mine ? between(70, 119) : 121} | ${pick(CRIB)} |`;
  });
  return { folder: 'Misc', name: `cribbage ${y}.xls`, as: 'xls', date: dates.at(-1)!, text: [`| Cribbage ${y} | Walter | Ray | What happened |`, ...rows, `| Games won | ${me} | ${dates.length - me} | not that anyone is counting |`] };
});

const JOKES: [subject: string, joke: string][] = [
  ['ducks', 'A man walks into the parts counter and asks for a wing mirror for his duck. You would have had one in the back.'],
  ['bees', 'What do you call a bee that cannot make up its mind? A maybe.'], ['fence', 'I went to buy a camouflage jacket and could not find one.'],
  ['your move', 'I have forgotten whose deal it is. I say mine.'], ['the vicar', 'The vicar asked who wants to go to heaven. All hands up but one. He said he thought we were leaving now.'],
  ['tractor', 'I used to own a tractor with no engine. It was a long summer.'], ['scarecrow', 'Why did the scarecrow get a prize? Outstanding in his field. Tell Lou it is about him.'],
  ['clock', 'My clock stopped. I am giving it time.'], ['fishing', 'Caught a fish this long. You cannot see my hands, but I am holding them very far apart.'],
  ['bread', 'The baker told me his work is all he kneads.'], ['paint', 'Painted the shed. It now looks like a painted shed.'],
  ['horse', 'A horse walks into the feed store. Everyone was very normal about it.'], ['ladders', 'I do not trust stairs. They are always up to something.'],
  ['potatoes', 'Two potatoes on a wall. The second one says, a talking potato.'], ['bargain', 'Bought a boat for a dollar. It was a sail.'],
  ['socks', 'I have counted my socks and it is an odd number again.'], ['snow', 'It has snowed. I have written a strong letter to it.'],
  ['joke of the week', 'What is brown and sticky? A stick. I have been laughing since Tuesday.'], ['news', 'They have opened a restaurant on the moon. Good food, no atmosphere.'],
  ['hens', 'My hens have learned to count. They are mathema-chickens. I will not apologise.'], ['cheese', 'The cheese in my icebox has started introducing itself.'],
  ['dog', 'My neighbour\'s dog chases people on bicycles. We have had to take his bicycle away.'], ['cribbage', 'I have worked out how you win. You have better cards. It is hardly fair.'],
  ['mushroom', 'The mushroom is always asked to parties. He is a fun guy. Read it aloud.'], ['wind', 'What is a windmill\'s favourite music? It is a big metal fan.'],
  ['plumber', 'The plumber came. He said the sink looked drained.'], ['library', 'I asked for a book on shyness. She said nobody ever comes to ask.'],
  ['tomatoes', 'Why did the tomato blush? It saw the salad dressing. This one is for your fence.'], ['bus', 'Missed the bus. I do not miss it now, I have got used to it.'],
  ['spelling', 'I before E, except when your weird neighbour Keith sells beige sleighs.'], ['map', 'I folded a map correctly on the first go. No witnesses.'],
  ['elevator', 'The lift man says the job has its ups and downs.'], ['stamps', 'Stamps have gone up again. My losing is getting expensive.'],
  ['soup', 'Waiter, there is a fly in my soup. He said it was the chicken last week. I do not follow it either.'], ['goose', 'A goose has been standing in my drive since noon. This is not a joke, what do I do.'],
  ['goose again', 'The goose has gone. I find I miss him.'], ['calendar', 'I was let go from the calendar factory. I only took one day off.'], ['half a joke', 'I forgot the first half of this one, but the end is that it was his hat all along.'],
];
const REPLIES_FROM_RAY = ['Your brother, undefeated in spirit, Ray', 'Ray', 'Write back or do not, Ray', 'Yours in cards, Ray', 'Laugh when ready, Ray'];
const fromRay = (): Paper[] => JOKES.map(([subject, joke], i) => {
  const date = day(1998 + Math.floor((i * 18.9) / JOKES.length), between(1, 11));
  return { folder: 'Email saved', name: `ray ${subject}.eml`, as: 'eml', date, mail: { from: 'Ray Pruett <ray@larchmail.example>', to: 'Walter Pruett <walter@larchmail.example>', subject }, text: ['Walter,', joke, pick(REPLIES_FROM_RAY)] };
});

const FROM_LOU: [string, string][] = [
  ['the fence', 'Your side of the fence is leaning on my side of the fence.'], ['weighed them', 'Weighed mine this morning. I will say no more. I will say 19 pounds.'], ['ladder', 'I have your ladder. You have my wheelbarrow. I call that even.'],
  ['marrow', 'Somebody has left a marrow on my step again. I know your handwriting.'], ['six foot', 'I was six foot. It was a different tape.'], ['hose', 'Is it your hose or mine that is running down the road?'],
  ['truce', 'Come for soup on Thursday. We will not talk about tomatoes until the pudding.'], ['seeds', 'Send me six of the seeds from the ones by the fence. This is not an admission.'], ['scales', 'My scales are perfectly good. They are the scales my mother used.'],
  ['bonfire', 'Bonfire on Saturday. Bring the chair that does not fold up by itself.'], ['your post', 'Had your post again. Read the postcard. Ray is still losing, then.'], ['robin', 'That robin is mine. He only works at yours.'],
  ['gate', 'Your gate shuts now. I am on the wrong side of it.'], ['snow', 'Done your path. You can do mine when your knee remembers where it lives.'], ['show day', 'Second prize. The judge is a carrot man.'],
  ['cards', 'Sit in for Ray on Friday if you want to win something for once.'], ['beans', 'No more beans. I mean it, Walter.'], ['thank you', 'Good soup. Do not tell anyone I said so.'],
];
const fromLou = (): Paper[] => FROM_LOU.map(([subject, text], i) => ({ folder: 'Lou', name: `lou ${subject}.eml`, as: 'eml' as Format, date: day(2003 + Math.floor((i * 13.9) / FROM_LOU.length), between(1, 11)), mail: { from: 'Lou <lou@larchmail.example>', to: 'Walter Pruett <walter@larchmail.example>', subject }, text: ['Walter,', text, 'Lou'] }));

const PARTS: [string, string][] = [
  ['red wagon', 'One wheel replaced in 1949 with a pram wheel. Pulled Ray in it. Tipped Ray out of it.'], ['parts counter stool', 'Mine for thirty-one years. Taller than it looks in the photograph.'], ['first tractor belt I sold', 'To a man who came back the next day for the right one.'],
  ['father\'s folding rule', 'Six feet, less the inch the dog had.'], ['blue teapot', 'The lid is from a different teapot. Nobody has ever noticed, and now I have written it down.'], ['the good scissors', 'Location unknown.'],
  ['kitchen table', 'Seats six. Has seated eleven. One burn, from the Christmas pudding of 1983.'], ['green umbrella', 'Left at seven places and brought home from all of them.'], ['cribbage board', 'Made from a fence post. Ray says the holes favour me.'],
  ['brown overcoat', 'Still has a bus ticket in it. I leave it there in case.'], ['school desk', 'My name on the underside, and Ray\'s, in better writing.'], ['shed key', 'There are four. Two of them open the shed.'],
  ['piano stool', 'We never had the piano.'], ['Carol\'s first bicycle', 'Hers until eleven, then the garden\'s. Beans grow up it.'], ['hand drill', 'Works as long as you do.'], ['box of odd bolts', 'Sorted by size, then dropped, then sorted by temper.'],
  ['tin of buttons', 'Contains buttons, one marble and a very small key.'], ['lawn chair', 'Folds by itself. Not always when empty.'], ['radio', 'Two stations. One of them is weather.'], ['wedding tie', 'Blue. Worn twice more since, both times to weddings.'],
  ['fishing rod', 'Has caught four fish and a coat.'], ['road atlas', 'Marked where we got lost, which is most of page 40.'], ['barometer', 'Says Change. It has said Change since 1971.'], ['bread knife', 'Older than the house. Better tempered.'],
  ['work boots', 'Third pair in thirty years. The second pair were a mistake.'], ['snow shovel', 'Lou\'s, strictly speaking.'], ['letter box', 'Painted green in 1988 with paint left from the gate.'], ['desk lamp', 'You have to hold it the right way and think kindly of it.'],
  ['the computer', 'Beige. Hums in G. Has not lost a letter yet, which is more than I can say for the post.'], ['parts catalogue, 1974', 'I still know the number for a left-hand drive gear. It is no use to anybody.'], ['photograph of the counter', 'Me, the stool, and a man waiting for a belt.'], ['jar of string', 'Pieces too short to use. That is what the label says, and it is true.'],
];
const lifeParts = (): Paper[] => PARTS.map(([what, text], i) => {
  const date = day(1996 + Math.floor((i * 20) / PARTS.length), between(2, 11));
  return { folder: 'Misc', name: `my life part ${String(i + 2).padStart(3, '0')} ${what}.txt`, as: 'txt', date, text: [`Part ${i + 2}: ${what}`, `Entered ${inWords(date)}`, text] };
});

const LETTERS: [to: string, file: string, text: string][] = [
  ['The Town Office', 'pothole one', 'There is a pothole outside number 118. I am writing before it is large enough to need its own address.'], ['The Town Office', 'pothole two', 'The pothole has been filled. Thank you. The filling has now come out, and is in my hedge.'],
  ['The Town Library', 'late book', 'I return the book on knots, nine days late. I could not get it undone.'], ['The Hardware Store', 'hinges', 'I bought two hinges and was given three. The third is enclosed. It has been no trouble.'],
  ['Dear Carol,', 'carol birthday', 'Many happy returns. Your present is wrapped in the Sunday paper, so you may read it first.'], ['Dear Carol,', 'carol new job', 'Well done on the new job. Take the good coat and do not be early, it frightens them.'],
  ['Dear Ray,', 'ray visit', 'Come on the Friday. The spare bed has been moved away from the computer, or the computer from the bed. Bring cards.'], ['Dear Ray,', 'ray retired', 'Today I handed in the key to the parts counter. Thirty-one years. They gave me a clock, so that I can see how much time I have.'],
  ['The Garden Show Committee', 'show rules', 'Rule 9 says a tomato must be shown with its stalk. It does not say whose. I would look into this before Saturday.'], ['The Bus Company', 'bus stop', 'Your driver waited for me on Tuesday while I found my glove. Please tell him it was in the other pocket.'],
  ['Dear Neighbour,', 'marrows', 'There are marrows on the wall. Please take one. Please take two.'], ['The School', 'talk to class', 'Thank you for having me to talk about the farm machinery. The boy who asked if I was alive in the war of the tractors has a future.'],
  ['Dear Ray,', 'ray cards lost', 'Your card has not come. I think you should assume that I won.'], ['The Postmaster', 'the postman', 'The new postman is very quick. If he could slow down past the gate, the letters would go in the box.'],
  ['Dear Carol,', 'carol soup', 'The soup is in the blue tin. It says biscuits on it. Do not be put off.'], ['The Clock Mender', 'clock', 'The clock now runs. It runs fast. I have been early for everything since Monday and have met some very surprised people.'],
  ['The Editor', 'to the editor', 'Your paper says spring has arrived. I have been out to look and would like to see your evidence.'], ['Dear Lou,', 'to lou fence', 'The fence is mine as far as the third post and ours after that. I have looked it up. I wrote it down in 1987.'],
  ['The Seed Company', 'seeds', 'I ordered runner beans. They have not run. They have sat down.'], ['Dear Carol,', 'carol tablet', 'You ask what I would like for Christmas. I have everything, and I have the list to prove it.'],
  ['Dear Ray,', 'ray seventy', 'Seventy. You are only young once, and you have had yours. Many happy returns. Your move.'], ['The Choir', 'choir', 'I must stop singing with the choir. Several people have asked me to.'], ['The Shoe Shop', 'shoes', 'The left one is excellent. I write about the right one.'], ['Dear Carol,', 'carol sunday', 'Sunday is fine. Any Sunday is fine. I am in on all of them.'],
];
const letters = (): Paper[] => LETTERS.map(([to, file, text], i) => {
  const date = file === 'ray retired' ? '2002-06-28' : file === 'carol tablet' ? '2016-11-20' : file === 'ray seventy' ? '2013-05-12' : day(1996 + Math.floor((i * 20) / LETTERS.length), between(2, 11));
  return { folder: 'Letters', name: `${file}.doc`, as: 'doc', date, text: [HOUSE, inWords(date), to, text, WALTER] };
});

const RECIPES: [string, string[]][] = [
  ['tomato soup', ['Two pounds of tomatoes, the ugly ones.', 'One onion, one potato, salt.', 'Boil until it looks like soup. Then ten minutes more.']], ['green tomato chutney', ['Green tomatoes, brown sugar, vinegar, raisins.', 'Open the window. Open the other window.', 'Keeps for a year. Has kept for three.']],
  ['marrow, six ways', ['Boiled. Baked. Fried. In a cake. Given to Lou.', 'There is no sixth way.']], ['sunday stew', ['Whatever is in the icebox on Saturday night.', 'Carrots, for the look of it.', 'Leave it alone for three hours. This is the hard part.']],
  ['bean pickle', ['Two pounds of runner beans, mustard, vinegar, sugar.', 'Slice thin. Mind your thumb.', 'Label the jars. I say this from experience.']], ['oat biscuits', ['Oats, flour, butter, syrup.', 'They are done when they smell done.', 'Makes twenty. Makes twelve if Ray is here.']],
  ['christmas pudding', ['Fruit, suet, crumbs, one coin.', 'Stir and wish.', 'Stand back when lighting it. See kitchen table.']], ['potato cakes', ['Cold potato, flour, butter.', 'Fry until they stop arguing.']], ['rhubarb crumble', ['Rhubarb, more sugar than you think, crumble.', 'Then a little more sugar.']],
  ['onion gravy', ['Three onions, slowly.', 'Slower than that.']], ['apple pie', ['Eight apples, or nine if one is for the cook.', 'Carol does the pastry. I do the eating.']], ['lemonade', ['Four lemons, sugar, water from the cold tap run a minute.', 'For the fence, in July.']],
];
const recipes = (): Paper[] => RECIPES.map(([what, lines], i) => {
  const date = day(1997 + i, between(2, 11));
  return { folder: pick(['Misc', 'New Folder (2)']), name: `recipe ${what}.${i % 3 ? 'doc' : 'txt'}`, as: i % 3 ? 'doc' : 'txt', date, text: [what[0].toUpperCase() + what.slice(1), inWords(date), ...lines] };
});

const CHORES = ['Gutters', 'Oil the gate', 'Post card to Ray', 'Library book', 'New string', 'Return ladder to Lou', 'Ask Lou for ladder', 'Stamps', 'Carol on Sunday, buy the good biscuits', 'Light bulb, hall', 'Light bulb, hall, again', 'Seeds', 'Sharpen hoe', 'Write to the town about the pothole', 'Tea', 'Find the good scissors', 'Wind clock', 'Save everything', 'Sweep the shed', 'Put the date on things'];
const lists = (): Paper[] => YEARS.filter((y) => y !== 2011).map((y) => {
  const date = day(y, between(1, 11));
  return { folder: pick(['Misc', 'New Folder (2)']), name: `list ${y}.txt`, as: 'txt', date, text: [inWords(date), ...some(CHORES, between(4, 7))] };
});

type Regular = { company: string; short: string; account: string; what: string; from: number; first: number; last: number; months: number[]; period: (y: number, m: number) => string };
const THIRTY = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const wholeMonth = (y: number, m: number) => `1 to ${m === 2 && y % 4 === 0 ? 29 : THIRTY[m - 1]} ${inWords(day(y, m, 1)).slice(2)}`;
const quarter = (y: number, m: number) => `${inWords(day(y, m - 2, 1)).replace(/ \d{4}$/, '')} to ${THIRTY[m - 1]} ${inWords(day(y, m, 1)).slice(2)}`;
const REGULAR: Regular[] = [
  { company: 'Larch Hollow Light and Power', short: 'light', account: 'LP-60418', what: 'electricity at 118 Tamarack Road', from: 1997, first: 31.2, last: 62.4, months: [1, 7], period: wholeMonth },
  { company: 'Copperfinch Telephone', short: 'phone', account: 'CT-22075', what: 'the telephone at 118 Tamarack Road', from: 1996, first: 17.4, last: 29.6, months: [5], period: wholeMonth },
  { company: 'Marrowby Home Insurance', short: 'house insurance', account: 'MH-9134', what: 'home insurance at 118 Tamarack Road', from: 1996, first: 244, last: 498, months: [10], period: (y) => `1 November ${y - 1} to 31 October ${y}` },
  { company: 'Thistledown Refuse', short: 'refuse', account: 'TR-4406', what: 'refuse collection at 118 Tamarack Road', from: 2003, first: 14.5, last: 23.5, months: [3, 9], period: quarter },
  { company: 'The Hollow Courier', short: 'paper', account: 'HC-1180', what: 'the newspaper at 118 Tamarack Road', from: 1996, first: 16.25, last: 33.8, months: [6], period: quarter },
];
const SHORT_MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function regularBills(): Paper[] {
  const out: Paper[] = [];
  for (const r of REGULAR) {
    for (let y = r.from; y <= 2016; y++) {
      for (const m of r.months) {
        const usual = r.first + ((r.last - r.first) * (y - r.from)) / (2016 - r.from);
        const amount = (usual * (0.96 + next() * 0.08)).toFixed(2);
        const yearly = r.short === 'house insurance';
        const date = yearly ? day(y - 1, 11, between(3, 12)) : day(y, m + 1, between(2, 9));
        const payBy = yearly ? day(y - 1, 11, 28) : day(y, m + 1, between(22, 28));
        const as: Format = y < 2004 ? pick(['jpg', 'tif']) : y < 2010 ? pick(['jpg', 'pdf']) : 'pdf';
        out.push({ folder: as === 'pdf' ? 'Bills' : 'Scans', name: `${r.short} ${yearly ? y : `${SHORT_MONTH[m - 1]} ${y}`}.${as}`, as, date, text: bill({ company: r.company, date, amount, what: r.what, account: r.account, period: r.period(y, m), payBy, phone: PHONES[r.company] }) });
      }
    }
  }
  return out;
}

const YEAR_NOTES = ['Rain gauge emptied by a squirrel. Entry void.', 'Grand total of visitors who stayed for soup: most.', 'Fence posts replaced: two. Fence posts discussed: all.', 'Miles walked to Lou\'s and back: 41, by pedometer. Mostly for soup.', 'Letters written this year, by the computer\'s own count: enough.', 'Books finished: 14. Books started: 22.'];
const yearNotes = (): Paper[] => YEARS.filter((y) => y < 2016).map((y) => {
  const date = day(y, 12, between(27, 28));
  return { folder: 'Letters', name: `the year ${y}.doc`, as: 'doc', date, text: [`The year ${y}, for the record`, inWords(date), HIM, ...some(YEAR_NOTES, 2), 'Nothing else to report, and I have reported it.', WALTER] };
});

const RECEIPTS = ['One hoe handle, ash', 'Two pounds of nails, mixed', 'Garden string, one ball', 'Bean poles, one dozen', 'Tin of green paint', 'Seed potatoes, five pounds', 'Hinges, one pair', 'Hose washer, six', 'Lamp oil', 'Wheelbarrow wheel', 'Fence staples', 'Watering can rose', 'Hall light bulb, two', 'Rat trap, unused, returned'];
const shopReceipts = (): Paper[] => RECEIPTS.map((what, i) => {
  const date = day(1998 + i, between(3, 10));
  return { folder: 'Scans', name: `receipt ${what.split(/[ ,]/).slice(0, 2).join(' ').toLowerCase()} ${date.slice(0, 4)}.jpg`, as: 'jpg', date, text: ['The Hardware Store', inWords(date), 'Cash sale', `${what}: $${between(2, 19)}.${pick(['25', '40', '75', '95'])}`, 'Paid. Thank you.'] };
});

export function everyday(): Paper[] {
  seed = 1996;
  const papers = [...gardenNotes(), ...cribbage(), ...fromRay(), ...fromLou(), ...lifeParts(), ...letters(), ...recipes(), ...lists(), ...regularBills(), ...yearNotes(), ...shopReceipts()];
  const copies = some(papers.filter((p) => p.as === 'txt' || p.as === 'doc'), 24).map((p) => ({ ...p, folder: 'New Folder (2)', name: `Copy of ${p.name}` }));
  return [...papers, ...copies];
}
