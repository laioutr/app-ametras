import { createHash } from 'node:crypto';

/** The key of the one tree the app keeps MÖVE's categories in. */
export const ROOT_KEY = 'ametras';

/** What Productr takes as a category's key. */
const KEY_CHARS = 64;
const PLAIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The Productr key of a category of MÖVE. The three prefixes keep the forms apart, so two ids never share a key: an id
 * Productr takes as it is, one spelled out in hex (`CAT 1` and `cat-1` are two categories), and one too long for that.
 */
export function categoryKeyOf(id: string): string {
  const plain = `ametras-c-${id}`;
  if (PLAIN_ID.test(id) && plain.length <= KEY_CHARS) return plain;
  const hex = `ametras-x-${Buffer.from(id, 'utf8').toString('hex')}`;
  if (hex.length <= KEY_CHARS) return hex;
  return `ametras-h-${createHash('sha256').update(id).digest('hex')}`.slice(0, KEY_CHARS);
}
