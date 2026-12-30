/** `int` and `text` are values, `[shape]` is a list; any other shape is a structure of fields, in the order MÖVE expects them. */
export type Shape = 'int' | 'text' | readonly [Shape] | { readonly [field: string]: Shape };

export interface Operation {
  input: { name: string; shape: Shape };
  output?: { name: string; shape: Shape };
  /** The part its answer comes in, where it is not `<name>_out`. */
  answerPart?: string;
  /** It changes MÖVE and carries a buyer's data, so its refusals are told by their codes alone. */
  isWrite?: true;
}

const CONTRACT = { numberOfSalesContract: 'int', typeOfSalesContract: 'int' } as const;

/** The operations of MÖVE's shop web service this app calls. */
export const MOEVE_OPERATIONS = {
  fetchSessionId: {
    input: { name: 'inputFetchSessionId', shape: { userName: 'text' } },
    output: { name: 'outputFetchSessionId', shape: { companyId: 'int', languageKey: 'int', sessionId: 'text' } },
  },
  createCustomer: {
    isWrite: true,
    input: {
      name: 'inputCreateCustomer',
      shape: {
        customer: {
          additionalNameOfCustomer: 'text',
          countryCode: 'text',
          dateOfBirth: 'int',
          EMail: 'text',
          nameOfPlace: 'text',
          postCode: 'text',
          prenameOfCustomer: 'text',
          salutationCode: 'int',
          street: 'text',
          surnameOfCustomer: 'text',
        },
        dummy: 'text',
        storeKey: 'int',
      },
    },
    output: { name: 'outputCreateCustomer', shape: { numberOfCustomer: 'int' } },
  },
  createSalesContractHeadExt01002: {
    isWrite: true,
    input: {
      name: 'inputCreateSalesContractHeadExt01002',
      shape: {
        additionalNameOfInvoice: 'text',
        additionalNotice: 'text',
        beginningDate: 'int',
        categoryOfPersons: 'int',
        codeOfPlaceOfDispatch: 'text',
        countryCode: 'text',
        customerCardNumber: 'int',
        dateOfBirth: 'int',
        dateOfSalesContract: 'int',
        deliveryCode: 'text',
        deliveryDate: 'int',
        emailAddress: 'text',
        endDate: 'int',
        invoiceAmount: 'text',
        languageKey: 'int',
        nameOfPlace: 'text',
        numberOfCustomer: 'int',
        numberOfPlaceOfDispatch: 'int',
        numberOfPreviousSalesContract: 'int',
        numberOfSalesContract: 'int',
        postCode: 'text',
        prenameOfInvoice: 'text',
        salutationCode: 'int',
        storeKey: 'int',
        street: 'text',
        surnameOfInvoice: 'text',
        timeOfSalesContract: 'int',
        typeOfInformation: 'text',
        typeOfPreviousSalesContract: 'int',
        typeOfSalesContract: 'int',
        venderNumber: 'int',
      },
    },
    output: { name: 'outputCreateSalesContractHeadExt01002', shape: CONTRACT },
  },
  createAddressOfDelivery: {
    isWrite: true,
    answerPart: 'createAddressOfDelivery',
    input: {
      name: 'inputCreateAddressOfDelivery',
      shape: {
        additionalNameOfDelivery: 'text',
        countryCode: 'text',
        emailAddress: 'text',
        nameOfPlace: 'text',
        numberOfSalesContract: 'int',
        postCode: 'text',
        prenameOfDelivery: 'text',
        salutationCode: 'int',
        storeKey: 'int',
        street: 'text',
        surnameOfDelivery: 'text',
        typeOfSalesContract: 'int',
      },
    },
    output: { name: 'outputCreateAddressOfDelivery', shape: { success: 'text' } },
  },
  createSalesContractPositionExt01: {
    isWrite: true,
    input: {
      name: 'inputCreateSalesContractPositionExt01',
      shape: {
        code1: 'text',
        deliveryDateOfContractOfSale: 'int',
        itemNumber: 'int',
        itemVersion: 'int',
        numberOfCustomer: 'int',
        numberOfSalesContract: 'int',
        numberOfSupplyOrder: 'int',
        placeOfDebitNumber: 'int',
        planningCode: 'text',
        positionNumber: 'int',
        positionsSequenceNumber: 'int',
        priceCode: 'text',
        quantity: 'text',
        storeKey: 'int',
        typeOfDeliveryKey: 'int',
        typeOfSalesContract: 'int',
        unitPrice: 'text',
      },
    },
  },
  setMeansOfPayment: {
    isWrite: true,
    input: {
      name: 'inputSetMeansOfPayment',
      shape: {
        additionalInformation: 'text',
        amount: 'text',
        dummy: 'text',
        meansOfPayment: 'text',
        numberOfCustomer: 'int',
        numberOfSalesContract: 'int',
        storeKey: 'int',
      },
    },
  },
  fetchTenPositionsOfSalesContract002: {
    input: { name: 'inputFetchTenPositionsOfSalesContract002', shape: { numberOfCustomer: 'int', ...CONTRACT } },
    output: {
      name: 'outputFetchTenPositionsOfSalesContract002List',
      shape: {
        componentNumber: 'int',
        dateOfDispatch: 'int',
        dateOfGoodsReturnedFromCustomer: 'int',
        itemNumber: 'int',
        itemVersion: 'int',
        outputStruct: [{ trackingNumber1: 'text', trackingNumber2: 'text' }],
        positionNumber: 'int',
        quantity: 'text',
        status: 'text',
      },
    },
  },
  fetchItemStores: {
    input: { name: 'inputFetchItemStores', shape: { inputStruct: [{ itemNumber: 'int', itemVersion: 'int', storeKey: 'int' }] } },
    output: {
      name: 'outputFetchItemStores',
      shape: {
        itemNumber: 'int',
        itemVersion: 'int',
        outputStruct: [{ availableStock: 'text', numberOfStorehouseLocation: 'int', storehouseLocationCode: 'text' }],
        storeKey: 'int',
      },
    },
  },
  checkSalesContractHead: { isWrite: true, input: { name: 'inputCheckSalesContractHead', shape: CONTRACT } },
} as const satisfies Record<string, Operation>;

type Value<S extends Shape> =
  S extends 'int' ? number
  : S extends 'text' ? string
  : S extends readonly [infer Element extends Shape] ? Value<Element>[]
  : { -readonly [Field in keyof S]?: S[Field] extends Shape ? Value<S[Field]> : never };

export type OperationName = keyof typeof MOEVE_OPERATIONS;
export type InputOf<Name extends OperationName> = Value<(typeof MOEVE_OPERATIONS)[Name]['input']['shape']>;
export type OutputOf<Name extends OperationName> =
  (typeof MOEVE_OPERATIONS)[Name] extends { output: { shape: infer S extends Shape } } ? Value<S> : never;
