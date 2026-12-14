/* eslint-disable @typescript-eslint/no-explicit-any -- test responses are untyped JSON */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, fromParts, parts, todayIn } from '@montra/domain';
import { encodeFakeReceiptImage } from '@montra/ai-gateway';
import { Db } from '../src/db/database.js';
import { Worker } from '../src/jobs/queue.js';
import { fileRecord } from '../src/renditions/record-renditions.js';
import { PayslipJobs } from '../src/payslips/payslip-jobs.js';
import { ScanJobs } from '../src/scans/scan-jobs.js';
import { startHarness, type Client, type Harness } from './harness.js';

// Billers on the budget and their next bills in upcoming, the calendar and the forecast (ADR-0048 §4).
const usd = (amount: string) => ({ amount, currency: 'USD' });
const today = todayIn('UTC');
/** The 20th of the month `n` months from this one. */
const the20th = (n: number) => {
  const m = parts(addMonths(today, n));
  return fromParts(m.year, m.month, 20);
};
/** The next 20th on or after today: when SDG&E's next bill is due. */
const nextDue = today <= the20th(0) ? the20th(0) : the20th(1);

let h: Harness;
let c: Client;
let url: (p: string) => string;
let cat: (name: string) => string;
let checking: string;
let worker: Worker;
let wsId: string;

beforeAll(async () => {
  h = await startHarness({ AI_PROVIDER: 'fake' });
  h.app.get(PayslipJobs).register();
  h.app.get(ScanJobs).register();
  worker = h.app.get(Worker);
  c = h.as('billers@example.com');
  const ws = (await c.post('/v1/workspaces', { name: 'Billers', baseCurrency: 'USD', template: 'household' }))
    .body;
  url = (p) => `/v1/workspaces/${ws.id}${p}`;
  wsId = ws.id;
  const cats = (await c.get(url('/categories'))).body.data;
  cat = (name) => cats.find((x: any) => x.name === name).id;
  checking = (
    await c.post(url('/accounts'), {
      name: 'Checking',
      kind: 'checking',
      openingBalance: usd('500000'),
      openingDate: addDays(the20th(-5), -1),
    })
  ).body.id;
  // Three months of the electricity bill, paid a day before it's due.
  for (const [n, amount] of [
    [-3, '-9000'],
    [-2, '-8000'],
    [-1, '-8500'],
  ] as const) {
    const res = await c.post(url('/transactions'), {
      date: addDays(the20th(n), -1),
      accountId: checking,
      amount: usd(amount),
      payee: 'SDG&E WEB PAYMENT',
      categoryId: cat('Utilities'),
    });
    expect(res.status).toBe(201);
  }
});
afterAll(() => h.close());

