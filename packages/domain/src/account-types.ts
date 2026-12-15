/**
 * What makes each account type different (ADR-0023). Forms, pages and the server read this rather than keeping their
 * own lists of kinds, so a new behaviour for a type is one change here.
 */
import {
  addDays,
  compareDates,
  diffDays,
  endOfMonth,
  startOfMonth,
  type CalendarDate,
} from './calendar-date.js';

/** What you have first, then what you owe, most everyday first. */
export const ACCOUNT_KINDS = [
  'checking',
  'savings',
  'cash',
  'investment',
  'asset',
  'credit_card',
  'line_of_credit',
  'loan',
  'mortgage',
  'liability',
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** Optional facts an account of this type can hold. */
export type AccountDetail =
  | 'creditLimit'
  | 'interestRate'
  | 'minPayment'
  | 'lowBalance'
  /** What it cost and when: a home or a car (ADR-0027). */
  | 'purchase'
  /** When an informal debt is due. */
  | 'dueDate';

export interface AccountProfile {
  side: 'asset' | 'liability';
  /** How the balance is described. */
  balanceWord: 'balance' | 'value' | 'owed';
  /** Who holds the account, which names the field. Null when nobody does, so the form doesn't ask. */
  holder: 'bank' | 'issuer' | 'lender' | 'provider' | 'creditor' | null;
  /** Whether it has an account or card number worth recognizing it by. */
  hasNumber: boolean;
  details: readonly AccountDetail[];
  /** On the forecast: cash can go low, a card can reach its limit. Null when it isn't forecast. */
  forecast: 'cash' | 'card' | null;
  /** What money moving into it counts as on the cash-flow chart. */
  moneyFlow: 'savings' | 'debt' | null;
  /** Whether it can follow a repayment schedule. */
  schedule: boolean;
  /** Whether adding one offers full payment tracking: a fixed term, repaid in level payments. */
  installment: boolean;
  /** Whether it's billed by monthly statement, with a due date: cards and lines of credit (ADR-0026). */
  statement: boolean;
  /** Whether it has statements to import and reconcile. Cash doesn't (ADR-0027). */
  imports: boolean;
  /**
   * Whether purchases are paid from it, so expense forms offer it: quick add, receipts, bills. Investments and
   * retirement plans, property, loans and mortgages aren't; money reaches them by transfer.
   */
  spending: boolean;
}

const CASH_DETAILS: readonly AccountDetail[] = ['lowBalance'];
const DEBT_DETAILS: readonly AccountDetail[] = ['interestRate', 'minPayment'];
const REVOLVING_DETAILS: readonly AccountDetail[] = ['creditLimit', 'interestRate', 'minPayment'];

const bank = {
  side: 'asset',
  balanceWord: 'balance',
  holder: 'bank',
  hasNumber: true,
  details: CASH_DETAILS,
  forecast: 'cash',
  moneyFlow: null,
  schedule: false,
  installment: false,
  statement: false,
  imports: true,
  spending: true,
} as const;

const debt = {
  side: 'liability',
  balanceWord: 'owed',
  holder: 'lender',
  hasNumber: true,
  details: DEBT_DETAILS,
  forecast: null,
  moneyFlow: 'debt',
  schedule: true,
  installment: true,
  statement: false,
  imports: true,
  spending: false,
} as const;

export const ACCOUNT_PROFILES: Readonly<Record<AccountKind, AccountProfile>> = {
  checking: bank,
  savings: { ...bank, moneyFlow: 'savings', details: ['interestRate', 'lowBalance'] },
  cash: { ...bank, holder: null, hasNumber: false, imports: false },
  investment: {
    ...bank,
    balanceWord: 'value',
    holder: 'provider',
    details: [],
    forecast: null,
    moneyFlow: 'savings',
    spending: false,
  },
  asset: {
    ...bank,
    balanceWord: 'value',
    holder: null,
    hasNumber: false,
    details: ['purchase'],
    forecast: null,
    imports: false,
    spending: false,
  },
  credit_card: {
    ...debt,
    holder: 'issuer',
    details: REVOLVING_DETAILS,
    forecast: 'card',
    moneyFlow: null,
    schedule: false,
    installment: false,
    statement: true,
    spending: true,
  },
  // Revolving like a card: forecast down to its limit, billed by statement. Rental loans could already hold a schedule on one.
  line_of_credit: {
    ...debt,
    details: REVOLVING_DETAILS,
    installment: false,
    statement: true,
    forecast: 'card',
    spending: true,
  },
  loan: debt,
  mortgage: debt,
  liability: {
    ...debt,
    holder: 'creditor',
    details: ['dueDate'],
    hasNumber: false,
    imports: false,
    moneyFlow: null,
    schedule: false,
    installment: false,
    // An IOU: someone else paid, and you owe them.
    spending: true,
  },
};

/** The type of a stored kind. The database only allows the kinds above. */
export const accountProfile = (kind: string): AccountProfile => ACCOUNT_PROFILES[kind as AccountKind];

/** Whether expense forms offer this account: not a retirement plan, an investment, property or a loan. */
export const canSpendFrom = (account: { kind: string; archived?: boolean }): boolean =>
  !account.archived && accountProfile(account.kind).spending;

/** What bills are paid from (owner, 2026-12-15): not cash, a line of credit, an investment, property or a loan. */
const BILL_ACCOUNT_KINDS: readonly string[] = ['checking', 'savings', 'credit_card'] satisfies AccountKind[];

/** Whether a bill's "Paid from" offers this account (ADR-0060). Narrower than `canSpendFrom`. */
export const canPayBillFrom = (account: { kind: string; archived?: boolean }): boolean =>
  !account.archived && BILL_ACCOUNT_KINDS.includes(account.kind);

/**
 * The account a receipt was most likely paid from: the card or account whose last four digits the receipt shows, else
 * the most recently used, else the first. Null when there's none.
 */
export function receiptAccountId(
  accounts: readonly { id: string; last4?: string | null }[],
  cardLast4: string | null | undefined,
  recentIds: readonly (string | null)[] = [],
): string | null {
  const byDigits = cardLast4 ? accounts.find((a) => a.last4 === cardLast4) : undefined;
  if (byDigits) return byDigits.id;
  const ids = new Set(accounts.map((a) => a.id));
  return recentIds.find((id): id is string => id !== null && ids.has(id)) ?? accounts[0]?.id ?? null;
}

/** Every kind with this trait. */
export const kindsWhere = (test: (t: AccountProfile) => boolean): AccountKind[] =>
  ACCOUNT_KINDS.filter((k) => test(ACCOUNT_PROFILES[k]));

/**
 * "19.99" to 1999 basis points. Parsed as text, because 19.99 * 100 in floating point is 1998.9999…, which truncates to
 * 19.98%. Returns null for anything that isn't a percentage from 0 to 100 with at most two decimals.
 */
export function percentToBps(input: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

/** 1999 to "19.99". */
export const bpsToPercent = (bps: number): string =>
  `${String((bps - (bps % 100)) / 100)}.${String(bps % 100).padStart(2, '0')}`;

// ----- Interest rates to a ten-thousandth of a percent (ADR-0024 "Rate precision", migration 0096) -----------------

/** Parts per million in one percent: 1 ppm = 0.0001%, so 5.625% = 56,250 ppm. */
export const PPM_PER_PERCENT = 10_000;

/**
 * "5.625" to 56250 parts per million of the yearly rate. Parsed as text, never through a float. Returns null for anything that
 * isn't a percentage from 0 to `maxPercent` (100 by default) with at most four decimals.
 */
export function percentToPpm(input: string, maxPercent = 100): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,4}))?$/.exec(input.trim());
  if (!m) return null;
  const ppm = Number(m[1]) * PPM_PER_PERCENT + Number((m[2] ?? '').padEnd(4, '0'));
  return ppm <= maxPercent * PPM_PER_PERCENT ? ppm : null;
}

