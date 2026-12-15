/**
 * How a bill was paid (ADR-0060 §6, FLOW-08): "Mark paid" on a bill due, "Payment details" on a paid one. The day it
 * was paid, the amount, how, the confirmation or authorization number, a note and the payment's receipts (a photo
 * from the camera, or a photo or PDF from Files). How, and the account, are each one line, the most recently used
 * first, with "More" for the rest. Marking it paid makes no transaction: the bank's payment is linked
 * to the bill when it comes in. The account is one of the books' checking, savings or card accounts. A bill marked paid by
 * hand can be made unpaid again. Linking a payment by hand is on the web.
 */
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { canPayBillFrom, money, parseMoney, toDecimalString, type CurrencyCode } from '@montra/domain';
import {
  BILL_PAYMENT_METHODS,
  type AccountDto,
  type BillPaymentDto,
  type BillPaymentMethod,
  type HouseholdBillDto,
  type ReceiptFileDto,
} from '@montra/schemas';
import { todayLocal } from '../../src/features/home';
import { recentFirst } from '../../src/features/quick-add';
import { anyDuplicate, DUPLICATE_QUESTION } from '../../src/features/vault';
import { fmtDate, fmtMoney, t } from '../../src/i18n';
import { removePage } from '../../src/receipts/files';
import { useLocal } from '../../src/sync/SyncProvider';
import { useAbilities, useSession } from '../../src/session/SessionProvider';
import { DocumentCapture } from '../../src/ui/DocumentCapture';
import { NotAllowed } from '../../src/ui/NotAllowed';
import {
  Banner,
  Body,
  Button,
  Card,
  ChipLine,
  Field,
  Screen,
  Small,
  Title,
  useToast,
} from '../../src/ui/components';
import { useTheme } from '../../src/ui/theme';
import { askDuplicate } from '../../src/ui/Vault';

/** "45.00" in the bill's currency → minor units above zero, or null. */
function toMinor(text: string, currency: string): string | null {
  try {
    const m = parseMoney(text.trim(), currency as CurrencyCode).amount;
    return m > 0n ? m.toString() : null;
  } catch {
    return null;
  }
}

/** A receipt on the form: one the bill holds already, or one just uploaded. */
interface Receipt {
  fileId: string;
  name: string;
}

