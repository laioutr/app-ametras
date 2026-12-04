import { z } from 'zod/v4';
import type { CodecOptions } from './codec';

const Money = z.strictObject({ amount: z.number().int(), currency: z.string() });

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)');

const Text = z.string().trim().min(1);

const Quantity = z.number().int().positive();

const LeadTimeDays = z.number().int().nonnegative();

const addressFields = {
  /** A key of `codeMappings.salutation`. */
  salutation: Text,
  title: z.string().optional(),
  firstName: z.string(),
  lastName: Text,
  company: z.string().optional(),
  street: Text,
  postalCode: Text,
  city: Text,
  /** A key of `codeMappings.country`, such as `DE`. */
  countryCode: Text,
  phone: z.string().optional(),
};

export const HandoverBillingAddress = z.strictObject({
  ...addressFields,
  /** Joined into the head's additional notice. */
  additionalLines: z.array(z.string()).optional(),
});

// MÖVE's delivery address has no field for additional lines, so an order that carries some is refused, not shortened.
export const HandoverDeliveryAddress = z.strictObject(addressFields);

export const HandoverCustomer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing'), customerNumber: z.number().int().positive() }),
  /** Created from the billing address and the order's email address. */
  z.strictObject({ kind: z.literal('new'), guest: z.boolean(), dateOfBirth: IsoDate.optional() }),
]);

export const HandoverItem = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('listed'),
    variantId: z.string(),
    quantity: Quantity,
    price: Money,
    leadTimeDays: LeadTimeDays.optional(),
  }),
  /** A catalogue position: booked under the variant MÖVE keeps for it and described by up to nine titles. */
  z.strictObject({
    kind: z.literal('catalog'),
    variantId: z.string(),
    titles: z.array(Text).min(1).max(9),
    quantity: Quantity,
    price: Money,
    leadTimeDays: LeadTimeDays.optional(),
  }),
  /** A voucher sold with the order: a position of its variant, then issued in MÖVE under its number once the order is in. */
  z.strictObject({
    kind: z.literal('voucher'),
    variantId: z.string(),
    price: Money,
    couponNumber: z.number().int().positive(),
    pin: z.string().optional(),
    validUntil: IsoDate,
    description: z.string().optional(),
  }),
  /** A promotion or credit, booked as `discountArticle`. Its amount is negative, and `total` counts it with that sign. */
  z.strictObject({ kind: z.literal('discount'), amount: Money }),
]);

export const HandoverPayment = z.strictObject({
  /** A key of `codeMappings.meansOfPayment` and of `paymentReferences`. */
  meansOfPayment: Text,
  /** What the customer pays: the total, or with a deposit at least the deposit and at most the total. */
  amount: Money,
  transactionReference: z.string().optional(),
  deposit: z.strictObject({ amount: Money, date: IsoDate }).optional(),
  klarna: z.strictObject({ reservation: Text, paymentTerm: z.string().optional() }).optional(),
});

export const HandoverOrder = z.strictObject({
  /** The storefront's order number; it keys the handover state and is written into MÖVE with the payment. */
  externalOrderNumber: Text,
  /** When the customer placed the order, as an ISO date-time with offset. */
  placedAt: z.iso.datetime({ offset: true }),
  storeKey: z.number().int().nonnegative(),
  email: Text,
  customer: HandoverCustomer,
  customerCardNumber: z
    .string()
    .regex(/^\d{1,17}$/, 'must be up to 17 digits')
    .optional(),
  billingAddress: HandoverBillingAddress,
  /** Left out when the goods go to the billing address. */
  deliveryAddress: HandoverDeliveryAddress.optional(),
  /** The store key, as text, of the store the customer collects the order at; makes the order a pickup. */
  pickupLocationId: z.string().optional(),
  items: z.array(HandoverItem).min(1),
  /** Quantity × price of every listed and catalogue item, plus vouchers, discounts and shipping costs, in minor units. */
  total: Money,
  shipping: z.strictObject({ method: Text, costs: Money.optional() }),
  payment: HandoverPayment,
  /** A key of `codeMappings.deliveryCode`. */
  deliveryCode: Text,
  /** A key of `codeMappings.typeOfDeliveryKey`. */
  typeOfDeliveryKey: Text,
});

export type HandoverOrder = z.input<typeof HandoverOrder>;
export type ParsedHandoverOrder = z.output<typeof HandoverOrder>;
export type HandoverItem = z.output<typeof HandoverItem>;

export const HANDOVER_STEPS = ['customer', 'head', 'deliveryAddress', 'positions', 'payment', 'check', 'coupons', 'done'] as const;

/** Steps whose write MÖVE cannot tell apart from a second one, so a run that dies during them must not repeat them. */
export const IN_FLIGHT_STEPS = ['customer', 'head', 'deliveryAddress', 'payment', 'coupons'] as const;

export const HandoverState = z.strictObject({
  /** The step the next run starts at; every step before it has reached MÖVE. */
  step: z.enum(HANDOVER_STEPS),
  /** A hash of the parsed order the handover began with; a retry must carry the same order. */
  orderHash: z.string().min(1),
  /** Set while the step's write is under way; still set on resume, the write may have reached MÖVE unrecorded. */
  inFlight: z.enum(IN_FLIGHT_STEPS).optional(),
  /** The coupon, by its index among the order's vouchers, whose issue is in flight. */
  inFlightCouponIndex: z.number().int().nonnegative().optional(),
  customerNumber: z.number().int().positive().optional(),
  salesContractNumber: z.number().int().positive().optional(),
  typeOfSalesContract: z.number().int().nonnegative().optional(),
  /** Positions MÖVE refused for stock or article reasons on the last run. */
  failedPositions: z.array(z.strictObject({ positionNumber: z.number().int(), variantId: z.string(), code: z.number().int() })).optional(),
  /** Coupon numbers of sold vouchers already issued. */
  issuedCoupons: z.array(z.number().int()).optional(),
});

export type HandoverState = z.output<typeof HandoverState>;

/**
 * Where the handover keeps its progress per external order number, so a retry resumes instead of writing the order
 * twice. It offers no lock: two parallel calls for the same order both write to MÖVE, so the caller must serialise
 * handovers of one order.
 */
export interface HandoverStore {
  get(key: string): Promise<HandoverState | undefined>;
  set(key: string, state: HandoverState): Promise<void>;
}

/** The retailer settings the handover reads; the server's validated app config satisfies it. */
export interface HandoverSettings extends CodecOptions {
  readonly mandatoryFields?: Readonly<Record<string, readonly string[]>>;
  readonly codeMappings?: {
    readonly salutation?: Readonly<Record<string, string>>;
    readonly country?: Readonly<Record<string, string>>;
    readonly meansOfPayment?: Readonly<Record<string, string>>;
    readonly deliveryCode?: Readonly<Record<string, string>>;
    readonly typeOfDeliveryKey?: Readonly<Record<string, string>>;
    readonly position?: { readonly priceCode?: string; readonly planningCode?: string; readonly code1?: string };
  };
  readonly stores?: readonly { readonly key: number; readonly dispatchCode?: string; readonly dispatchNumber?: number }[];
  readonly shippingCostArticles?: Readonly<Record<string, string>>;
  readonly shippingPriceCode: string;
  readonly priceCodeByShippingMethod?: Readonly<Record<string, string>>;
  readonly discountArticle?: string;
  readonly paymentReferences?: Readonly<Record<string, { readonly prefix?: string; readonly lastChars?: number }>>;
  readonly pickupDispatch: { readonly code: string; readonly number: number };
  readonly typeOfInformation: string;
}
