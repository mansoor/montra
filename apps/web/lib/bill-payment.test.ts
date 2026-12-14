import { describe, expect, it } from 'vitest';
import type { BillPaymentDto } from '@montra/api-client';
import { extrasInput, extrasOf } from './bill-payment';

const paid: BillPaymentDto = {
  paidOn: '2026-12-10' as BillPaymentDto['paidOn'],
  amount: '4500',
  source: 'manual',
  method: 'check',
  accountId: null,
  reference: 'CHK 1042',
  note: null,
  fileIds: ['f-1', 'f-2'],
  transactionId: null,
};

describe('a bill payment’s details on the form (ADR-0060)', () => {
  it('starts empty for a bill not paid, and from the payment for a paid one', () => {
    expect(extrasOf(null)).toEqual({ method: '', reference: '', note: '', files: [] });
    expect(extrasOf(paid)).toEqual({
      method: 'check',
      reference: 'CHK 1042',
      note: '',
      files: [
        { fileId: 'f-1', name: null },
        { fileId: 'f-2', name: null },
      ],
    });
  });

  it('sends empty text as cleared, trimmed text as is, and the files kept in order', () => {
    const form = extrasOf(paid);
    expect(
      extrasInput({
        ...form,
        method: '',
        reference: '  ',
        note: ' paid at the counter ',
        files: [form.files[1]!, { fileId: 'f-new', name: 'receipt.jpg' }],
      }),
    ).toEqual({ method: null, reference: null, note: 'paid at the counter', fileIds: ['f-2', 'f-new'] });
  });
});
