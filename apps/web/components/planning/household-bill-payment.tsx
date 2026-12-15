'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { HouseholdBillDto, PaymentCandidateDto } from '@montra/api-client';
import { canPayBillFrom } from '@montra/domain';
import { browserApi } from '@/lib/browser-api';
import { parseAmountInput } from '@/lib/money';
import { amountToInput } from '@/lib/receipts';
import { DateText, useI18n } from '../i18n';
import { Money } from '../money';
import type { useAction } from '../use-action';
import { useConfirm } from '../ui/confirm-dialog';
import { extrasInput, extrasOf, PaymentExtrasFields, type PaymentExtras } from '../bills/payment-extras';

/**
 * A household bill's payment (ADR-0060 §2): "Mark paid" on a bill due, "Payment details" on a paid one. Marking it paid
 * adds no transaction: the bank's payment is linked when it comes in, or here from the payments the books hold.
 */
export function HouseholdBillPayment({
  workspaceId,
  bill,
  accounts,
  today,
  action,
  onClose,
}: {
  workspaceId: string;
  bill: HouseholdBillDto;
  /** The books' open accounts. "Paid from" offers those bills are paid from; the rest name a payment found. */
  accounts: { id: string; name: string; kind: string }[];
  today: string;
  /** The bills list's action, so what happened shows there once this closes. */
  action: Pick<ReturnType<typeof useAction>, 'run' | 'busy' | 'setMessage'>;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { run, busy, setMessage } = action;
  const { confirm, dialog } = useConfirm();
  const p = bill.payment;
  const [paidOn, setPaidOn] = useState<string>(p?.paidOn ?? today);
  const [amount, setAmount] = useState(amountToInput(p?.amount ?? bill.amount, bill.currency));
  const [accountId, setAccountId] = useState(p?.accountId ?? '');
  const [extras, setExtras] = useState<PaymentExtras>(extrasOf(p));
  const [transactionId, setTransactionId] = useState<string | null>(bill.transactionId);
  const [candidates, setCandidates] = useState<PaymentCandidateDto[] | null>(null);
  // One saved already, or a linked payment's, stays offered whatever its type.
  const payAccounts = accounts.filter((a) => canPayBillFrom(a) || a.id === accountId);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!paidOn) return setMessage({ tone: 'bad', text: t('bill_payment.date_required') });
    const parsed = parseAmountInput(amount, bill.currency, locale, t);
    if (!parsed.ok) return setMessage({ tone: 'bad', text: parsed.error });
    if (parsed.minor <= 0n) return setMessage({ tone: 'bad', text: t('bill_payment.amount_invalid') });
    void run(
      () =>
        browserApi.payHouseholdBill(workspaceId, bill.id, {
          paidOn,
          amount: String(parsed.minor),
          accountId: accountId || null,
          transactionId,
          ...extrasInput(extras),
          version: bill.version,
        }),
      p
        ? t('bill_payment.saved', { name: bill.billerName })
        : t('bill_payment.marked', { name: bill.billerName }),
    ).then((r) => {
      if (r) onClose();
    });
  }

  async function unpay() {
    const ok = await confirm({
      title: t('bill_payment.unpaid_confirm_title'),
      body: <p>{t('bill_payment.unpaid_confirm')}</p>,
      confirmLabel: t('bill_payment.mark_unpaid'),
    });
    if (!ok) return;
    const r = await run(
      () => browserApi.unpayHouseholdBill(workspaceId, bill.id, bill.version),
      t('bill_payment.unpaid', { name: bill.billerName }),
    );
    if (r) onClose();
  }

  const linked = transactionId !== null;
  return (
    <form
      className="space-y-3 rounded-md border border-line p-3"
      aria-label={t('bill_payment.title_named', { name: bill.billerName })}
      onSubmit={save}
      data-testid="bill-payment-form"
    >
      <h3 className="text-sm font-semibold">{t('bill_payment.title_named', { name: bill.billerName })}</h3>
      {p?.source === 'auto' ? (
        <p className="text-xs text-muted">{t('bill_payment.matched_hint')}</p>
      ) : (
        !linked && <p className="text-xs text-muted">{t('bill_payment.no_transaction_hint')}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className="field-label">{t('bill_payment.paid_on')}</span>
          <input
            className="input"
            type="date"
            required
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
          />
        </label>
        <label>
          <span className="field-label">{t('bill_payment.amount', { currency: bill.currency })}</span>
          <input
            className="input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          <span className="field-label">{t('bill_payment.account')}</span>
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t('bill_payment.account_none')}</option>
            {payAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <PaymentExtrasFields
        value={extras}
        onChange={setExtras}
        disabled={busy}
        upload={(f) => browserApi.uploadHouseholdBillFile(workspaceId, f, f.name)}
        fileHref={(fileId) => browserApi.householdBillFilePath(workspaceId, bill.id, fileId)}
        onError={(text) => setMessage({ tone: 'bad', text })}
      />

      <div className="space-y-2 text-sm">
        {linked ? (
          <p className="flex flex-wrap items-center gap-3">
            <span>{t('bill_payment.linked')}</span>
            <Link href={`/w/${workspaceId}/transactions/${transactionId}`} className="underline">
              {t('bill_payment.open_payment')}
            </Link>
            {p?.source !== 'auto' && (
              <button type="button" className="underline" onClick={() => setTransactionId(null)}>
                {t('bill_payment.unlink')}
              </button>
            )}
          </p>
        ) : candidates === null ? (
          <button
            type="button"
            className="underline"
            onClick={() =>
              void browserApi
                .listHouseholdBillCandidates(workspaceId, bill.id)
                .then(setCandidates)
                .catch((err: unknown) => setMessage({ tone: 'bad', text: String(err) }))
            }
          >
            {t('bill_payment.find')}
          </button>
        ) : candidates.length === 0 ? (
          <p className="text-muted">{t('bill_payment.candidates_none')}</p>
        ) : (
          <ul className="divide-y divide-line" aria-label={t('bill_payment.find')}>
            {candidates.map((c) => (
              <li key={c.transactionId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <DateText date={c.date} /> · <Money amount={c.amount} currency={bill.currency} />
                  {c.payee ? ` · ${c.payee}` : ''}
                  {accountName.get(c.accountId) ? ` · ${accountName.get(c.accountId)}` : ''}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setTransactionId(c.transactionId);
                    setPaidOn(c.date);
                    setAmount(amountToInput(c.amount, bill.currency));
                    setAccountId(c.accountId);
                  }}
                >
                  {t('bill_payment.use_this')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn-primary" disabled={busy}>
          {p ? t('bill_payment.save') : t('bill_payment.mark_paid')}
        </button>
        <button type="button" className="btn-ghost" onClick={onClose}>
          {t('common.cancel')}
        </button>
        {p?.source === 'manual' && (
          <button
            type="button"
            className="ml-auto text-sm underline"
            disabled={busy}
            onClick={() => void unpay()}
          >
            {t('bill_payment.mark_unpaid')}
          </button>
        )}
      </div>
      {dialog}
    </form>
  );
}
