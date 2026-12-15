# ADR-0060: How a bill was paid: marking paid, the confirmation number and the payment's receipt

- Status: accepted (the owner's decisions of 2026-12-14 are in "Owner's decisions")
- Date: 2026-12-14
- Builds on: ADR-0017 (a business's bills, paid through a transaction), ADR-0048 §4 (household bills, marked paid by
  their payment), ADR-0059 (a record's files sent to the vault as one PDF)
- Requirements: FLOW-08, BIZ-27 (§7)

## Context

The owner asked to record that a bill is paid, with the payment date, the authorization (confirmation) number and the
payment's receipt, and to attach that receipt to the bill.

What Montra had:

- **A household bill** (from a biller, on personal books) was marked paid only by `settle`: a posted payment to the
  biller's payee, for the bill's amount, from 20 days before the due date to 15 after. A bill paid in cash, by check, or
  from an account Montra doesn't hold stayed open, then overdue, for good. `paid_at` was when Montra matched it, not the
  day it was paid, and the payment wasn't shown.
- **A business's bill** was paid by "Record payment": linking a payment in the books, or recording one from an account
  with a date (which makes the transaction). It had no confirmation number or payment receipt; its `attachment_ids` are
  the bill's own pages.
- **The phone** listed household bills and their pages, with no way to mark one paid.

## Decision

### 1. A payment's details, the same on both kinds of bill

A paid bill has a **payment** (`BillPaymentDto`):

- `paidOn`: the day it was paid;
- `amount`: what was paid;
- `source`: `auto` when Montra matched the payment, `manual` when a person marked it paid or linked the payment;
- `method`: online, card, bank transfer, check, cash or other (optional);
- `accountId`: the account it was paid from (optional, a household bill's; a business's is its transaction's);
- `reference`: the **confirmation or authorization number** (up to 100 characters, optional);
- `note`: up to 500 characters (optional);
- `fileIds`: the payment's **receipt files**, photos or PDFs, up to 20;
- `transactionId`: the payment in the books, when there is one.

`HouseholdBillDto.payment` and `BillDto.payment` are null until the bill is paid. `transactionId` stays on both DTOs as
it was.

### 2. A household bill marked paid by hand makes no transaction (owner's decision 2)

`PUT /household-bills/:id/payment` (`PayHouseholdBillRequest`) marks an open (or overdue) bill paid, or changes how a
paid one was paid:

- `paidOn` is required; `amount` defaults to the bill's.
- **No transaction is made.** Spending comes into the books the way it always does (an import, the bank feed, a
  transaction typed in), so a payment is never counted twice.
- **The payment is linked when it comes in:** `settle` also looks for the payment of a bill marked paid with no
  transaction: a posted outflow to the biller's payee for the amount paid, from 3 days before `paidOn` to 10 after. The
  bill stays as the person marked it (their day, their details); only the link is added.
- `transactionId` links a payment already in the books instead: an outflow on the bill's books that no other bill
  holds. `GET /household-bills/:id/candidates` lists the likely ones (outflows on the bill's books within 30 days of the
  due date, the same amount first). That's how a payment that `settle` didn't match (another amount, another payee) is
  linked by hand.
- On a bill Montra matched, the same request adds the details; `source` stays `auto`.
- `DELETE /household-bills/:id/payment` makes a bill marked paid by hand open again; its details are cleared and its
  receipt files go to the Trash. A bill Montra matched is left alone: `settle` would match the same payment again.
- Voiding a bill clears its payment the same way.
- Who may: those who may change the bill (`WRITERS`), as for its pages.

### 3. A business's bill: the same details on "Record payment"

`POST /bills/:id/payment` takes `PayBillRequest`: `RecordPaymentRequest` (link a payment, or record one from an account,
as ADR-0017) with the details of §1. `PUT /bills/:id/payment/details` (`BillPaymentDetailsRequest`) changes them on a
paid bill, one Montra matched included. `DELETE /bills/:id/payment` clears them with the payment, and the receipt files
go to the Trash. Its `paidOn` and `amount` are its transaction's, so nothing is typed twice.

### 4. The payment's receipt files

- They are uploaded as a bill's pages are (`POST /household-bills/files`, and the business's file upload), kind
  `invoice`, so they are in the vault's Bills group, and listed in the request's `fileIds`. A file the request leaves out
  goes to the Trash, as a removed page does (ADR-0059 §4).
- They are kept **apart from the bill's pages**, in `payment_file_ids`: the pages editor and `PATCH /bills/:id`'s
  `fileIds` never touch them, and the bill's own PDF in the vault doesn't change when a receipt is added.
- **In the vault** (amends ADR-0059 §1, "which records"): a payment's files are a record of their own, sent as **one
  PDF** like the bill: `app.vault_file_record` answers `household_bill_payment` or `bill_payment` for them. Its hints are
  the bill's, dated the day it was paid. Changing them later makes a new PDF, as ADR-0059 §4.
- They are in exports, backups and the missing-files check as a bill's pages are.

### 5. Data model (migration 0099)

- `app.household_bill` gains `paid_on`, `paid_by` (`auto` | `manual`), `payment_amount_minor`, `payment_method`,
  `payment_account_id`, `payment_reference`, `payment_note` and `payment_file_ids`. A paid bill has `paid_on` and
  `paid_by`. Bills already paid were all matched: they get `paid_by = 'auto'` and their payment's date.
- `app.bill` gains `payment_method`, `payment_reference`, `payment_note` and `payment_file_ids`; its existing
  `payment_source` is the payment's `source`.

### 6. Where it shows (owner's decision 3: web and phone)

- **Web:** the bills list on the budget page has **Mark paid** on an open bill and **Payment details** on a paid one,
  which open a form: date paid, amount, how, from which account, confirmation number, note, receipt files (add, remove)
  and a payment in the books to link. A paid bill shows the day it was paid and the confirmation number. A business's
  bill gets the same fields in "Record payment" and **Payment details** once paid.
- **Phone:** the bills screen has **Mark paid** on a bill due and **Payment details** on a paid one, with the same
  fields; a receipt is a photo from the camera, or a photo or PDF from Files.
- **"Paid from"** (owner, 2026-12-15) offers checking, savings and credit card accounts only, on the web (a business's
  bill too) and the phone: `canPayBillFrom` in `@montra/domain`. An account already recorded, or a linked payment's,
  stays offered whatever its type. On the phone, how it was paid and the account are one line each, the most recently
  used first, with "More" for the rest.

### 7. Requirements

| ID      | Requirement                                                                                                                                                                                                                                       | P   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FLOW-08 | A household bill can be marked paid by hand, on the web and the phone, with the day it was paid, the amount, how and from which account, a confirmation or authorization number, a note and the payment's receipt files. It makes no transaction: the payment is linked when it comes in, or by hand. | S   |
| BIZ-27  | A business's bill payment records how it was paid, the confirmation or authorization number, a note and the payment's receipt files, when it's recorded or afterwards.                                                                        | S   |

## Consequences

- A bill paid outside the accounts Montra holds no longer stays overdue.
- The confirmation number and the receipt are with the bill, and the receipt is in the vault as its own PDF.
- A bill marked paid by hand whose payment never comes into the books stays paid with no transaction: the person's word
  is the record.

## Alternatives considered

- **Make the transaction when a household bill is marked paid** (as a business's bill's "Record payment" does).
  Rejected by the owner (decision 2): the bank's own payment would come in by import or feed and be counted twice.
- **The payment's files among the bill's pages** (`attachment_ids`). Rejected: the pages editor would move or remove
  them, the bill's PDF would change (a second copy of the bill in the vault) each time a receipt is added, and the screen
  couldn't tell a receipt from a page.
- **A table of payments per bill** (several payments, partial payments). Not now: a bill is paid once and in full in R1
  (ADR-0017); the columns can move to a table if partial payments come.

## Owner's decisions (2026-12-14)

1. **Both kinds of bill** get the payment details: household bills and a business's bills.
2. **Marking a household bill paid makes no transaction:** the payment comes in by import or feed and is linked to it.
3. **Web and phone** in this change, with a photo of the payment's receipt from the phone's camera.
