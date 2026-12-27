// Two old file layouts that no program on hand still writes.

const END = 0xfffffffe;
const FREE = 0xffffffff;

// The container that old Word, Works and thumbnail files share: one named block of bytes inside a tiny disk.
export function oneStreamFile(name: string, stream: Buffer): Buffer {
  const S = 512;
  const body = Buffer.alloc(Math.max(Math.ceil(stream.length / S), 8) * S);
  stream.copy(body);
  const blocks = body.length / S;

  const header = Buffer.alloc(S, 0xff);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header);
  header.fill(0, 8, 76);
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(1, 44); // one block of bookkeeping
  header.writeUInt32LE(1, 48); // where the list of names is
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(END, 60);
  header.writeUInt32LE(END, 68);
  header.writeUInt32LE(0, 76);

  const chain = Buffer.alloc(S, 0xff);
  chain.writeUInt32LE(0xfffffffd, 0);
  chain.writeUInt32LE(END, 4);
  for (let i = 0; i < blocks; i++) chain.writeUInt32LE(i === blocks - 1 ? END : i + 3, 8 + i * 4);

  const names = Buffer.alloc(S);
  const entry = (at: number, label: string, kind: number, child: number, start: number, size: number) => {
    names.write(label, at, 'utf16le');
    names.writeUInt16LE((label.length + 1) * 2, at + 64);
    names[at + 66] = kind;
    names[at + 67] = 1;
    names.writeUInt32LE(FREE, at + 68);
    names.writeUInt32LE(FREE, at + 72);
    names.writeUInt32LE(child, at + 76);
    names.writeUInt32LE(start, at + 116);
    names.writeUInt32LE(size, at + 120);
  };
  entry(0, 'Root Entry', 5, 1, END, 0);
  entry(128, name, 2, FREE, 2, body.length);
  for (const at of [256, 384]) for (const o of [68, 72, 76]) names.writeUInt32LE(FREE, at + o);
  return Buffer.concat([header, chain, names, body]);
}

// A Microsoft Works letter: the words, one page of letter styles, one of paragraph styles, and where each begins.
export function worksFile(lines: string[]): Buffer {
  const words = Buffer.from(lines.join('\r\n') + '\r\n', 'latin1');
  const from = 0x100;
  const to = from + words.length;
  const letterPage = Math.ceil(to / 128) * 128;
  const paragraphPage = letterPage + 128;
  const lists = paragraphPage + 128;
  const font = Buffer.concat([Buffer.from([0, 0, 15]), Buffer.from('Times New Roman')]);

  const b = Buffer.alloc(4096);
  b.writeUInt16LE(0xfe04, 0);
  b.writeUInt16LE(0x4801, 2);
  Buffer.from('30b30000d00200000000ffffffffffffffff', 'hex').copy(b, 0x10);
  const at = (place: number, value: number) => b.writeUInt32LE(value, place);
  at(0x22, from);
  at(0x26, to);
  at(0x2a, lists + 20 + font.length);
  at(0x2e, lists);
  b.writeUInt16LE(10, 0x32);
  at(0x34, lists + 10);
  b.writeUInt16LE(10, 0x38);
  for (const place of [0x4c, 0x58, 0x5e, 0x80]) at(place, lists + 20);
  b.writeUInt16LE(font.length, 0x62);
  Buffer.from('a005a00508070807e03dd02f01000000', 'hex').copy(b, 0x64);
  words.copy(b, from);
  for (const page of [letterPage, paragraphPage]) {
    at(page, from);
    at(page + 4, to);
    b[page + 127] = 1;
  }
  [letterPage, paragraphPage].forEach((page, i) => {
    at(lists + i * 10, from);
    at(lists + i * 10 + 4, to);
    b.writeUInt16LE(page / 128, lists + i * 10 + 8);
  });
  font.copy(b, lists + 20);
  return oneStreamFile('MN0', b);
}
