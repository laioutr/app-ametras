/** A MÖVE article: its number and its version. */
export interface Article {
  itemNumber: number;
  itemVersion: number;
}

/** An article written as `0001234-01`; undefined for anything else. */
export function articleOf(text: string): Article | undefined {
  const [, number, version] = /^(\d{7})-(\d{2})$/.exec(text.trim()) ?? [];
  return number && version ? { itemNumber: Number(number), itemVersion: Number(version) } : undefined;
}
