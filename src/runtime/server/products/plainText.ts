const ENTITIES = new Map(
  Object.entries({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    auml: 'ä',
    ouml: 'ö',
    uuml: 'ü',
    Auml: 'Ä',
    Ouml: 'Ö',
    Uuml: 'Ü',
    szlig: 'ß',
    eacute: 'é',
    egrave: 'è',
    ndash: '–',
    mdash: '—',
    euro: '€',
    frac12: '½',
  })
);

const decoded = (entity: string, name: string) => {
  if (!name.startsWith('#')) return ENTITIES.get(name) ?? entity;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
};

/** A text without the HTML MÖVE's texts hold, of at most `chars` characters. */
export const plainText = (value: string, chars: number) =>
  value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, decoded)
    // Productr's database takes neither a control character nor half of an emoji.
    .replace(/[\p{Cc}\p{Cs}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, chars)
    .replace(/\p{Cs}/gu, '')
    .trim();