describe('billers (ADR-0048 §4)', () => {
  let sdge: any;

  it('names a provider on a budget category, and estimates its next bill from its payments', async () => {
    const res = await c.post(url('/billers'), { categoryId: cat('Utilities'), name: 'SDG&E', dueDay: 20 });
    expect(res.status).toBe(201);
    sdge = res.body;
    expect(sdge).toMatchObject({
      categoryId: cat('Utilities'),
      name: 'SDG&E',
      dueDay: 20,
      cadence: 'monthly',
      archived: false,
      next: { date: nextDue, amount: '8500', currency: 'USD', estimated: true, basedOn: 3 },
    });
    expect((await c.get(url('/billers'))).body.data.map((b: any) => b.name)).toEqual(['SDG&E']);
    // A new provider with no payments has nothing to go on yet.
    const water = (await c.post(url('/billers'), { categoryId: cat('Utilities'), name: 'City Water' })).body;
    expect(water.next).toBeNull();
    // A biller belongs to a spending category, and a name is used once per books.
    expect((await c.post(url('/billers'), { categoryId: checking, name: 'X' })).status).toBe(422);
    expect((await c.post(url('/billers'), { categoryId: cat('Utilities'), name: 'sdg&e' })).status).toBe(422);
  });

  it('shows the estimated bill in the calendar, upcoming and the forecast', async () => {
    const cal = (await c.get(url(`/calendar?from=${today}&to=${addDays(nextDue, 1)}`))).body;
    expect(cal.items).toContainEqual(
      expect.objectContaining({
        date: nextDue,
        kind: 'bill',
        name: 'SDG&E',
        amount: '-8500',
        variable: true,
        sourceId: sdge.id,
      }),
    );
    const f = (await c.get(url('/flow/forecast?days=60'))).body;
    // Paid from the books' main account. The forecast starts tomorrow: on the due day itself, the bill is still to pay
    // and counts from tomorrow.
    const tomorrow = addDays(today, 1);
    expect(f.accounts.find((a: any) => a.accountId === checking).items).toContainEqual(
      expect.objectContaining({
        kind: 'bill',
        name: 'SDG&E',
        amount: '-8500',
        date: nextDue < tomorrow ? tomorrow : nextDue,
      }),
    );
  });

  it('leaves the estimate out where a recurring item already shows the payee, and when archived', async () => {
    const rec = await c.post(url('/recurring'), {
      name: 'SDG&E',
      accountId: checking,
      amount: usd('-8500'),
      payee: 'SDG&E WEB PAYMENT',
      categoryId: cat('Utilities'),
      cadence: 'monthly',
      startDate: nextDue,
    });
    expect(rec.status).toBe(201);
    const calItems = async () =>
      (await c.get(url(`/calendar?from=${today}&to=${addDays(nextDue, 1)}`))).body.items.filter(
        (i: any) => i.sourceId === sdge.id,
      );
    expect(await calItems()).toEqual([]);
    const archived = await c.patch(url(`/billers/${sdge.id}`), { archived: true, version: sdge.version });
    expect(archived.status).toBe(200);
    expect(archived.body).toMatchObject({ archived: true, next: null });
    expect(await calItems()).toEqual([]);
    // A stale version is refused.
    expect((await c.patch(url(`/billers/${sdge.id}`), { dueDay: 5, version: sdge.version })).status).toBe(
      409,
    );
  });
});

