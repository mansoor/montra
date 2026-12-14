/**
 * Bills (ADR-0048 §4) and their pages (ADR-0059 §4): a bill of two or more pages has Move up, Move down and Remove for
 * each page, as the receipt screen has. Removing asks first, and the last page can't be removed. How a bill was paid
 * (ADR-0060 §6): Mark paid, Payment details and Mark unpaid.
 */
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import type { HouseholdBillDto } from '@montra/schemas';
import Bills from '../app/bills';
import BillPayment from '../app/bills/pay';
import { t } from '../src/i18n';
import { api } from './harness/api';
import { params, router } from './harness/router';
import { renderScreen, signedInAs } from './harness/render';

const bill = (over: Partial<HouseholdBillDto> = {}): HouseholdBillDto => ({
  id: 'bill-1',
  entityId: 'ent-personal',
  billerId: 'biller-1',
  billerName: 'City Power',
  categoryId: 'cat-utilities',
  memberId: null,
  status: 'open',
  amount: '8450',
  currency: 'USD',
  dueDate: '2026-12-05' as HouseholdBillDto['dueDate'],
  billDate: '2026-11-20' as HouseholdBillDto['dueDate'],
  periodStart: null,
  periodEnd: null,
  fileIds: ['f-1', 'f-2', 'f-3'],
  transactionId: null,
  payment: null,
  warnings: [],
  version: 4,
  ...over,
});

const openPages = async () => {
  await fireEvent.press(await screen.findByTestId('bill-pages-toggle'));
  return within(screen.getByTestId('bill-pages'));
};

