/** What a person typed as `DE=D, AT=A`, by its left side; a left side alone stands for nothing. */
export function pairsIn(text = ''): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const part of text.split(',')) {
    const [name = '', ...value] = part.split('=');
    if (name.trim()) pairs.set(name.trim(), value.join('=').trim());
  }
  return pairs;
}
