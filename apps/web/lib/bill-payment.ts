import type { BillPaymentDto, BillPaymentMethod } from '@montra/api-client';

/**
 * How a bill was paid, beyond its date and amount (ADR-0060): the method, the confirmation or authorization number, a
 * note and the payment's receipt files. Shared by a household bill's "Mark paid" and a business's bill's payment.
 */
export interface PaymentExtras {
  method: BillPaymentMethod | '';
  reference: string;
  note: string;
  /** In order. `name` is set for a file picked here and not saved yet; saved files have only their id. */
  files: { fileId: string; name: string | null }[];
}

export const extrasOf = (p: BillPaymentDto | null | undefined): PaymentExtras => ({
  method: p?.method ?? '',
  reference: p?.reference ?? '',
  note: p?.note ?? '',
  files: (p?.fileIds ?? []).map((fileId) => ({ fileId, name: null })),
});

/** What the API takes: empty text clears a field; the files the payment keeps, in order. */
export const extrasInput = (x: PaymentExtras) => ({
  method: x.method || null,
  reference: x.reference.trim() || null,
  note: x.note.trim() || null,
  fileIds: x.files.map((f) => f.fileId),
});
