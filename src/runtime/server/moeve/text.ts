/** What MÖVE's code page holds: Latin-1, with the euro in place of the currency sign. */
const HELD = /[ -~¡-£¥-ÿ€]/u;

/** Letters that do not fall apart into one it holds and a mark, and signs with a plain form. */
const PLAIN: Record<string, string> = {
  Ł: 'L',
  ł: 'l',
  Đ: 'D',
  đ: 'd',
  ı: 'i',
  Œ: 'OE',
  œ: 'oe',
  ẞ: 'SS',
  '‘': "'",
  '’': "'",
  '‚': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '–': '-',
  '—': '-',
  '\u00A0': ' ',
  '\t': ' ',
  '\n': ' ',
  '\r': ' ',
};

/** The text as MÖVE stores it, such as `Novak` for `Novák` with a mark it lacks; undefined where a letter would be lost. */
export function moeveTextOf(text: string): string | undefined {
  let written = '';
  for (const sign of text.normalize('NFC')) {
    const held = HELD.test(sign) ? sign : (PLAIN[sign] ?? sign.normalize('NFKD').replace(/\p{M}/gu, ''));
    if (!held || ![...held].every((part) => HELD.test(part))) return undefined;
    written += held;
  }
  return written;
}

/** Values at fixed places of one text, counted from 1 as MÖVE's documentation does. */
export function fixedText(length: number, values: { from: number; text: string }[]): string {
  const signs = Array.from({ length }, () => ' ');
  for (const { from, text } of values) signs.splice(from - 1, text.length, ...text);
  return signs.join('');
}
