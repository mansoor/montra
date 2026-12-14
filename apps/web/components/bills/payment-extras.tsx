'use client';

import { useId, useRef, useState } from 'react';
import { BILL_PAYMENT_METHODS } from '@montra/schemas';
import { anyDuplicate } from '@/lib/missing-files';
import { photoForUpload } from '@/lib/photo-upload';
import { receiptFileProblem, RECEIPT_ACCEPT } from '@/lib/receipts';
import { useI18n } from '../i18n';
import { useConfirm } from '../ui/confirm-dialog';
import type { PaymentExtras } from '@/lib/bill-payment';

export { extrasInput, extrasOf, type PaymentExtras } from '@/lib/bill-payment';

/** The method, confirmation number, note and receipt files of a bill's payment (ADR-0060). */
export function PaymentExtrasFields({
  value,
  onChange,
  upload,
  fileHref,
  disabled,
  onError,
}: {
  value: PaymentExtras;
  onChange: (next: PaymentExtras) => void;
  /** Uploads one receipt file (photo or PDF) for this bill's books. */
  upload: (file: File) => Promise<{ fileId: string; duplicateOf?: unknown }>;
  /** Where a saved receipt opens. */
  fileHref: (fileId: string) => string;
  disabled?: boolean;
  onError: (text: string) => void;
}) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function add(picked: FileList | null) {
    if (!picked?.length) return;
    const files = [...picked];
    for (const f of files) {
      const problem = receiptFileProblem(f, t);
      if (problem) return onError(problem);
    }
    setUploading(true);
    try {
      const added: PaymentExtras['files'] = [];
      for (const f of files) {
        const photo = await photoForUpload(f);
        const up = await upload(photo);
        // The same file is already in Montra, or kept in the vault (ADR-0054): the person decides.
        if (
          anyDuplicate([{ duplicateOf: up.duplicateOf ?? null }]) &&
          !(await confirm({
            title: t('files.duplicate_title'),
            body: <p>{t('files.duplicate_confirm')}</p>,
            confirmLabel: t('files.duplicate_use'),
          }))
        )
          continue;
        added.push({ fileId: up.fileId, name: f.name });
      }
      onChange({ ...value, files: [...value.files, ...added] });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  }

  const fileName = (f: PaymentExtras['files'][number], i: number) =>
    f.name ?? t('bill_payment.receipt_n', { n: i + 1 });

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label>
        <span className="field-label">{t('bill_payment.method')}</span>
        <select
          className="input"
          value={value.method}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, method: e.target.value as PaymentExtras['method'] })}
        >
          <option value="">{t('bill_payment.method_none')}</option>
          {BILL_PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`bill_payment.method_${m}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="field-label">{t('bill_payment.reference')}</span>
        <input
          className="input"
          value={value.reference}
          maxLength={100}
          autoComplete="off"
          disabled={disabled}
          onChange={(e) => onChange({ ...value, reference: e.target.value })}
        />
      </label>
      <label className="sm:col-span-2">
        <span className="field-label">{t('bill_payment.note')}</span>
        <input
          className="input"
          value={value.note}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
        />
      </label>
      <div className="sm:col-span-2" role="group" aria-labelledby={`${id}-receipts`}>
        <p id={`${id}-receipts`} className="field-label">
          {t('bill_payment.receipts')}
        </p>
        {value.files.length > 0 && (
          <ul className="mb-2 space-y-1 text-sm" data-testid="payment-receipts">
            {value.files.map((f, i) => (
              <li key={f.fileId} className="flex flex-wrap items-center gap-3">
                {f.name === null ? (
                  <a className="underline" href={fileHref(f.fileId)} target="_blank" rel="noreferrer">
                    {fileName(f, i)}
                  </a>
                ) : (
                  <span>{fileName(f, i)}</span>
                )}
                <button
                  type="button"
                  className="text-sm underline"
                  disabled={disabled}
                  aria-label={t('bill_payment.remove_receipt', { name: fileName(f, i) })}
                  onClick={() =>
                    onChange({ ...value, files: value.files.filter((x) => x.fileId !== f.fileId) })
                  }
                >
                  {t('bill_payment.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          className="sr-only"
          accept={RECEIPT_ACCEPT}
          multiple
          disabled={disabled || uploading}
          onChange={(e) => void add(e.target.files)}
          data-testid="payment-receipt-input"
        />
        <label htmlFor={`${id}-file`} className="btn-secondary cursor-pointer">
          {uploading ? t('bill_payment.uploading') : t('bill_payment.add_receipt')}
        </label>
      </div>
      {dialog}
    </div>
  );
}
