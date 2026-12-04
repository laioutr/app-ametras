import { documentedInputTypes } from './documented-operations';
import { moeveInputShapes, moeveInputTypes } from './generated/shapes';

const inputTypes: Record<string, string> = { ...moeveInputTypes, ...documentedInputTypes };

export const isMoeveOperation = (op: string): boolean => Object.hasOwn(inputTypes, op);

/** Whether `path`, field names joined by dots, names a field of the operation's input, nested structures included. */
export const isInputField = (op: string, path: string): boolean => {
  if (!isMoeveOperation(op)) return false;
  let type = inputTypes[op]!;
  for (const segment of path.split('.')) {
    const entry = moeveInputShapes[type]?.find(([name]) => name === segment);
    if (!entry) return false;
    type = entry[1].replace(/\[\]$/, '');
  }
  return true;
};
