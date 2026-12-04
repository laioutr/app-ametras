import type {
  InputChangeCustomer,
  InputCheckCustomerLogin,
  InputCheckMailLogin002,
  InputCreateCustomer,
  OutputCheckCustomerLogin,
  OutputCheckMailLogin002,
  OutputCreateCustomer,
} from './generated/types';

// Operations the Ametras documentation (v5.6) lists but the WSDL of the reference installation lacks.
// Each shape follows its closest WSDL sibling and is unverified against a live installation: a newer
// service version may add fields to the input and output types, which the siblings' types do not carry.
export const documentedOperations = {
  // Unverified: shaped like checkCustomerLogin.
  checkCustomerLogin002: {
    inPart: 'checkCustomerLogin002_in',
    outPart: 'checkCustomerLogin002_out',
    wrapper: 'checkCustomerLogin002',
    input: 'inputCheckCustomerLogin002',
    output: 'outputCheckCustomerLogin002',
    outputIsList: false,
    source: 'documentation',
  },
  // Unverified: shaped like checkMailLogin002.
  checkMailLogin003: {
    inPart: 'checkMailLogin003_in',
    outPart: 'checkMailLogin003_out',
    wrapper: 'checkMailLogin003',
    input: 'inputCheckMailLogin003',
    output: 'outputCheckMailLogin003',
    outputIsList: false,
    source: 'documentation',
  },
  // Unverified: shaped like createCustomer.
  createCustomer002: {
    inPart: 'createCustomer002_in',
    outPart: 'createCustomer002_out',
    wrapper: 'createCustomer002',
    input: 'inputCreateCustomer002',
    output: 'outputCreateCustomer002',
    outputIsList: false,
    source: 'documentation',
  },
  // Unverified: shaped like changeCustomer, which returns no output element.
  changeCustomer002: {
    inPart: 'changeCustomer002_in',
    outPart: 'changeCustomer002_out',
    wrapper: 'changeCustomer002',
    input: 'inputChangeCustomer002',
    outputIsList: false,
    source: 'documentation',
  },
} as const;

export type DocumentedOperation = keyof typeof documentedOperations;

// The siblings' types stand in because the documentation's field lists are not available here.
export interface DocumentedOperationTypes {
  checkCustomerLogin002: { input: InputCheckCustomerLogin; output: OutputCheckCustomerLogin };
  checkMailLogin003: { input: InputCheckMailLogin002; output: OutputCheckMailLogin002 };
  createCustomer002: { input: InputCreateCustomer; output: OutputCreateCustomer };
  changeCustomer002: { input: InputChangeCustomer; output: undefined };
}

// The runtime counterpart of the input types above, for writing requests in schema order.
export const documentedInputTypes: Record<DocumentedOperation, string> = {
  checkCustomerLogin002: 'InputCheckCustomerLogin',
  checkMailLogin003: 'InputCheckMailLogin002',
  createCustomer002: 'InputCreateCustomer',
  changeCustomer002: 'InputChangeCustomer',
};

// The runtime counterpart of the output types above, for reading responses.
export const documentedOutputTypes: Record<DocumentedOperation, string | undefined> = {
  checkCustomerLogin002: 'OutputCheckCustomerLogin',
  checkMailLogin003: 'OutputCheckMailLogin002',
  createCustomer002: 'OutputCreateCustomer',
  changeCustomer002: undefined,
};