/** 56250 to "5.625", 75600 to "7.56", 60000 to "6": as many decimals as the rate has, up to four. */
export function ppmToPercent(ppm: number): string {
  const whole = String((ppm - (ppm % PPM_PER_PERCENT)) / PPM_PER_PERCENT);
  const frac = String(ppm % PPM_PER_PERCENT)
    .padStart(4, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/** Whole basis points to ppm: 756 to 75600. */
export const bpsToPpm = (bps: number): number => bps * 100;

/** ppm to whole basis points, half up, for the older bps columns and clients: 56250 to 563. */
export const ppmToBps = (ppm: number): number => (ppm + 50 - ((ppm + 50) % 100)) / 100;

/** The rate in ppm from a row or DTO that may only have bps (written by older code). Null when neither is set. */
export const ratePpmOf = (ppm: number | null | undefined, bps: number | null | undefined): number | null =>
  ppm ?? (bps === null || bps === undefined ? null : bpsToPpm(bps));

export const BALANCE_RANGES = ['3m', '6m', '1y', 'all'] as const;
export type BalanceRange = (typeof BALANCE_RANGES)[number];

const RANGE_DAYS: Readonly<Record<Exclude<BalanceRange, 'all'>, number>> = { '3m': 91, '6m': 182, '1y': 365 };

/** The first day a range covers. It never starts before the account has any history, which would draw a false zero. */
export function balanceRangeStart(
  range: BalanceRange,
  today: CalendarDate,
  firstActivity: CalendarDate,
): CalendarDate {
  if (range === 'all') return firstActivity;
  const start = addDays(today, -RANGE_DAYS[range]);
  return compareDates(start, firstActivity) < 0 ? firstActivity : start;
}

/**
 * The days to plot between two dates, always including both ends: every day for a few months, every week for a couple of
 * years, then month ends, so a long-lived account stays a few hundred points at most.
 */
export function balanceHistoryDates(from: CalendarDate, to: CalendarDate): CalendarDate[] {
  if (compareDates(from, to) > 0) return [];
  const span = diffDays(to, from);
  const out: CalendarDate[] = [];
  if (span <= 100) {
    for (let d = from; compareDates(d, to) <= 0; d = addDays(d, 1)) out.push(d);
    return out;
  }
  if (span <= 800) {
    for (let d = from; compareDates(d, to) < 0; d = addDays(d, 7)) out.push(d);
  } else {
    out.push(from);
    for (let d = endOfMonth(from); compareDates(d, to) < 0; d = endOfMonth(addDays(startOfMonth(d), 32))) {
      if (d !== from) out.push(d);
    }
  }
  out.push(to);
  return out;
}

/**
 * Natural balances on each date from a side's daily changes (debit-positive, as the ledger stores them, sorted by date).
 * Money owed reads as a positive amount, like everywhere else an account shows its balance.
 */
export function balancesOn(
  side: 'asset' | 'liability',
  changes: readonly { date: CalendarDate; delta: bigint }[],
  dates: readonly CalendarDate[],
): { date: CalendarDate; balance: bigint }[] {
  const sign = side === 'liability' ? -1n : 1n;
  let running = 0n;
  let next = 0;
  return dates.map((date) => {
    while (next < changes.length && compareDates(changes[next]!.date, date) <= 0)
      running += changes[next++]!.delta;
    return { date, balance: sign * running };
  });
}
