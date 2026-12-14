/**
 * Bills (ADR-0048 §4). A bill from a biller, usually scanned from the Add wheel, is filed by its biller's books:
 *
 * - On personal books it's a household bill (`app.household_bill`): its exact amount and due date replace the
 *   biller's estimate in upcoming, the calendar, bill-due alerts and the forecast, until a payment to the biller near
 *   the due date for the amount marks it paid (`settle`).
 * - On a business's books it's that business's vendor bill (ADR-0017), from a vendor of the biller's name, so its due
 *   date and payment matching are the business's own.
 */
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { newId, type HouseholdBillRow, type Trx } from '@montra/db';
import { addDays, asCurrencyCode, calendarDate, diffDays, type CalendarDate } from '@montra/domain';
import type {
  BillPaymentDto,
  CreateHouseholdBillRequest,
  FiledBillDto,
  HouseholdBillDto,
  PayHouseholdBillRequest,
  PaymentCandidateDto,
  SetHouseholdBillPagesRequest,
  UpdateHouseholdBillRequest,
} from '@montra/schemas';
import { AppError, notFound, unprocessable } from '../common/errors.js';
import { changePages, changePaymentFiles } from '../renditions/record-pages.js';
import { Db } from '../db/database.js';
import { BillsService } from '../business/bills.service.js';
import { detectReceiptMedia } from '../receipts/receipts.service.js';
import { findDuplicate } from '../storage/duplicates.js';
import { FileBytes } from '../storage/file-bytes.js';
import { STORAGE_PORT, storageKey, type StoragePort } from '../storage/storage.js';
import { billSignal } from '@montra/importers';
import type { ScanBillDetectedDto } from '@montra/schemas';
import { confirmMatch } from '../intakes/match-memory.js';
import { billerKey, isBillerPayee } from './biller-keys.js';

/** A bill filed from Review (ADR-0051 §5): the intake's own copy of the pages and reading. */
export interface IntakeSource {
  intakeId: string;
  fileIds: string[];
  reading: unknown;
  signal: string | null;
  /** The scan it came from, marked used once filed. */
  scanId: string | null;
}
import { PlanningData, type Ctx } from './data.js';
import { CONFIG, type AppConfig } from '../config.js';
import { retainUntil } from '../data/retention.js';

/** A payment counts for a bill from this many days before its due date to this many after. */
const PAID_BEFORE_DAYS = 20;
const PAID_AFTER_DAYS = 15;
/** A bill marked paid by hand (ADR-0060 §2): its payment is looked for from this many days before the day paid to this many after. */
const MARKED_BEFORE_DAYS = 3;
const MARKED_AFTER_DAYS = 10;
/** Payments offered to link by hand: within this many days of the due date. */
const CANDIDATE_DAYS = 30;

const conflict = () =>
  new AppError(409, 'version.conflict', 'This bill was changed by someone else; reload and try again');

/** What clears a bill's payment (unmarked or voided). */
const NO_PAYMENT = {
  transaction_id: null,
  paid_at: null,
  paid_on: null,
  paid_by: null,
  payment_amount_minor: null,
  payment_method: null,
  payment_account_id: null,
  payment_reference: null,
  payment_note: null,
  payment_file_ids: [] as string[],
};

