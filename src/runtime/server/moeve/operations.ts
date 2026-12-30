/** `int` and `text` are values; any other shape is a structure of fields, in the order MÖVE expects them. */
export type Shape = 'int' | 'text' | { readonly [field: string]: Shape };

export interface Operation {
  input: { name: string; shape: Shape };
  output: { name: string; shape: Shape };
}

/** The operations of MÖVE's shop web service this app calls. */
export const MOEVE_OPERATIONS = {
  fetchSessionId: {
    input: { name: 'inputFetchSessionId', shape: { userName: 'text' } },
    output: { name: 'outputFetchSessionId', shape: { companyId: 'int', languageKey: 'int', sessionId: 'text' } },
  },
} as const satisfies Record<string, Operation>;

type Value<S extends Shape> =
  S extends 'int' ? number
  : S extends 'text' ? string
  : { [Field in keyof S]?: S[Field] extends Shape ? Value<S[Field]> : never };

export type OperationName = keyof typeof MOEVE_OPERATIONS;
export type InputOf<Name extends OperationName> = Value<(typeof MOEVE_OPERATIONS)[Name]['input']['shape']>;
export type OutputOf<Name extends OperationName> = Value<(typeof MOEVE_OPERATIONS)[Name]['output']['shape']>;
