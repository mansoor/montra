/**
 * Quick add in ≤ 3 taps (TXN-01, 08 §3): amount (keypad) → payee (suggested from local history) → confirm with a
 * suggested category. Pure model; Capture screen renders it. Amounts never touch floating point (NFR-09).
 */
import type { CreateTransactionRequest } from '@montra/schemas';
import type { LocalTransaction } from '@montra/sync';

export type CaptureStep = 'amount' | 'payee' | 'confirm' | 'sentence';

/**
 * Where Back goes: one step, the way the user came (keypad → payee → confirm, or sentence → confirm). Null on the
 * amount step, the start: there Back leaves the screen as usual.
 */
export function previousStep(step: CaptureStep, via: 'keypad' | 'sentence'): CaptureStep | null {
  if (step === 'confirm') return via === 'sentence' ? 'sentence' : 'payee';
  if (step === 'payee' || step === 'sentence') return 'amount';
  return null;
}

/**
 * The accounts quick add shows in its one row: the most recently used first (by the transactions on the phone), then
 * any never used, up to `n`. The selected account is always shown: chosen from the full list, it takes the last place,
 * so the others don't move under your finger.
 */
export function recentAccountIds(
  history: readonly { accountId: string | null }[],
  accountIds: readonly string[],
  selected: string,
  n = 3,
): string[] {
  const known = new Set(accountIds);
  const order: string[] = [];
  for (const id of [...history.map((t) => t.accountId), ...accountIds])
    if (id && known.has(id) && !order.includes(id)) order.push(id);
  const shown = order.slice(0, n);
  return selected && known.has(selected) && !shown.includes(selected)
    ? [...shown.slice(0, n - 1), selected]
    : shown;
}

/** Every choice once, the most recently used first, then the rest in their own order. */
export function recentFirst<T extends string>(recent: readonly (T | null)[], all: readonly T[]): T[] {
  const known = new Set(all);
  return [...new Set([...recent.filter((v): v is T => v !== null && known.has(v)), ...all])];
}

/** After saving, offer to photograph the receipt (TXN-08): for spending only; income rarely has one. */
export const offersReceipt = (direction: 'expense' | 'income'): boolean => direction === 'expense';

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | 'back' | 'clear';

const MAX_DIGITS = 12;

/** Cash-register entry: digits fill from the right, so "1850" is 18.50 in a 2-decimal currency. */
export function pressKey(digits: string, key: KeypadKey): string {
  if (key === 'clear') return '';
  if (key === 'back') return digits.slice(0, -1);
  const next = (digits + key).replace(/^0+/, '');
  return next.length > MAX_DIGITS ? digits : next;
}

export const digitsToMinor = (digits: string): bigint => (digits ? BigInt(digits) : 0n);

/** "1850", 2 → "18.50"; "5", 2 → "0.05"; exponent 0 → "1850". */
export function digitsToDisplay(digits: string, exponent: number): string {
  const d = (digits || '0').padStart(exponent + 1, '0');
  if (exponent === 0) return d;
  const whole = d.slice(0, -exponent).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${whole}.${d.slice(-exponent)}`;
}

export interface PayeeSuggestion {
  payee: string;
  count: number;
  lastDate: string;
  categoryId: string | null;
}

/**
 * Payees from local history ranked by use, then recency; `query` filters by prefix first, then substring.
 * Each carries the category last used with that payee (the offline fallback for the confirm step).
 */
export function payeeSuggestions(
  history: readonly LocalTransaction[],
  query: string,
  limit = 6,
): PayeeSuggestion[] {
  const byKey = new Map<string, PayeeSuggestion>();
  for (const t of history) {
    const name = (t.merchantName ?? t.payee ?? '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const s = byKey.get(key) ?? { payee: name, count: 0, lastDate: '', categoryId: null };
    s.count++;
    if (t.date >= s.lastDate) {
      s.lastDate = t.date;
      if (t.categoryId) s.categoryId = t.categoryId;
    } else if (!s.categoryId && t.categoryId) s.categoryId = t.categoryId;
    byKey.set(key, s);
  }
  const q = query.trim().toLowerCase();
  const all = [...byKey.values()].filter((s) => !q || s.payee.toLowerCase().includes(q));
  const rank = (s: PayeeSuggestion) => (q && s.payee.toLowerCase().startsWith(q) ? 0 : 1);
  return all
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        b.count - a.count ||
        (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0),
    )
    .slice(0, limit);
}

export interface QuickAddInput {
  accountId: string;
  currency: string;
  digits: string;
  direction: 'expense' | 'income';
  payee: string;
  categoryId: string | null;
  date: string;
  memo?: string;
}

/** The create request the outbox sends; with no category the pipeline categorizes it server-side. */
export function buildCreateRequest(i: QuickAddInput): CreateTransactionRequest {
  const minor = digitsToMinor(i.digits);
  if (minor <= 0n) throw new Error('Enter an amount');
  if (!i.accountId) throw new Error('Choose an account');
  const signed = i.direction === 'expense' ? -minor : minor;
  return {
    date: i.date,
    accountId: i.accountId,
    amount: { amount: signed.toString(), currency: i.currency },
    payee: i.payee.trim() || undefined,
    ...(i.categoryId ? { categoryId: i.categoryId } : {}),
    ...(i.memo ? { memo: i.memo } : {}),
  } as CreateTransactionRequest;
}