@Injectable()
export class HouseholdBillsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(FileBytes) private readonly files: FileBytes,
    @Inject(BillsService) private readonly business: BillsService,
    @Inject(PlanningData) private readonly data: PlanningData,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** A page of a bill: a photo (JPEG, PNG, WebP) or a PDF. */
  async uploadFile(ctx: Ctx, bytes: Uint8Array, fileName: string) {
    const mediaType = detectReceiptMedia(bytes);
    if (!mediaType)
      throw new AppError(415, 'bill.unsupported_type', 'Upload a PDF, or a JPEG, PNG or WebP photo');
    const id = newId();
    const key = storageKey(ctx.workspaceId, 'bill', id);
    const digest = createHash('sha256').update(bytes).digest('hex');
    await this.storage.put(key, bytes, mediaType);
    const dup = await this.db.run(ctx, async (trx) => {
      // The same file held already, in Montra or only in the vault (ADR-0054): the web warns, the person decides.
      const earlier = await findDuplicate(trx, ctx.workspaceId, digest, { kinds: ['invoice'] });
      await trx
        .insertInto('app.file')
        .values({
          workspace_id: ctx.workspaceId,
          id,
          kind: 'invoice',
          storage_key: key,
          file_name: fileName.replace(/[\\/\0]/g, '_').slice(0, 255) || 'bill',
          mime: mediaType,
          bytes: bytes.length,
          sha256: digest,
          uploaded_by: ctx.userId,
          retain_until: retainUntil(this.config.FILE_RETENTION_YEARS),
        })
        .execute();
      return earlier;
    });
    return {
      fileId: id,
      mediaType,
      bytes: bytes.length,
      sha256: digest,
      duplicateOf: dup ? { fileId: dup.fileId, receiptId: null } : null,
    };
  }

  async list(ctx: Ctx, q: { entityId?: string; status?: string }): Promise<HouseholdBillDto[]> {
    return this.db.run(ctx, async (trx) => {
      await this.settle(trx, ctx);
      const today = await this.data.today(trx, ctx);
      const rows = await this.rows(trx, ctx)
        .$if(!!q.entityId, (b) => b.where('h.entity_id', '=', q.entityId!))
        .$if(q.status === 'open' || q.status === 'overdue', (b) => b.where('h.status', '=', 'open'))
        .$if(q.status === 'paid' || q.status === 'void', (b) => b.where('h.status', '=', q.status as 'paid'))
        .orderBy('h.due_date', 'desc')
        .limit(200)
        .execute();
      return rows.map((r) => toDto(r, today)).filter((b) => q.status !== 'overdue' || b.status === 'overdue');
    });
  }

  async get(ctx: Ctx, id: string): Promise<HouseholdBillDto> {
    return this.db.run(ctx, async (trx) => {
      const row = await this.rows(trx, ctx).where('h.id', '=', id).executeTakeFirst();
      if (!row) throw notFound('Bill');
      return toDto(row, await this.data.today(trx, ctx));
    });
  }

  /**
   * Files a bill for its biller: a household bill, or a business's vendor bill (ADR-0017).
   *
   * - From a scan (`scanId`), a person's choice of biller teaches the match memory (ADR-0051 §3), and the Review item
   *   the scan waited in is done.
   * - From an intake in Review (`from`): its pages and reading, as the scan's uploader may be someone else.
   * - `automatic`: filed by the match memory itself, which is not a confirmation.
   */
  async create(
    ctx: Ctx,
    req: CreateHouseholdBillRequest,
    from?: IntakeSource,
    opts: { automatic?: boolean } = {},
  ): Promise<FiledBillDto> {
    const prepared = await this.db.run(ctx, async (trx) => {
      const biller = await trx
        .selectFrom('app.biller as b')
        .innerJoin('app.entity as e', (j) =>
          j.onRef('e.workspace_id', '=', 'b.workspace_id').onRef('e.id', '=', 'b.entity_id'),
        )
        .select([
          'b.id',
          'b.name',
          'b.entity_id',
          'b.category_id',
          'b.member_id',
          'e.type',
          'e.functional_currency',
        ])
        .where('b.workspace_id', '=', ctx.workspaceId)
        .where('b.id', '=', req.billerId)
        .where('b.archived_at', 'is', null)
        .executeTakeFirst();
      if (!biller) throw notFound('Biller');
      const scan = req.scanId ? await this.usableScan(trx, ctx, req.scanId) : null;
      if (req.billDate && req.dueDate < req.billDate)
        throw unprocessable('bill.dates', 'The due date is before the bill date');
      return { biller, scan };
    });
    const { biller, scan } = prepared;
    const fileIds = scan?.file_ids ?? from?.fileIds ?? [];
    const extraction = scanExtraction(scan ? scan.result : from?.reading);
    const signal = from
      ? from.signal
      : scan
        ? billSignal((scan.detected ?? {}) as ScanBillDetectedDto)
        : null;
    const after = async (trx: Trx, filed: FiledBillDto) => {
      if (!opts.automatic && (scan || from)) await confirmMatch(trx, ctx, 'bill', signal, biller.id);
      await this.closeIntake(
        trx,
        ctx,
        { scanId: scan?.id ?? null, intakeId: from?.intakeId ?? null },
        biller.id,
        filed,
      );
    };

    if (biller.type === 'business') {
      // A business's bill is its vendor bill: from a vendor of the biller's name, to the biller's category.
      const partyId = await this.db.run(ctx, (trx) => this.vendor(trx, ctx, biller.entity_id, biller.name));
      const today = await this.db.run(ctx, (trx) => this.data.today(trx, ctx));
      const bill = await this.business.create(ctx, {
        entityId: biller.entity_id,
        partyId,
        reference: null,
        billDate: req.billDate ?? (req.dueDate < today ? req.dueDate : today),
        dueDate: req.dueDate,
        amount: req.amount,
        expenseAccountId: biller.category_id,
        notes: null,
        fileIds,
      });
      const filed: FiledBillDto = { kind: 'business', id: bill.id, entityId: biller.entity_id };
      await this.db.run(ctx, async (trx) => {
        if (scan) await this.useScan(trx, ctx, scan.id, bill.id);
        await after(trx, filed);
      });
      if (from?.scanId) await this.useOwnersScan(ctx, from.scanId, bill.id);
      return filed;
    }

    return this.db
      .run(ctx, async (trx) => {
        const row = await trx
          .insertInto('app.household_bill')
          .values({
            workspace_id: ctx.workspaceId,
            entity_id: biller.entity_id,
            biller_id: biller.id,
            member_id: req.memberId !== undefined ? req.memberId : biller.member_id,
            amount_minor: BigInt(req.amount),
            currency: biller.functional_currency,
            due_date: req.dueDate,
            bill_date: req.billDate ?? null,
            period_start: req.periodStart ?? null,
            period_end: req.periodEnd ?? null,
            attachment_ids: fileIds,
            extraction: extraction ? JSON.stringify(extraction) : null,
            created_by: ctx.userId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        if (scan) await this.useScan(trx, ctx, scan.id, row.id);
        const filed: FiledBillDto = { kind: 'household', id: row.id, entityId: biller.entity_id };
        await after(trx, filed);
        await this.settle(trx, ctx);
        return filed;
      })
      .then(async (filed) => {
        if (from?.scanId) await this.useOwnersScan(ctx, from.scanId, filed.id);
        return filed;
      });
  }

  /** The Review item a bill waited in is done (ADR-0051 §5). */
  private async closeIntake(
    trx: Trx,
    ctx: Ctx,
    by: { scanId: string | null; intakeId: string | null },
    billerId: string,
    filed: FiledBillDto,
  ): Promise<void> {
    if (!by.scanId && !by.intakeId) return;
    await trx
      .updateTable('app.document_intake')
      .set({
        status: 'done',
        reason: null,
        reading: null,
        filed: JSON.stringify(filed),
        target_id: billerId,
        resolved_by: ctx.userId,
        resolved_at: new Date(),
        updated_at: new Date(),
      })
      .where('workspace_id', '=', ctx.workspaceId)
      .where('kind', '=', 'bill')
      .where('status', 'in', ['suggested', 'review'])
      .where((eb) => (by.intakeId ? eb('id', '=', by.intakeId) : eb('scan_id', '=', by.scanId!)))
      .execute();
  }

  /**
   * A bill filed from Review may have been scanned by someone else: their scan (their own, ADR-0048 §3) is marked used
   * in their name so it can't be filed twice.
   */
  private async useOwnersScan(ctx: Ctx, scanId: string, usedId: string): Promise<void> {
    const owner = await this.db.run(ctx, (trx) =>
      trx
        .selectFrom('app.document_intake')
        .select('created_by')
        .where('workspace_id', '=', ctx.workspaceId)
        .where('scan_id', '=', scanId)
        .executeTakeFirst(),
    );
    if (!owner?.created_by) return;
    await this.db.run({ workspaceId: ctx.workspaceId, userId: owner.created_by }, (trx) =>
      trx
        .updateTable('app.document_scan')
        .set({ status: 'used', used_id: usedId, result: null, updated_at: new Date() })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', scanId)
        .where('status', '=', 'ready')
        .execute(),
    );
  }

  async update(ctx: Ctx, id: string, req: UpdateHouseholdBillRequest): Promise<HouseholdBillDto> {
    return this.db.run(ctx, async (trx) => {
      if (req.void) {
        // Voiding clears its payment too (ADR-0060 §2): the payment's receipt files go to the Trash.
        const before = await trx
          .selectFrom('app.household_bill')
          .select('payment_file_ids')
          .where('workspace_id', '=', ctx.workspaceId)
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (before?.payment_file_ids.length) await changePaymentFiles(trx, ctx, before.payment_file_ids, []);
      }
      const row = await trx
        .updateTable('app.household_bill')
        .set({
          ...(req.amount !== undefined ? { amount_minor: BigInt(req.amount) } : {}),
          ...(req.dueDate !== undefined ? { due_date: req.dueDate } : {}),
          ...(req.void ? { status: 'void' as const, ...NO_PAYMENT } : {}),
        })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .where('version', '=', BigInt(req.version))
        .returning('id')
        .executeTakeFirst();
      if (!row) {
        const exists = await trx
          .selectFrom('app.household_bill')
          .select('id')
          .where('workspace_id', '=', ctx.workspaceId)
          .where('id', '=', id)
          .executeTakeFirst();
        if (!exists) throw notFound('Bill');
        throw new AppError(
          409,
          'version.conflict',
          'This bill was changed by someone else; reload and try again',
        );
      }
      const out = await this.rows(trx, ctx).where('h.id', '=', id).executeTakeFirstOrThrow();
      return toDto(out, await this.data.today(trx, ctx));
    });
  }

  /**
   * Moves the bill's pages or removes some (ADR-0059 §4): `fileIds` are the pages it keeps, in their new order. A page
   * left out goes to the Trash. The bill isn't read again; the vault gets the new PDF if it had the bill.
   */
  async setPages(ctx: Ctx, id: string, req: SetHouseholdBillPagesRequest): Promise<HouseholdBillDto> {
    return this.db.run(ctx, async (trx) => {
      const bill = await trx
        .selectFrom('app.household_bill')
        .select(['attachment_ids', 'version'])
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!bill) throw notFound('Bill');
      if (BigInt(bill.version) !== BigInt(req.version))
        throw new AppError(
          409,
          'version.conflict',
          'This bill was changed by someone else; reload and try again',
        );
      const { changed } = await changePages(trx, ctx, bill.attachment_ids, req.fileIds);
      if (changed) {
        await trx
          .updateTable('app.household_bill')
          .set({ attachment_ids: req.fileIds })
          .where('workspace_id', '=', ctx.workspaceId)
          .where('id', '=', id)
          .execute();
      }
      const out = await this.rows(trx, ctx).where('h.id', '=', id).executeTakeFirstOrThrow();
      return toDto(out, await this.data.today(trx, ctx));
    });
  }

  async file(ctx: Ctx, billId: string, fileId: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const f = await this.db.run(ctx, async (trx) => {
      const b = await trx
        .selectFrom('app.household_bill')
        .select(['attachment_ids', 'payment_file_ids'])
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', billId)
        .executeTakeFirst();
      if (!b || (!b.attachment_ids.includes(fileId) && !b.payment_file_ids.includes(fileId)))
        throw notFound('File');
      return trx
        .selectFrom('app.file')
        .select(['id', 'storage_key', 'sha256', 'mime'])
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', fileId)
        .executeTakeFirstOrThrow();
    });
    // A person viewing it: a file only the vault holds opens there (ADR-0054 §5).
    return { bytes: await this.files.bytes(ctx, f, { vault: false }), mime: f.mime };
  }

  /**
   * Marks a bill paid by hand, or changes how a paid one was paid (ADR-0060 §2). No transaction is made: the payment is
   * linked when it comes in (`settle`), or now with `transactionId`. On a bill Montra matched, the details are added and
   * it stays `auto` unless its payment is changed.
   */
  async pay(ctx: Ctx, id: string, req: PayHouseholdBillRequest): Promise<HouseholdBillDto> {
    return this.db.run(ctx, async (trx) => {
      const bill = await trx
        .selectFrom('app.household_bill')
        .selectAll()
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!bill) throw notFound('Bill');
      if (BigInt(bill.version) !== BigInt(req.version)) throw conflict();
      if (bill.status === 'void') throw unprocessable('bill.void', 'This bill is void');
      if (req.accountId) {
        const a = await trx
          .selectFrom('app.ledger_account')
          .select(['is_category'])
          .where('workspace_id', '=', ctx.workspaceId)
          .where('id', '=', req.accountId)
          .executeTakeFirst();
        if (!a || a.is_category) throw unprocessable('bill.account', 'Choose one of your accounts');
      }
      const transactionId = req.transactionId !== undefined ? req.transactionId : bill.transaction_id;
      if (transactionId && transactionId !== bill.transaction_id)
        await this.linkable(trx, ctx, bill, transactionId);
      if (req.fileIds !== undefined) await changePaymentFiles(trx, ctx, bill.payment_file_ids, req.fileIds);
      const stillMatched =
        bill.status === 'paid' && bill.paid_by === 'auto' && transactionId === bill.transaction_id;
      await trx
        .updateTable('app.household_bill')
        .set({
          status: 'paid',
          paid_at: bill.paid_at ?? new Date(),
          paid_on: req.paidOn,
          paid_by: stillMatched ? 'auto' : 'manual',
          payment_amount_minor: BigInt(req.amount ?? String(bill.payment_amount_minor ?? bill.amount_minor)),
          transaction_id: transactionId,
          ...(req.accountId !== undefined ? { payment_account_id: req.accountId } : {}),
          ...(req.method !== undefined ? { payment_method: req.method } : {}),
          ...(req.reference !== undefined ? { payment_reference: req.reference || null } : {}),
          ...(req.note !== undefined ? { payment_note: req.note || null } : {}),
          ...(req.fileIds !== undefined ? { payment_file_ids: req.fileIds } : {}),
        })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .execute();
      const out = await this.rows(trx, ctx).where('h.id', '=', id).executeTakeFirstOrThrow();
      return toDto(out, await this.data.today(trx, ctx));
    });
  }

  /**
   * A bill marked paid by hand, open again (ADR-0060 §2): its details are cleared and its receipt files go to the
   * Trash. A bill Montra matched to its payment can't be: the same payment would match it again.
   */
  async unpay(ctx: Ctx, id: string, version: number): Promise<HouseholdBillDto> {
    return this.db.run(ctx, async (trx) => {
      const bill = await trx
        .selectFrom('app.household_bill')
        .selectAll()
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!bill) throw notFound('Bill');
      if (BigInt(bill.version) !== BigInt(version)) throw conflict();
      if (bill.status !== 'paid') throw unprocessable('bill.not_paid', 'This bill is not paid');
      if (bill.paid_by !== 'manual')
        throw unprocessable(
          'bill.matched',
          'Montra matched this bill to its payment, so it stays paid. Void it if it was never due.',
        );
      if (bill.payment_file_ids.length) await changePaymentFiles(trx, ctx, bill.payment_file_ids, []);
      await trx
        .updateTable('app.household_bill')
        .set({ status: 'open', ...NO_PAYMENT })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .execute();
      const out = await this.rows(trx, ctx).where('h.id', '=', id).executeTakeFirstOrThrow();
      return toDto(out, await this.data.today(trx, ctx));
    });
  }

  /**
   * Payments that could be this bill's, to link by hand (ADR-0060 §2): outflows on its books within 30 days of the due
   * date that no other bill holds, the bill's amount first, then the nearest to the due date.
   */
  async candidates(ctx: Ctx, id: string): Promise<PaymentCandidateDto[]> {
    return this.db.run(ctx, async (trx) => {
      const bill = await trx
        .selectFrom('app.household_bill')
        .select(['id', 'entity_id', 'currency', 'amount_minor', 'due_date'])
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', id)
        .executeTakeFirst();
      if (!bill) throw notFound('Bill');
      const due = calendarDate(String(bill.due_date));
      const { rows } = await sql<{
        id: string;
        d: string;
        amount: string;
        payee: string | null;
        account_id: string;
      }>`
        select t.id, t.txn_date::text as d, abs((t.spec->>'amount')::bigint)::text as amount,
               coalesce(t.payee_raw, t.description) as payee, t.spec->>'accountId' as account_id
          from app.transaction t
         where t.workspace_id = ${ctx.workspaceId}
           and t.primary_entity_id = ${bill.entity_id}
           and t.status = 'posted' and t.deleted_at is null and t.spec->>'type' = 'standard'
           and t.spec->>'currency' = ${bill.currency}
           and (t.spec->>'amount')::bigint < 0
           and t.txn_date between ${addDays(due, -CANDIDATE_DAYS)} and ${addDays(due, CANDIDATE_DAYS)}
           and not exists (select 1 from app.household_bill h
                            where h.workspace_id = t.workspace_id and h.transaction_id = t.id and h.id <> ${bill.id})
         order by (-(t.spec->>'amount')::bigint = ${String(bill.amount_minor)}::bigint) desc,
                  abs(t.txn_date - ${due}::date), t.id
         limit 20`.execute(trx);
      return rows.map((r) => ({
        transactionId: r.id,
        date: calendarDate(r.d),
        amount: r.amount,
        payee: r.payee,
        accountId: r.account_id,
      }));
    });
  }

  /** A payment a person links: an outflow on the bill's books, in its currency, that no other bill holds. */
  private async linkable(trx: Trx, ctx: Ctx, bill: HouseholdBillRow, transactionId: string): Promise<void> {
    const t = await trx
      .selectFrom('app.transaction')
      .select([
        'primary_entity_id',
        'status',
        'deleted_at',
        sql<string | null>`spec->>'amount'`.as('amount'),
        sql<string | null>`spec->>'currency'`.as('currency'),
      ])
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', '=', transactionId)
      .executeTakeFirst();
    if (!t || t.deleted_at) throw notFound('Transaction');
    if (
      t.primary_entity_id !== bill.entity_id ||
      t.currency !== bill.currency ||
      t.amount === null ||
      BigInt(t.amount) >= 0n
    )
      throw unprocessable('bill.payment', 'Choose a payment out of this bill’s books, in its currency');
    const other = await trx
      .selectFrom('app.household_bill')
      .select('id')
      .where('workspace_id', '=', ctx.workspaceId)
      .where('transaction_id', '=', transactionId)
      .where('id', '<>', bill.id)
      .executeTakeFirst();
    if (other) throw unprocessable('bill.payment_taken', 'That payment is another bill’s');
  }

  /** Open bills by biller, earliest first: they replace the billers' estimates (calendar, forecast). */
  async openByBiller(trx: Trx, ctx: Ctx, billerIds: string[]): Promise<Map<string, HouseholdBillRow[]>> {
    const out = new Map<string, HouseholdBillRow[]>();
    if (billerIds.length === 0) return out;
    await this.settle(trx, ctx);
    const rows = await trx
      .selectFrom('app.household_bill')
      .selectAll()
      .where('workspace_id', '=', ctx.workspaceId)
      .where('status', '=', 'open')
      .where('biller_id', 'in', billerIds)
      .orderBy('due_date')
      .execute();
    for (const r of rows) out.set(r.biller_id, [...(out.get(r.biller_id) ?? []), r]);
    return out;
  }

  /**
   * Marks open bills paid by their payments: a posted payment in the bill's books to the biller's payee, for the
   * bill's amount, from 20 days before the due date to 15 after. The nearest to the due date wins, and a payment
   * settles one bill. Then links the payments of bills marked paid by hand (ADR-0060 §2, `linkMarked`).
   */
  async settle(trx: Trx, ctx: Ctx): Promise<number> {
    const open = await trx
      .selectFrom('app.household_bill as h')
      .innerJoin('app.biller as b', (j) =>
        j.onRef('b.workspace_id', '=', 'h.workspace_id').onRef('b.id', '=', 'h.biller_id'),
      )
      .select(['h.id', 'h.entity_id', 'h.amount_minor', 'h.currency', 'h.due_date', 'b.match_key'])
      .where('h.workspace_id', '=', ctx.workspaceId)
      .where('h.status', '=', 'open')
      .execute();
    const marked = await trx
      .selectFrom('app.household_bill as h')
      .innerJoin('app.biller as b', (j) =>
        j.onRef('b.workspace_id', '=', 'h.workspace_id').onRef('b.id', '=', 'h.biller_id'),
      )
      .select([
        'h.id',
        'h.entity_id',
        'h.amount_minor',
        'h.payment_amount_minor',
        'h.currency',
        'h.paid_on',
        'b.match_key',
      ])
      .where('h.workspace_id', '=', ctx.workspaceId)
      .where('h.status', '=', 'paid')
      .where('h.transaction_id', 'is', null)
      .where('h.paid_on', 'is not', null)
      .execute();
    if (open.length === 0 && marked.length === 0) return 0;
    // The days payments are looked for: around open bills' due dates, and around marked bills' days paid.
    const ends = [
      ...open.flatMap((o) => {
        const due = calendarDate(String(o.due_date));
        return [addDays(due, -PAID_BEFORE_DAYS), addDays(due, PAID_AFTER_DAYS)];
      }),
      ...marked.flatMap((m) => {
        const on = calendarDate(String(m.paid_on));
        return [addDays(on, -MARKED_BEFORE_DAYS), addDays(on, MARKED_AFTER_DAYS)];
      }),
    ];
    const from = ends.reduce((a, b) => (a < b ? a : b));
    const to = ends.reduce((a, b) => (a > b ? a : b));
    const payments = await trx
      .selectFrom('app.transaction')
      .select([
        'id',
        'primary_entity_id as entityId',
        'payee_key as payeeKey',
        sql<string>`txn_date::text`.as('date'),
        sql<string | null>`spec->>'amount'`.as('amount'),
        sql<string | null>`spec->>'currency'`.as('currency'),
      ])
      .where('workspace_id', '=', ctx.workspaceId)
      .where('status', '=', 'posted')
      .where('deleted_at', 'is', null)
      .where('payee_key', 'is not', null)
      .where('txn_date', '>=', from)
      .where('txn_date', '<=', to)
      .where(
        'id',
        'not in',
        trx
          .selectFrom('app.household_bill')
          .select(sql<string>`transaction_id`.as('t'))
          .where('workspace_id', '=', ctx.workspaceId)
          .where('transaction_id', 'is not', null),
      )
      .execute();
    const used = new Set<string>();
    let settled = 0;
    for (const bill of [...open].sort((a, b) => (String(a.due_date) < String(b.due_date) ? -1 : 1))) {
      const due = calendarDate(String(bill.due_date));
      const match = payments
        .filter(
          (p) =>
            !used.has(p.id) &&
            p.entityId === bill.entity_id &&
            p.currency === bill.currency &&
            p.amount !== null &&
            -BigInt(p.amount) === BigInt(bill.amount_minor) &&
            diffDays(calendarDate(p.date), due) >= -PAID_BEFORE_DAYS &&
            diffDays(calendarDate(p.date), due) <= PAID_AFTER_DAYS &&
            isBillerPayee(bill.match_key, p.payeeKey!),
        )
        .sort(
          (a, b) =>
            Math.abs(diffDays(calendarDate(a.date), due)) - Math.abs(diffDays(calendarDate(b.date), due)),
        )[0];
      if (!match) continue;
      used.add(match.id);
      await trx
        .updateTable('app.household_bill')
        .set({
          status: 'paid',
          transaction_id: match.id,
          paid_at: new Date(),
          paid_on: match.date,
          paid_by: 'auto',
          payment_amount_minor: BigInt(bill.amount_minor),
        })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', bill.id)
        .execute();
      settled += 1;
    }
    return settled + (await this.linkMarked(trx, ctx, marked, payments, used));
  }

  /**
   * Bills marked paid by hand with no payment yet (ADR-0060 §2): the payment to the biller's payee for the amount paid,
   * from 3 days before the day paid to 10 after, is linked. The bill stays as the person marked it.
   */
  private async linkMarked(
    trx: Trx,
    ctx: Ctx,
    marked: Array<{
      id: string;
      entity_id: string;
      amount_minor: bigint;
      payment_amount_minor: bigint | null;
      currency: string;
      paid_on: string | null;
      match_key: string;
    }>,
    payments: Array<{
      id: string;
      entityId: string | null;
      payeeKey: string | null;
      date: string;
      amount: string | null;
      currency: string | null;
    }>,
    used: Set<string>,
  ): Promise<number> {
    let linked = 0;
    for (const bill of marked) {
      const paidOn = calendarDate(String(bill.paid_on));
      const amount = BigInt(bill.payment_amount_minor ?? bill.amount_minor);
      const match = payments
        .filter(
          (p) =>
            !used.has(p.id) &&
            p.entityId === bill.entity_id &&
            p.currency === bill.currency &&
            p.amount !== null &&
            -BigInt(p.amount) === amount &&
            diffDays(calendarDate(p.date), paidOn) >= -MARKED_BEFORE_DAYS &&
            diffDays(calendarDate(p.date), paidOn) <= MARKED_AFTER_DAYS &&
            isBillerPayee(bill.match_key, p.payeeKey!),
        )
        .sort(
          (a, b) =>
            Math.abs(diffDays(calendarDate(a.date), paidOn)) -
            Math.abs(diffDays(calendarDate(b.date), paidOn)),
        )[0];
      if (!match) continue;
      used.add(match.id);
      await trx
        .updateTable('app.household_bill')
        .set({ transaction_id: match.id })
        .where('workspace_id', '=', ctx.workspaceId)
        .where('id', '=', bill.id)
        .execute();
      linked += 1;
    }
    return linked;
  }

  private rows(trx: Trx, ctx: Ctx) {
    return trx
      .selectFrom('app.household_bill as h')
      .innerJoin('app.biller as b', (j) =>
        j.onRef('b.workspace_id', '=', 'h.workspace_id').onRef('b.id', '=', 'h.biller_id'),
      )
      .selectAll('h')
      .select(['b.name as biller_name', 'b.category_id'])
      .where('h.workspace_id', '=', ctx.workspaceId);
  }

  private async usableScan(trx: Trx, ctx: Ctx, id: string) {
    const scan = await trx
      .selectFrom('app.document_scan')
      .selectAll()
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!scan || scan.kind !== 'bill') throw notFound('Scan');
    if (scan.status !== 'ready')
      throw unprocessable('scan.not_ready', 'This scan is still being read, or was filed');
    return scan;
  }

  private async useScan(trx: Trx, ctx: Ctx, scanId: string, usedId: string) {
    await trx
      .updateTable('app.document_scan')
      .set({ status: 'used', used_id: usedId, result: null, updated_at: new Date() })
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', '=', scanId)
      .execute();
  }

  /** The business's vendor of this name, made when it has none. */
  private async vendor(trx: Trx, ctx: Ctx, entityId: string, name: string): Promise<string> {
    const found = await trx
      .selectFrom('app.business_party')
      .select('id')
      .where('workspace_id', '=', ctx.workspaceId)
      .where('entity_id', '=', entityId)
      .where('kind', '=', 'vendor')
      .where('archived_at', 'is', null)
      .where(sql<boolean>`lower(name) = lower(${name})`)
      .executeTakeFirst();
    if (found) return found.id;
    const made = await trx
      .insertInto('app.business_party')
      .values({
        workspace_id: ctx.workspaceId,
        entity_id: entityId,
        kind: 'vendor',
        name,
        payee_key: billerKey(name),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return made.id;
  }
}

/** What a scan's reading leaves on the bill: the model, its confidence and what to check. */
function scanExtraction(result: unknown): Record<string, unknown> | null {
  const r = result as {
    res?: { ok?: boolean; value?: { confidence?: number }; meta?: { model?: string } };
    base?: object;
  };
  if (!r?.res?.ok) return null;
  const confidence = r.res.value?.confidence ?? null;
  return {
    ...(r.base ?? {}),
    model: r.res.meta?.model ?? null,
    confidence,
    warnings:
      confidence !== null && confidence < 0.8
        ? ['Low confidence reading: check the amount and due date']
        : [],
  };
}

type Row = HouseholdBillRow & { biller_name: string; category_id: string };

function toDto(r: Row, today: CalendarDate): HouseholdBillDto {
  const due = calendarDate(String(r.due_date));
  const ex = (r.extraction ?? null) as { warnings?: string[] } | null;
  return {
    id: r.id,
    entityId: r.entity_id,
    billerId: r.biller_id,
    billerName: r.biller_name,
    categoryId: r.category_id,
    memberId: r.member_id,
    status: r.status === 'open' && due < today ? 'overdue' : r.status,
    amount: r.amount_minor.toString(),
    currency: asCurrencyCode(r.currency),
    dueDate: due,
    billDate: r.bill_date ? calendarDate(String(r.bill_date)) : null,
    periodStart: r.period_start ? calendarDate(String(r.period_start)) : null,
    periodEnd: r.period_end ? calendarDate(String(r.period_end)) : null,
    fileIds: r.attachment_ids,
    transactionId: r.transaction_id,
    payment: paymentOf(r),
    warnings: ex?.warnings ?? [],
    version: Number(r.version),
  };
}

/** How a paid bill was paid (ADR-0060 §1); null until it's paid. */
function paymentOf(r: HouseholdBillRow): BillPaymentDto | null {
  if (r.status !== 'paid' || !r.paid_on) return null;
  return {
    paidOn: calendarDate(String(r.paid_on)),
    amount: String(r.payment_amount_minor ?? r.amount_minor),
    source: r.paid_by ?? 'auto',
    method: r.payment_method,
    accountId: r.payment_account_id,
    reference: r.payment_reference,
    note: r.payment_note,
    fileIds: r.payment_file_ids,
    transactionId: r.transaction_id,
  };
}
