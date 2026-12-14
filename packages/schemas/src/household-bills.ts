import { z } from 'zod';
import { CalendarDateDto, CurrencyCodeDto, Id } from './common.js';
import { MinorDto } from './budgets.js';

/**
 * Household bills (ADR-0048 §4): a bill from a biller on personal books, usually scanned. It gives the biller's next
 * bill its exact amount and due date, and is marked paid when the payment to the biller shows up.
 */
export const HOUSEHOLD_BILL_STATUSES = ['open', 'paid', 'void'] as const;
export const HouseholdBillStatus = z.enum(HOUSEHOLD_BILL_STATUSES);

/** How a bill was paid (ADR-0060). */
export const BILL_PAYMENT_METHODS = ['online', 'card', 'bank_transfer', 'check', 'cash', 'other'] as const;
export const BillPaymentMethod = z.enum(BILL_PAYMENT_METHODS);
export type BillPaymentMethod = z.infer<typeof BillPaymentMethod>;

/**
 * How a paid bill was paid (ADR-0060, FLOW-08, BIZ-27): a household bill's or a business's bill's. On a business's
 * bill, and on a household bill Montra matched, the date and amount are the payment transaction's.
 */
export const BillPaymentDto = z.object({
  paidOn: CalendarDateDto,
  amount: MinorDto,
  /** `auto`: Montra matched the payment in the books; `manual`: a person marked it paid or linked the payment. */
  source: z.enum(['auto', 'manual']),
  method: BillPaymentMethod.nullable(),
  /** The account it was paid from, when said (a household bill; a business's is its transaction's). */
  accountId: Id.nullable(),
  /** The confirmation or authorization number. */
  reference: z.string().nullable(),
  note: z.string().nullable(),
  /** The payment's receipt files (a photo or PDF each), apart from the bill's own pages (`fileIds`). */
  fileIds: z.array(Id),
  /** The payment in the books; null for a household bill marked paid until its payment comes in. */
  transactionId: Id.nullable(),
});
export type BillPaymentDto = z.infer<typeof BillPaymentDto>;

const Text = (max: number) => z.string().trim().max(max);
const PaymentFileIds = z
  .array(Id)
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, 'A file can be listed once');

/**
 * The details a person gives about a payment (ADR-0060). An omitted field stays as it was; `null` clears it. `fileIds`
 * are the payment's receipt files to keep, in order: ones it holds and new uploads (`POST …/files`); a file left out
 * goes to the Trash.
 */
export const BillPaymentDetailsFields = {
  method: BillPaymentMethod.nullable().optional(),
  reference: Text(100).nullable().optional(),
  note: Text(500).nullable().optional(),
  fileIds: PaymentFileIds.optional(),
};

export const HouseholdBillDto = z.object({
  id: Id,
  entityId: Id,
  billerId: Id,
  billerName: z.string(),
  categoryId: Id,
  memberId: Id.nullable(),
  /** `overdue` is an open bill past its due date. */
  status: z.enum(['open', 'overdue', 'paid', 'void']),
  amount: MinorDto,
  currency: CurrencyCodeDto,
  dueDate: CalendarDateDto,
  billDate: CalendarDateDto.nullable(),
  periodStart: CalendarDateDto.nullable(),
  periodEnd: CalendarDateDto.nullable(),
  fileIds: z.array(Id),
  /** The payment that settled it (also `payment.transactionId`). */
  transactionId: Id.nullable(),
  /** How it was paid, when it's paid (ADR-0060). */
  payment: BillPaymentDto.nullable(),
  warnings: z.array(z.string()),
  version: z.number().int(),
});
export type HouseholdBillDto = z.infer<typeof HouseholdBillDto>;

const PositiveMinor = MinorDto.refine((s) => BigInt(s) > 0n, 'Amount must be positive');

/**
 * Files a bill for a biller: from a scan (`scanId`: its pages and reading) or typed in. A biller on a business's books
 * files it as that business's vendor bill instead (ADR-0017); the answer says which.
 */
export const CreateHouseholdBillRequest = z.object({
  billerId: Id,
  scanId: Id.optional(),
  amount: PositiveMinor,
  dueDate: CalendarDateDto,
  billDate: CalendarDateDto.nullable().optional(),
  periodStart: CalendarDateDto.nullable().optional(),
  periodEnd: CalendarDateDto.nullable().optional(),
  memberId: Id.nullable().optional(),
});
export type CreateHouseholdBillRequest = z.output<typeof CreateHouseholdBillRequest>;

export const UpdateHouseholdBillRequest = z.object({
  amount: PositiveMinor.optional(),
  dueDate: CalendarDateDto.optional(),
  void: z.boolean().optional(),
  version: z.number().int().positive(),
});
export type UpdateHouseholdBillRequest = z.output<typeof UpdateHouseholdBillRequest>;

/**
 * PUT /household-bills/:id/payment (ADR-0060, FLOW-08): marks an open bill paid by hand, or changes how a paid one
 * was paid. No transaction is made: the bank's payment, when it comes in, is linked to the bill then. `transactionId`
 * links a payment already in the books instead (an outflow on the bill's books that no other bill holds). `amount`
 * defaults to the bill's.
 */
export const PayHouseholdBillRequest = z.object({
  paidOn: CalendarDateDto,
  amount: PositiveMinor.optional(),
  accountId: Id.nullable().optional(),
  transactionId: Id.nullable().optional(),
  ...BillPaymentDetailsFields,
  version: z.number().int().positive(),
});
export type PayHouseholdBillRequest = z.output<typeof PayHouseholdBillRequest>;

/**
 * A bill's pages fixed after it was filed (ADR-0059, VLT-15): the pages it keeps, in their new order. Only pages it
 * holds already, each once, and at least one: deleting the bill is how the last page goes. A page left out goes to the
 * Trash. The amount and dates stay as they were read.
 */
export const SetHouseholdBillPagesRequest = z.object({
  fileIds: z
    .array(Id)
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, 'A page can be listed once'),
  version: z.number().int().positive(),
});
export type SetHouseholdBillPagesRequest = z.output<typeof SetHouseholdBillPagesRequest>;

/** What filing a bill made: a household bill, or a business's vendor bill. */
export const FiledBillDto = z.object({
  kind: z.enum(['household', 'business']),
  id: Id,
  entityId: Id,
});
export type FiledBillDto = z.infer<typeof FiledBillDto>;
