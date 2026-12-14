-- How a bill was paid (ADR-0060, FLOW-08, BIZ-27): the payment date, how it was paid, the confirmation or
-- authorization number, a note and the payment's receipt files, on a household bill and on a business's bill.
--
-- A household bill can now be marked paid by hand, with no transaction: the bank's payment, when it comes in, is linked
-- to it then (`settle`). A business's bill is paid through a transaction as before (ADR-0017); it gains the details.
--
-- A payment's receipt files are kept apart from the bill's own pages (`attachment_ids`), so the pages editor never
-- touches them and the vault gets them as a PDF of their own (`app.vault_file_record`).

alter table app.household_bill
  -- The day it was paid: the person's, or the matched payment's date.
  add column paid_on              date,
  -- Who said it was paid: Montra matching a payment (`auto`) or a person (`manual`).
  add column paid_by              text check (paid_by in ('auto', 'manual')),
  add column payment_amount_minor bigint check (payment_amount_minor > 0),
  add column payment_method       text check (payment_method in ('online', 'card', 'bank_transfer', 'check', 'cash', 'other')),
  add column payment_account_id   uuid,
  add column payment_reference    text check (length(payment_reference) <= 100),
  add column payment_note         text check (length(payment_note) <= 500),
  add column payment_file_ids     uuid[] not null default '{}',
  add foreign key (workspace_id, payment_account_id) references app.ledger_account (workspace_id, id)
    on delete set null (payment_account_id);

-- Bills paid before this were all matched to their payment: their day is the payment's.
update app.household_bill h
   set paid_by = 'auto',
       paid_on = coalesce((select t.txn_date from app.transaction t
                            where t.workspace_id = h.workspace_id and t.id = h.transaction_id),
                          (h.paid_at at time zone 'UTC')::date)
 where h.status = 'paid';

alter table app.household_bill
  add constraint household_bill_paid_on check ((status = 'paid') = (paid_on is not null and paid_by is not null));

-- A bill paid by hand whose payment hasn't been linked yet: `settle` looks for it.
create index household_bill_unlinked on app.household_bill (workspace_id, paid_on)
  where status = 'paid' and transaction_id is null;

alter table app.bill
  add column payment_method       text check (payment_method in ('online', 'card', 'bank_transfer', 'check', 'cash', 'other')),
  add column payment_reference    text check (length(payment_reference) <= 100),
  add column payment_note         text check (length(payment_note) <= 500),
  add column payment_file_ids     uuid[] not null default '{}';

-- -----------------------------------------------------------------------------
-- ADR-0059 §3, amended by ADR-0060 §4: a payment's receipt files are a record of their own, sent as one PDF in the
-- Bills group, apart from the bill's pages. Same as 0097's function, with the two payment holders added.
-- -----------------------------------------------------------------------------
create or replace function app.vault_file_record(p_file uuid)
  returns table (holder text, record_id uuid, file_ids uuid[], trashed boolean)
  language sql stable security definer set search_path = app, pg_temp as $$
  select x.holder, x.record_id, x.file_ids, x.trashed from (
    select 1 as o, 'receipt'::text as holder, r.id as record_id, r.attachment_ids as file_ids,
           r.deleted_at is not null as trashed, r.created_at
      from app.receipt r
     where r.workspace_id = app.current_workspace_id() and r.attachment_ids @> array[p_file]
    union all
    select 2, 'household_bill', h.id, h.attachment_ids, false, h.created_at from app.household_bill h
     where h.workspace_id = app.current_workspace_id() and h.attachment_ids @> array[p_file]
    union all
    select 2, 'household_bill_payment', h.id, h.payment_file_ids, false, h.created_at from app.household_bill h
     where h.workspace_id = app.current_workspace_id() and h.payment_file_ids @> array[p_file]
    union all
    select 3, 'bill', b.id, b.attachment_ids, false, b.created_at from app.bill b
     where b.workspace_id = app.current_workspace_id() and b.attachment_ids @> array[p_file]
    union all
    select 3, 'bill_payment', b.id, b.payment_file_ids, false, b.created_at from app.bill b
     where b.workspace_id = app.current_workspace_id() and b.payment_file_ids @> array[p_file]
    union all
    select 4, 'reimbursement', m.id, m.file_ids, false, m.created_at from app.reimbursement m
     where m.workspace_id = app.current_workspace_id() and m.file_ids @> array[p_file]
    union all
    select 5, 'document_intake', n.id, n.file_ids, false, n.created_at from app.document_intake n
     where n.workspace_id = app.current_workspace_id() and n.kind = 'bill' and n.status <> 'done'
       and n.file_ids @> array[p_file]
    union all
    select 6, 'document_scan', s.id, s.file_ids, false, s.created_at from app.document_scan s
     where s.workspace_id = app.current_workspace_id() and s.kind = 'bill' and s.status <> 'used'
       and s.file_ids @> array[p_file]
    union all
    select 7, 'other', null, null, false, null from app.lease l
     where l.workspace_id = app.current_workspace_id() and l.attachment_ids @> array[p_file]
    union all
    select 7, 'other', null, null, false, null from app.maintenance_log g
     where g.workspace_id = app.current_workspace_id() and g.attachment_ids @> array[p_file]
    union all
    select 7, 'other', null, null, false, null from app.invoice v
     where v.workspace_id = app.current_workspace_id() and v.pdf_file_id = p_file
  ) x
  where app.is_admin()
  order by x.o, x.trashed, x.created_at desc nulls last
  limit 1
$$;
revoke all on function app.vault_file_record(uuid) from public;
grant execute on function app.vault_file_record(uuid) to montra_app;