export default function BillPayment() {
  const th = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state: session, api } = useSession();
  const can = useAbilities();
  const ws = session.status === 'signed_in' ? session.workspace.id : '';
  const [bill, setBill] = useState<HouseholdBillDto | null>(null);
  const [paidOn, setPaidOn] = useState<string>(todayLocal());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<BillPaymentMethod | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  /** The books' accounts bills are paid from; none until they load, and the choice is left out till then. */
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  /** The payments recorded before, newest first: what was used last is offered first. */
  const [past, setPast] = useState<BillPaymentDto[]>([]);
  const history = useLocal((s) => s.listTransactions({ limit: 200 })) ?? [];
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ws || !id) return;
    Promise.all([
      api.householdBill(ws, id),
      // Only for the order of the choices, so the form opens without them too.
      api.householdBills(ws).catch((): HouseholdBillDto[] => []),
    ]).then(
      ([b, bills]) => {
        setBill(b);
        setPast(
          bills
            .flatMap((x) => (x.payment ? [x.payment] : []))
            .sort((x, y) => y.paidOn.localeCompare(x.paidOn)),
        );
        const p = b.payment;
        setPaidOn(p?.paidOn ?? todayLocal());
        setAmount(toDecimalString(money(p?.amount ?? b.amount, b.currency)));
        setMethod(p?.method ?? null);
        setAccountId(p?.accountId ?? null);
        api.accountList(ws).then(
          (list) =>
            setAccounts(
              // One recorded already stays offered, whatever its type.
              list.filter((a) => a.entityId === b.entityId && (canPayBillFrom(a) || a.id === p?.accountId)),
            ),
          () => setAccounts([]),
        );
        setReference(p?.reference ?? '');
        setNote(p?.note ?? '');
        setReceipts(
          (p?.fileIds ?? []).map((fileId, i) => ({
            fileId,
            name: t('mobile.bills.receipt_n', { n: i + 1 }),
          })),
        );
      },
      (err: Error) => setError(err.message),
    );
  }, [api, ws, id]);

  if (!can.record)
    return (
      <Screen>
        <NotAllowed />
      </Screen>
    );

  if (adding)
    return (
      <Screen testID="bill-payment-camera">
        <DocumentCapture
          scanLabel={t('mobile.bills.receipt_scan')}
          scanHint={t('mobile.bills.receipt_hint')}
          cameraHint={t('mobile.bills.receipt_hint')}
          autoStart={false}
          busy={busy}
          onPages={async (pages) => {
            setBusy(true);
            setError(null);
            try {
              const uploads: ReceiptFileDto[] = [];
              for (const p of pages)
                uploads.push(await api.uploadBillFile(ws, { uri: p.uri, name: p.name, type: p.type }));
              await Promise.all(pages.filter((p) => p.shot).map((p) => removePage(p.uri)));
              // ADR-0054: a file Montra already holds. Asked, as on the web; no adds nothing.
              if (anyDuplicate(uploads) && !(await askDuplicate())) {
                setError(t(DUPLICATE_QUESTION.cancelled));
              } else {
                setReceipts((list) => [
                  ...list,
                  ...uploads.map((u, i) => ({
                    fileId: u.fileId,
                    name: t('mobile.bills.receipt_n', { n: list.length + i + 1 }),
                  })),
                ]);
              }
              setAdding(false);
            } catch (err) {
              // Shown on the form: the receipts already on it stay.
              setError((err as Error).message);
              setAdding(false);
            } finally {
              setBusy(false);
            }
          }}
        />
        <Button kind="secondary" label={t('common.cancel')} onPress={() => setAdding(false)} />
      </Screen>
    );

  if (!bill)
    return (
      <Screen testID="bill-payment">
        {error ? <Banner tone="danger" text={error} /> : <Body muted>{t('mobile.starting')}</Body>}
      </Screen>
    );

  const methods = recentFirst(
    past.map((p) => p.method),
    BILL_PAYMENT_METHODS,
  );
  // The accounts bills were paid from, then those used by the phone's transactions, then the rest.
  const accountIds = recentFirst(
    [...past.map((p) => p.accountId), ...history.map((h) => h.accountId)],
    accounts.map((a) => a.id),
  );
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const minor = toMinor(amount, bill.currency);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(paidOn.trim());
  const paid = bill.status === 'paid';

  const save = async () => {
    if (!minor || !dateOk) return;
    setBusy(true);
    setError(null);
    try {
      await api.payHouseholdBill(ws, bill.id, {
        paidOn: paidOn.trim() as HouseholdBillDto['dueDate'],
        amount: minor,
        method,
        ...(accounts.length > 0 ? { accountId } : {}),
        reference: reference.trim() || null,
        note: note.trim() || null,
        fileIds: receipts.map((r) => r.fileId),
        version: bill.version,
      });
      toast.show(
        t(paid ? 'mobile.bills.payment_saved' : 'mobile.bills.marked_paid', { name: bill.billerName }),
      );
      router.back();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const unpay = () =>
    Alert.alert(t('mobile.bills.unpay_title'), t('mobile.bills.unpay_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.bills.unpay_confirm'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          setError(null);
          api.unpayHouseholdBill(ws, bill.id, bill.version).then(
            () => {
              setBusy(false);
              toast.show(t('mobile.bills.unpaid', { name: bill.billerName }));
              router.back();
            },
            (err: Error) => {
              setBusy(false);
              setError(err.message);
            },
          );
        },
      },
    ]);

  return (
    <Screen testID="bill-payment">
      <Title>{t(paid ? 'mobile.bills.payment_details' : 'mobile.bills.mark_paid')}</Title>
      <Card>
        <Body style={{ fontWeight: '600' }}>{bill.billerName}</Body>
        <Small>
          {`${fmtMoney(bill.amount, bill.currency)} · ${t('mobile.bills.due_on', { date: fmtDate(bill.dueDate) })}`}
        </Small>
      </Card>
      {error ? <Banner tone="danger" text={error} /> : null}
      <Field
        label={t('mobile.bills.paid_on')}
        placeholder="YYYY-MM-DD"
        value={paidOn}
        onChangeText={setPaidOn}
        testID="bill-paid-on"
      />
      <Field
        label={t('mobile.bills.amount_paid', { currency: bill.currency })}
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={setAmount}
        testID="bill-paid-amount"
      />
      <Small>{t('mobile.bills.method')}</Small>
      <ChipLine<BillPaymentMethod>
        label={t('mobile.bills.method')}
        options={methods.map((m) => ({ value: m, label: t(`mobile.bills.method_${m}`) }))}
        value={method ?? ''}
        onChange={(m) => setMethod(m || null)}
        testID="bill-method"
      />
      {accounts.length > 0 ? (
        <>
          <Small>{t('mobile.bills.paid_from')}</Small>
          <ChipLine<string>
            label={t('mobile.bills.paid_from')}
            options={accountIds.map((a) => ({ value: a, label: accountName.get(a) ?? '' }))}
            value={accountId ?? ''}
            onChange={(v) => setAccountId(v || null)}
            testID="bill-paid-from"
          />
        </>
      ) : null}
      <Field
        label={t('mobile.bills.reference')}
        autoCapitalize="characters"
        value={reference}
        onChangeText={setReference}
        testID="bill-reference"
      />
      <Field label={t('mobile.bills.note')} value={note} onChangeText={setNote} testID="bill-note" />
      <Small>{t('mobile.bills.receipts')}</Small>
      <View style={{ gap: th.space(2) }} testID="bill-receipts">
        {receipts.map((r, i) => (
          <View key={r.fileId} style={{ flexDirection: 'row', alignItems: 'center', gap: th.space(2) }}>
            <View style={{ flex: 1 }}>
              <Body>{r.name}</Body>
            </View>
            <Button
              kind="danger"
              label={t('mobile.bills.receipt_remove', { n: i + 1 })}
              disabled={busy}
              onPress={() => setReceipts((list) => list.filter((x) => x.fileId !== r.fileId))}
              testID="bill-receipt-remove"
            />
          </View>
        ))}
        <Button
          kind="secondary"
          label={t('mobile.bills.receipt_add')}
          disabled={busy || receipts.length >= 20}
          onPress={() => setAdding(true)}
          testID="bill-receipt-add"
        />
      </View>
      <Small>{t('mobile.bills.no_transaction')}</Small>
      <Button
        label={t(paid ? 'mobile.bills.save_payment' : 'mobile.bills.mark_paid')}
        busy={busy}
        disabled={!minor || !dateOk}
        onPress={() => void save()}
        testID="bill-payment-save"
      />
      {paid && bill.payment?.source === 'manual' ? (
        <Button
          kind="danger"
          label={t('mobile.bills.unpay')}
          disabled={busy}
          onPress={unpay}
          testID="bill-unpay"
        />
      ) : null}
    </Screen>
  );
}