describe('bills', () => {
  beforeEach(async () => {
    await signedInAs('owner');
  });

  it('lists the bills with a fold for the pages of a bill of two or more pages', async () => {
    api.householdBills.mockResolvedValue([
      bill(),
      bill({ id: 'bill-2', billerName: 'Water Co', fileIds: ['f-9'] }),
    ]);
    await renderScreen(<Bills />);

    expect(await screen.findAllByTestId('bill-row')).toHaveLength(2);
    expect(api.householdBills).toHaveBeenCalledWith('ws-1');
    // Only the three-page bill has the fold, and its pages stay folded until it's opened.
    expect(screen.getAllByTestId('bill-pages-toggle')).toHaveLength(1);
    expect(screen.getByText(t('mobile.bills.pages', { count: 3 }))).toBeOnTheScreen();
    expect(screen.queryByTestId('bill-pages')).toBeNull();

    const pages = await openPages();
    expect(pages.getAllByTestId('bill-page-up')).toHaveLength(3);
    expect(
      pages.getByText(`${t('record_pages.hint_bill')} ${t('record_pages.vault_note')}`),
    ).toBeOnTheScreen();
  });

  it('moves a page up or down, and not past either end', async () => {
    api.householdBills.mockResolvedValue([bill()]);
    api.setHouseholdBillPages.mockResolvedValue(bill({ fileIds: ['f-2', 'f-1', 'f-3'], version: 5 }));
    await renderScreen(<Bills />);
    const pages = await openPages();

    expect(pages.getByLabelText(t('record_pages.move_up', { n: 1 }))).toBeDisabled();
    expect(pages.getByLabelText(t('record_pages.move_down', { n: 3 }))).toBeDisabled();

    await fireEvent.press(pages.getByLabelText(t('record_pages.move_up', { n: 2 })));
    expect(api.setHouseholdBillPages).toHaveBeenCalledWith('ws-1', 'bill-1', {
      version: 4,
      fileIds: ['f-2', 'f-1', 'f-3'],
    });

    // The next change goes with the bill's new version.
    await fireEvent.press(
      within(screen.getByTestId('bill-pages')).getByLabelText(t('record_pages.move_down', { n: 2 })),
    );
    expect(api.setHouseholdBillPages).toHaveBeenLastCalledWith('ws-1', 'bill-1', {
      version: 5,
      fileIds: ['f-2', 'f-3', 'f-1'],
    });
  });

  it('removes a page after asking, and has no page controls once one page is left', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    api.householdBills.mockResolvedValue([bill({ fileIds: ['f-1', 'f-2'] })]);
    api.setHouseholdBillPages.mockResolvedValue(bill({ fileIds: ['f-1'], version: 5 }));
    await renderScreen(<Bills />);
    const pages = await openPages();

    await fireEvent.press(pages.getByLabelText(t('record_pages.remove', { n: 2 })));
    expect(alert).toHaveBeenCalledWith(
      t('record_pages.remove_title', { n: 2 }),
      t('record_pages.remove_body'),
      expect.any(Array),
    );
    // Nothing is removed until the removal is confirmed.
    expect(api.setHouseholdBillPages).not.toHaveBeenCalled();

    const buttons = alert.mock.calls[0]![2] as AlertButton[];
    const confirm = buttons.find((b) => b.text === t('record_pages.remove_confirm'))!;
    expect(confirm.style).toBe('destructive');
    await act(async () => confirm.onPress!());

    expect(api.setHouseholdBillPages).toHaveBeenCalledWith('ws-1', 'bill-1', {
      version: 4,
      fileIds: ['f-1'],
    });
    await waitFor(() => expect(screen.queryByTestId('bill-pages-toggle')).toBeNull());
    expect(screen.getByTestId('bill-row')).toBeOnTheScreen();
    alert.mockRestore();
  });

  it('shows a viewer no page controls', async () => {
    await signedInAs('viewer');
    api.householdBills.mockResolvedValue([bill()]);
    await renderScreen(<Bills />);

    expect(await screen.findByTestId('bill-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('bill-pages-toggle')).toBeNull();
    expect(screen.queryByTestId('scan-bill')).toBeNull();
  });
});

const payment = (over: Partial<NonNullable<HouseholdBillDto['payment']>> = {}) => ({
  paidOn: '2026-12-03' as HouseholdBillDto['dueDate'],
  amount: '8450',
  source: 'manual' as const,
  method: 'online' as const,
  accountId: null,
  reference: 'AUTH-5521',
  note: 'Paid on the website',
  fileIds: ['r-1'],
  transactionId: null,
  ...over,
});

describe('how a bill was paid (ADR-0060)', () => {
  beforeEach(async () => {
    await signedInAs('owner');
  });

  it('offers Mark paid on a bill due, and shows a paid bill’s day and confirmation number', async () => {
    api.householdBills.mockResolvedValue([
      bill(),
      bill({ id: 'bill-2', billerName: 'Water Co', status: 'paid', fileIds: ['f-9'], payment: payment() }),
    ]);
    await renderScreen(<Bills />);

    expect(
      await screen.findByLabelText(t('mobile.bills.mark_paid_named', { name: 'City Power' })),
    ).toBeOnTheScreen();
    expect(
      screen.getByText(new RegExp(t('mobile.bills.confirmation', { reference: 'AUTH-5521' }))),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('bill-payment-details'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/bills/pay', params: { id: 'bill-2' } });
  });

  it('shows a viewer no payment actions', async () => {
    await signedInAs('viewer');
    api.householdBills.mockResolvedValue([bill()]);
    await renderScreen(<Bills />);
    expect(await screen.findByTestId('bill-row')).toBeOnTheScreen();
    expect(screen.queryByTestId('bill-mark-paid')).toBeNull();
  });

  it('marks a bill paid with the day, amount, how, confirmation number and note', async () => {
    params.current = { id: 'bill-1' };
    api.householdBill.mockResolvedValue(bill());
    api.payHouseholdBill.mockResolvedValue(bill({ status: 'paid', payment: payment(), version: 5 }));
    await renderScreen(<BillPayment />);

    const amount = await screen.findByTestId('bill-paid-amount');
    expect(amount.props.value).toBe('84.50');
    await fireEvent.changeText(screen.getByTestId('bill-paid-on'), '2026-12-03');
    await fireEvent.changeText(amount, '84.00');
    await fireEvent.press(screen.getByLabelText(t('mobile.bills.method_check')));
    await fireEvent.changeText(screen.getByTestId('bill-reference'), ' chk-1042 ');
    await fireEvent.changeText(screen.getByTestId('bill-note'), 'Mailed');
    expect(screen.queryByTestId('bill-unpay')).toBeNull();
    await fireEvent.press(screen.getByTestId('bill-payment-save'));

    expect(api.payHouseholdBill).toHaveBeenCalledWith('ws-1', 'bill-1', {
      paidOn: '2026-12-03',
      amount: '8400',
      method: 'check',
      reference: 'chk-1042',
      note: 'Mailed',
      fileIds: [],
      version: 4,
    });
    await waitFor(() => expect(router.back).toHaveBeenCalled());
  });

  it('records the account it was paid from, among the bill’s books’ open accounts', async () => {
    params.current = { id: 'bill-1' };
    api.householdBill.mockResolvedValue(bill());
    api.accountList.mockResolvedValue([
      { id: 'acc-1', name: 'Joint checking', entityId: bill().entityId, archived: false },
      { id: 'acc-2', name: 'Old savings', entityId: bill().entityId, archived: true },
      { id: 'acc-3', name: 'Studio checking', entityId: 'other-books', archived: false },
    ] as never);
    api.payHouseholdBill.mockResolvedValue(bill({ status: 'paid', payment: payment(), version: 5 }));
    await renderScreen(<BillPayment />);

    await fireEvent.press(await screen.findByLabelText('Joint checking'));
    expect(screen.queryByLabelText('Old savings')).toBeNull();
    expect(screen.queryByLabelText('Studio checking')).toBeNull();
    await fireEvent.press(screen.getByTestId('bill-payment-save'));
    expect(api.payHouseholdBill).toHaveBeenCalledWith(
      'ws-1',
      'bill-1',
      expect.objectContaining({ accountId: 'acc-1' }),
    );
  });

  it('changes a paid bill’s details, keeping or removing its receipts', async () => {
    params.current = { id: 'bill-2' };
    api.householdBill.mockResolvedValue(
      bill({ id: 'bill-2', status: 'paid', payment: payment({ fileIds: ['r-1', 'r-2'] }) }),
    );
    api.payHouseholdBill.mockResolvedValue(bill({ id: 'bill-2', status: 'paid', payment: payment() }));
    await renderScreen(<BillPayment />);

    expect(await screen.findByText(t('mobile.bills.payment_details'))).toBeOnTheScreen();
    expect(screen.getByTestId('bill-reference').props.value).toBe('AUTH-5521');
    expect(screen.getByTestId('bill-paid-on').props.value).toBe('2026-12-03');
    await fireEvent.press(screen.getByLabelText(t('mobile.bills.receipt_remove', { n: 1 })));
    await fireEvent.press(screen.getByTestId('bill-payment-save'));
    expect(api.payHouseholdBill).toHaveBeenCalledWith(
      'ws-1',
      'bill-2',
      expect.objectContaining({ fileIds: ['r-2'], method: 'online', reference: 'AUTH-5521', version: 4 }),
    );
  });

  it('marks a bill paid by hand unpaid after asking, and offers that only when marked by hand', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    params.current = { id: 'bill-2' };
    api.householdBill.mockResolvedValue(bill({ id: 'bill-2', status: 'paid', payment: payment() }));
    api.unpayHouseholdBill.mockResolvedValue(bill({ id: 'bill-2' }));
    await renderScreen(<BillPayment />);

    await fireEvent.press(await screen.findByTestId('bill-unpay'));
    expect(alert).toHaveBeenCalledWith(
      t('mobile.bills.unpay_title'),
      t('mobile.bills.unpay_body'),
      expect.any(Array),
    );
    expect(api.unpayHouseholdBill).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]![2] as AlertButton[];
    const confirm = buttons.find((b) => b.text === t('mobile.bills.unpay_confirm'))!;
    expect(confirm.style).toBe('destructive');
    await act(async () => confirm.onPress!());
    expect(api.unpayHouseholdBill).toHaveBeenCalledWith('ws-1', 'bill-2', 4);
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    alert.mockRestore();
  });

  it('doesn’t offer Mark unpaid on a bill Montra matched to its payment', async () => {
    params.current = { id: 'bill-3' };
    api.householdBill.mockResolvedValue(
      bill({ id: 'bill-3', status: 'paid', payment: payment({ source: 'auto', transactionId: 'tx-1' }) }),
    );
    await renderScreen(<BillPayment />);
    expect(await screen.findByTestId('bill-payment-save')).toBeOnTheScreen();
    expect(screen.queryByTestId('bill-unpay')).toBeNull();
  });
});