async function upload(bytes: Uint8Array, name = 'bill.png') {
  const boundary = '----montra' + Math.random().toString(16).slice(2);
  const res = await h.app.inject({
    method: 'POST',
    url: `/v1/workspaces/${wsId}/household-bills/files`,
    headers: {
      authorization: 'Bearer dev:billers@example.com',
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  return JSON.parse(res.body);
}

describe('scanned bills (ADR-0048 §4)', () => {
  let cable: any;
  const due = addDays(today, 10);

  it('reads a bill, finds its biller by account number, and files it with the exact amount and date', async () => {
    cable = (
      await c.post(url('/billers'), {
        categoryId: cat('Phone & internet'),
        name: 'Comcast',
        accountLast4: '4321',
      })
    ).body;
    await c.patch(url('/ai/settings'), { allowDocumentsToLlm: true });
    const page = await upload(
      encodeFakeReceiptImage(
        [
          'XFINITY',
          'ACCOUNT NUMBER 8774 1023 4321',
          'AMOUNT DUE $112.45',
          `DUE DATE ${due}`,
          'KIND internet_tv',
        ].join('\n'),
      ),
    );
    const scan = (await c.post(url('/scans'), { kind: 'bill', fileIds: [page.fileId] })).body;
    await worker.drain(['ai']);
    const read = (await c.get(url(`/scans/${scan.id}`))).body;
    expect(read).toMatchObject({
      status: 'ready',
      bill: {
        billerName: 'XFINITY',
        kind: 'internet_tv',
        accountLast4: '4321',
        billerId: cable.id,
        candidates: [{ billerId: cable.id, name: 'Comcast', reason: 'account' }],
        amount: '11245',
        currency: 'USD',
        dueDate: due,
      },
    });

    const filed = await c.post(url('/household-bills'), {
      billerId: cable.id,
      scanId: scan.id,
      amount: read.bill.amount,
      dueDate: read.bill.dueDate,
    });
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ kind: 'household' });
    const bill = (await c.get(url(`/household-bills/${filed.body.id}`))).body;
    expect(bill).toMatchObject({
      billerName: 'Comcast',
      status: 'open',
      amount: '11245',
      dueDate: due,
      fileIds: [page.fileId],
    });
    // The exact bill shows in place of an estimate.
    const cal = (await c.get(url(`/calendar?from=${today}&to=${addDays(due, 1)}`))).body;
    expect(cal.items).toContainEqual(
      expect.objectContaining({
        date: due,
        kind: 'bill',
        name: 'Comcast',
        amount: '-11245',
        variable: false,
      }),
    );
    expect((await c.get(url(`/scans/${scan.id}`))).body).toMatchObject({
      status: 'used',
      usedId: filed.body.id,
    });
    await c.patch(url('/ai/settings'), { allowDocumentsToLlm: false });
  });

  it('is marked paid by the payment to the biller for the amount', async () => {
    await c.post(url('/transactions'), {
      date: today,
      accountId: checking,
      amount: usd('-11245'),
      payee: 'COMCAST CABLE COMM',
      categoryId: cat('Phone & internet'),
    });
    const list = (await c.get(url('/household-bills'))).body.data;
    expect(list).toContainEqual(expect.objectContaining({ billerName: 'Comcast', status: 'paid' }));
    expect((await c.get(url('/household-bills?status=open'))).body.data).toEqual([]);
  });

  it("files a business's bill as its vendor bill", async () => {
    const biz = (
      await c.post(url('/entities'), { type: 'business', name: 'Studio', businessType: 'sole_prop' })
    ).body.id;
    const cats = (await c.get(url(`/categories?entityId=${biz}`))).body.data;
    const utilities =
      cats.find((x: any) => /utilit/i.test(x.name) && x.type === 'expense') ??
      cats.find((x: any) => x.type === 'expense');
    const power = (await c.post(url('/billers'), { categoryId: utilities.id, name: 'SDG&E' })).body;
    expect(power.entityId).toBe(biz);
    const filed = await c.post(url('/household-bills'), {
      billerId: power.id,
      amount: '20000',
      dueDate: due,
    });
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ kind: 'business', entityId: biz });
    const bills = (await c.get(url(`/bills?entityId=${biz}`))).body.data;
    expect(bills).toContainEqual(
      expect.objectContaining({
        id: filed.body.id,
        amount: '20000',
        dueDate: due,
        expenseAccountId: utilities.id,
      }),
    );
  });
});

