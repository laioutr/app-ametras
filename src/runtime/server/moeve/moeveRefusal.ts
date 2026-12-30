/** MÖVE read the request and refused it. */
export class MoeveRefusal extends Error {
  override name = 'MoeveRefusal';

  constructor(
    readonly operation: string,
    readonly codes: readonly number[],
    words: string
  ) {
    super(`MÖVE refused ${operation} with code ${codes.join(', ')}${words && `: ${words}`}`);
  }
}
