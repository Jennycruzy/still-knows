// A letter typed on one real page: a PDF with a letterhead, a line under it and the words below, with nothing else in the file.

const PAGE = { width: 612, height: 792, left: 74, top: 92, step: 15.5, most: 70 };

// The everyday letters and marks one byte can stand for. A page with any other goes in as plain text.
const BYTE = new Map(Array.from(new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i)), (c, i) => [c, i] as const).filter(([c]) => !/\p{Cc}/u.test(c)));
const inHex = (line: string) => `<${Array.from(line, (c) => BYTE.get(c)!.toString(16).padStart(2, '0')).join('')}>`;

// A word longer than the page is wide goes on in the next line.
const cut = (line: string) => line.match(new RegExp(`.{1,${PAGE.most}}`, 'gu')) ?? [''];

export function letterPage(text: string): Buffer | null {
  const [head, ...rest] = text.trimEnd().split('\n').flatMap(cut);
  if (![head, ...rest].every((line) => Array.from(line).every((c) => BYTE.has(c)))) return null;
  const at = (row: number) => PAGE.height - PAGE.top - row * PAGE.step;
  const show = (line: string, font: string, row: number) => `BT /${font} Tf ${PAGE.left} ${at(row)} Td ${inHex(line)} Tj ET`;
  const drawn = [
    '0.13 g', show(head, 'Head 15', 0),
    `0.55 G 1 w ${PAGE.left} ${at(0) - 9} m ${PAGE.width - PAGE.left} ${at(0) - 9} l S`,
    ...rest.flatMap((line, i) => (line.trim() ? [show(line, 'Body 11', i + 1.4)] : [])),
  ].join('\n');
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /Head 4 0 R /Body 5 0 R >> >> /Contents 6 0 R >>`,
    font('Helvetica-Bold'), font('Courier'),
    `<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`,
  ];
  let file = '%PDF-1.4\n';
  const starts = parts.map((part, i) => { const from = file.length; file += `${i + 1} 0 obj\n${part}\nendobj\n`; return from; });
  const table = file.length;
  file += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}