describe('how a bill was paid (ADR-0060)', () => {
  const due = addDays(today, 5);
  let water: any;
  let bill: any;
  const fileBody = async (billId: string, fileId: string) =>
    h.app.inject({
      method: 'GET',
      url: url(`/household-bills/${billId}/files/${fileId}`),
      headers: { authorization: 'Bearer dev:billers@example.com' },
    });

  it('marks a household bill paid by hand, with its confirmation number and receipt, making no transaction', async () => {
    water = (await c.post(url('/billers'), { categoryId: cat('Utilities'), name: 'Lakeside Water' })).body;
    const filed = await c.post(url('/household-bills'), { billerId: water.id, amount: '4500', dueDate: due });
    bill = (await c.get(url(`/household-bills/${filed.body.id}`))).body;
    expect(bill).toMatchObject({ status: 'open', payment: null });
    const txnsBefore = (await c.get(url('/transactions?limit=200'))).body.data.length;

    const receipt = await upload(
      encodeFakeReceiptImage('PAYMENT CONFIRMED\nLAKESIDE WATER\n$45.00'),
      'paid.png',
    );
    const paid = await c.put(url(`/household-bills/${bill.id}/payment`), {
      paidOn: today,
      method: 'online',
      accountId: checking,
      reference: ' AUTH-77812 ',
      note: 'Paid on the water district website',
      fileIds: [receipt.fileId],
      version: bill.version,
    });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({
      status: 'paid',
      transactionId: null,
      fileIds: [],
      payment: {
        paidOn: today,
        amount: '4500',
        source: 'manual',
        method: 'online',
        accountId: checking,
        reference: 'AUTH-77812',
        note: 'Paid on the water district website',
        fileIds: [receipt.fileId],
        transactionId: null,
      },
    });
    bill = paid.body;
    expect((await c.get(url('/transactions?limit=200'))).body.data.length).toBe(txnsBefore);
    expect((await fileBody(bill.id, receipt.fileId)).statusCode).toBe(200);
    // The receipt is a record of its own for the vault, apart from the bill's pages.
    const ownerId = (await c.get('/v1/me')).body.id as string;
    const record = await h.app
      .get(Db)
      .run({ workspaceId: wsId, userId: ownerId }, (trx) => fileRecord(trx, receipt.fileId));
    expect(record).toMatchObject({
      holder: 'household_bill_payment',
      recordId: bill.id,
      fileIds: [receipt.fileId],
    });
  });

  it('links the payment when it comes into the books, keeping what the person recorded', async () => {
    await c.post(url('/transactions'), {
      date: addDays(today, 2),
      accountId: checking,
      amount: usd('-4500'),
      payee: 'LAKESIDE WATER UTIL',
      categoryId: cat('Utilities'),
    });
    const after = (await c.get(url('/household-bills'))).body.data.find((b: any) => b.id === bill.id);
    expect(after.transactionId).toEqual(expect.any(String));
    expect(after.payment).toMatchObject({
      paidOn: today,
      source: 'manual',
      reference: 'AUTH-77812',
      transactionId: after.transactionId,
    });
    bill = after;
  });

  it('changes the details, refuses a stale version, and sends a removed receipt to the Trash', async () => {
    const stale = await c.put(url(`/household-bills/${bill.id}/payment`), {
      paidOn: today,
      reference: 'X',
      version: bill.version - 1,
    });
    expect(stale.status).toBe(409);
    const old = bill.payment.fileIds[0];
    const next = await upload(encodeFakeReceiptImage('RECEIPT 2'), 'paid-2.png');
    const changed = await c.put(url(`/household-bills/${bill.id}/payment`), {
      paidOn: today,
      reference: null,
      fileIds: [next.fileId],
      version: bill.version,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.payment).toMatchObject({
      reference: null,
      note: 'Paid on the water district website',
      fileIds: [next.fileId],
    });
    expect((await fileBody(bill.id, old)).statusCode).toBe(404);
    bill = changed.body;
  });

  it('adds details to a bill Montra matched, which stays matched and can’t be made unpaid', async () => {
    const comcast = (await c.get(url('/household-bills?status=paid'))).body.data.find(
      (b: any) => b.billerName === 'Comcast',
    );
    expect(comcast.payment).toMatchObject({ source: 'auto', paidOn: today, amount: '11245' });
    const res = await c.put(url(`/household-bills/${comcast.id}/payment`), {
      paidOn: comcast.payment.paidOn,
      reference: 'CONF 5521',
      method: 'card',
      version: comcast.version,
    });
    expect(res.status).toBe(200);
    expect(res.body.payment).toMatchObject({
      source: 'auto',
      reference: 'CONF 5521',
      method: 'card',
      transactionId: comcast.transactionId,
    });
    const undo = await c.delete(url(`/household-bills/${comcast.id}/payment?version=${res.body.version}`));
    expect(undo.status).toBe(422);
    expect(undo.body.code).toBe('bill.matched');
  });

  it('makes a bill marked paid by hand open again, and links a payment chosen from the candidates', async () => {
    const filed = await c.post(url('/household-bills'), {
      billerId: water.id,
      amount: '5100',
      dueDate: addDays(today, 40),
    });
    let b = (await c.get(url(`/household-bills/${filed.body.id}`))).body;
    const receipt = await upload(encodeFakeReceiptImage('CHECK 1042'), 'check.png');
    b = (
      await c.put(url(`/household-bills/${b.id}/payment`), {
        paidOn: today,
        method: 'check',
        fileIds: [receipt.fileId],
        version: b.version,
      })
    ).body;
    expect(b.status).toBe('paid');
    const undone = await c.delete(url(`/household-bills/${b.id}/payment?version=${b.version}`));
    expect(undone.status).toBe(200);
    expect(undone.body).toMatchObject({ status: 'open', payment: null, transactionId: null });
    expect((await fileBody(b.id, receipt.fileId)).statusCode).toBe(404);

    // A payment of another amount isn't matched, but can be linked by hand.
    const t = (
      await c.post(url('/transactions'), {
        date: addDays(today, 38),
        accountId: checking,
        amount: usd('-5000'),
        payee: 'Water',
        categoryId: cat('Utilities'),
      })
    ).body;
    const cands = (await c.get(url(`/household-bills/${b.id}/candidates`))).body.data;
    expect(cands.map((x: any) => x.transactionId)).toContain(t.id);
    const linked = await c.put(url(`/household-bills/${b.id}/payment`), {
      paidOn: addDays(today, 38),
      amount: '5000',
      transactionId: t.id,
      version: undone.body.version,
    });
    expect(linked.status).toBe(200);
    expect(linked.body.payment).toMatchObject({ source: 'manual', amount: '5000', transactionId: t.id });
    // The same payment can't be another bill's.
    const other = (
      await c.post(url('/household-bills'), { billerId: water.id, amount: '5000', dueDate: due })
    ).body;
    const otherBill = (await c.get(url(`/household-bills/${other.id}`))).body;
    const twice = await c.put(url(`/household-bills/${other.id}/payment`), {
      paidOn: today,
      transactionId: t.id,
      version: otherBill.version,
    });
    expect(twice.status).toBe(422);
  });

  it("records how a business's bill was paid, and changes it after", async () => {
    const biz = (
      await c.post(url('/entities'), { type: 'business', name: 'Workshop', businessType: 'sole_prop' })
    ).body.id;
    const cats = (await c.get(url(`/categories?entityId=${biz}`))).body.data;
    const expense = cats.find((x: any) => x.type === 'expense');
    const vendor = (await c.post(url('/parties'), { entityId: biz, kind: 'vendor', name: 'Lumber Co' })).body;
    const account = (
      await c.post(url('/accounts'), {
        name: 'Workshop checking',
        kind: 'checking',
        entityId: biz,
        openingBalance: usd('100000'),
        openingDate: addDays(today, -30),
      })
    ).body.id;
    const created = (
      await c.post(url('/bills'), {
        entityId: biz,
        partyId: vendor.id,
        billDate: today,
        dueDate: addDays(today, 15),
        amount: '25000',
        expenseAccountId: expense.id,
      })
    ).body;
    expect(created.payment).toBeNull();
    const receipt = await upload(encodeFakeReceiptImage('ACH CONFIRMATION'), 'ach.png');
    const paid = await c.post(url(`/bills/${created.id}/payment`), {
      accountId: account,
      date: addDays(today, 1),
      amount: '25000',
      method: 'bank_transfer',
      reference: 'ACH-0042',
      fileIds: [receipt.fileId],
    });
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({
      status: 'paid',
      payment: {
        paidOn: addDays(today, 1),
        amount: '25000',
        source: 'manual',
        method: 'bank_transfer',
        accountId: account,
        reference: 'ACH-0042',
        fileIds: [receipt.fileId],
        transactionId: paid.body.transactionId,
      },
    });
    const ownerId = (await c.get('/v1/me')).body.id as string;
    const record = await h.app
      .get(Db)
      .run({ workspaceId: wsId, userId: ownerId }, (trx) => fileRecord(trx, receipt.fileId));
    expect(record).toMatchObject({ holder: 'bill_payment', recordId: created.id });

    const changed = await c.put(url(`/bills/${created.id}/payment/details`), {
      note: 'Second ACH, the first bounced',
      version: paid.body.version,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.payment).toMatchObject({
      reference: 'ACH-0042',
      note: 'Second ACH, the first bounced',
    });

    const removed = await c.delete(url(`/bills/${created.id}/payment`));
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ status: 'open', payment: null });
    const file = await h.app.inject({
      method: 'GET',
      url: url(`/bills/${created.id}/files/${receipt.fileId}`),
      headers: { authorization: 'Bearer dev:billers@example.com' },
    });
    expect(file.statusCode).toBe(404);
  });
});
