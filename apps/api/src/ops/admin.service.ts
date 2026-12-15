/**
 * The staff console (OPS-01, OPS-02, OPS-05, NFR-13). Everything goes through `montra_admin` or `montra_support`, never the app's role, so
 * a mistake here can't reach anyone's money. Every change is written to the staff log.
 */
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Trx } from '@montra/db';
import { maintenanceNoticeOk } from '@montra/domain';
import { parseDelimited, sheetFingerprint } from '@montra/importers';
import { AdminLogQuery, type AdminLogPageDto } from '@montra/schemas';
import { z } from 'zod';
import type {
  AiCeilingDto,
  AdminAccountDto,
  AdminImportProfileDto,
  AdminSupportRequestDto,
  AdminTaxLineDto,
  AdminWorkspaceDto,
  AiAccuracyRowDto,
  AppVersionsDto,
  AppVersionsStatusDto,
  PasswordPolicyDto,
  SavePasswordPolicyRequest,
  CreateNoticeRequest,
  FeatureFlagDto,
  ImportFailureRowDto,
  SaveAiCeilingRequest,
  SaveFeatureFlagRequest,
  SaveMerchantRequest,
  SaveImportProfileRequest,
  SaveMileageRateRequest,
  SaveTaxLineRequest,
  SupportViewDto,
  SystemNoticeDto,
} from '@montra/schemas';
import { AppError, badRequest, notFound, unprocessable } from '../common/errors.js';
import { AdminDb, SupportDb } from './staff.js';
import { MIN_PHONE_APP_VERSION } from './metrics.js';
import { POLICY_KEYS, readPasswordPolicy } from '../auth-gateway/policy.js';
import { AI_CEILING_SETTING, readAiCeiling } from '../ai/ai.service.js';

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

const encodeLogCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString('base64url');
/** Postgres's text for a timestamptz, as `at::text` gives it: microseconds kept, so no row is skipped or repeated. */
const LogCursor = z.object({
  at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/),
  id: z.uuid(),
});
function decodeLogCursor(cursor: string): { at: string; id: string } {
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const parsed = LogCursor.safeParse({ at, id });
  if (!parsed.success) throw badRequest('admin_log.cursor', 'That page of the staff log is not valid');
  return parsed.data;
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(AdminDb) private readonly db: AdminDb,
    @Inject(SupportDb) private readonly support: SupportDb,
  ) {}

  private log(
    trx: Trx,
    staffId: string,
    action: string,
    subject: string | null,
    detail: Record<string, unknown> = {},
  ) {
    return trx
      .insertInto('app.admin_log')
      .values({ staff_id: staffId, action, subject, detail: JSON.stringify(detail) })
      .execute();
  }

  // ----- Accounts ---------------------------------------------------------------------------------

  async findAccounts(query: string): Promise<AdminAccountDto[]> {
    if (query.trim().length < 2) return [];
    return this.db.run(async (trx) => {
      const { rows } = await sql<{
        id: string;
        email: string;
        display_name: string;
        created_at: Date;
        deleted_at: Date | null;
        workspaces: string;
      }>`select * from app.admin_find_accounts(${query.trim()})`.execute(trx);
      // ADR-0049 §4: whether each is suspended, and closing.
      const { rows: states } = await sql<{
        user_id: string;
        kind: 'abuse' | 'fraud' | 'legal_hold' | null;
        reason: string | null;
        suspended_at: Date | null;
        purge_after: Date | null;
        purge_held_at: Date | null;
      }>`select * from app.admin_account_states(${rows.map((r) => r.id)}::uuid[])`.execute(trx);
      const state = new Map(states.map((x) => [x.user_id, x]));
      return rows.map((r) => {
        const st = state.get(r.id);
        return {
          id: r.id,
          email: r.email,
          displayName: r.display_name,
          createdAt: r.created_at.toISOString(),
          deletedAt: iso(r.deleted_at),
          workspaces: Number(r.workspaces),
          suspension:
            st?.kind && st.suspended_at
              ? { kind: st.kind, reason: st.reason ?? '', at: st.suspended_at.toISOString() }
              : null,
          purgeAfter: iso(st?.purge_after),
          purgeHeldSince: iso(st?.purge_held_at),
        };
      });
    });
  }

  async accountWorkspaces(userId: string): Promise<AdminWorkspaceDto[]> {
    return this.db.run(async (trx) => {
      const { rows } = await sql<{
        id: string;
        name: string;
        role: string;
        plan: string;
        status: string;
        provider: string | null;
        current_period_end: Date | null;
        grace_until: Date | null;
        quota_bytes: string;
        used_bytes: string;
        members: string;
        created_at: Date;
        deleted_at: Date | null;
        support_until: Date | null;
      }>`select * from app.admin_account_workspaces(${userId}::uuid)`.execute(trx);
      const { rows: plans } = await sql<{
        workspace_id: string;
        plan_name: string;
        trial_end: Date | null;
        purge_held_at: Date | null;
      }>`
        select * from app.admin_workspace_plans(${rows.map((r) => r.id)}::uuid[])`.execute(trx);
      const plan = new Map(plans.map((p) => [p.workspace_id, p]));
      return rows.map((r) => ({
        planName: plan.get(r.id)?.plan_name ?? r.plan,
        trialEnd: iso(plan.get(r.id)?.trial_end),
        purgeHeldSince: iso(plan.get(r.id)?.purge_held_at),
        id: r.id,
        name: r.name,
        role: r.role,
        plan: r.plan,
        status: r.status,
        provider: r.provider,
        currentPeriodEnd: iso(r.current_period_end),
        graceUntil: iso(r.grace_until),
        quotaBytes: String(r.quota_bytes),
        usedBytes: String(r.used_bytes),
        members: Number(r.members),
        createdAt: r.created_at.toISOString(),
        deletedAt: iso(r.deleted_at),
        supportUntil: iso(r.support_until),
      }));
    });
  }

  // ----- Flags ------------------------------------------------------------------------------------

  async listFlags(): Promise<FeatureFlagDto[]> {
    return this.db.run(async (trx) => {
      const rows = await trx.selectFrom('app.feature_flag').selectAll().orderBy('key').execute();
      return rows.map((r) => ({
        key: r.key,
        enabled: r.enabled,
        rollout: r.rollout,
        note: r.note,
        updatedAt: r.updated_at.toISOString(),
      }));
    });
  }

  async saveFlag(staffId: string, req: SaveFeatureFlagRequest): Promise<void> {
    await this.db.run(async (trx) => {
      await trx
        .insertInto('app.feature_flag')
        .values({ key: req.key, enabled: req.enabled, rollout: req.rollout, note: req.note })
        .onConflict((oc) =>
          oc.column('key').doUpdateSet({
            enabled: req.enabled,
            rollout: req.rollout,
            note: req.note,
            updated_at: sql`now()`,
          }),
        )
        .execute();
      await this.log(trx, staffId, 'flag.save', req.key, { enabled: req.enabled, rollout: req.rollout });
    });
  }

  async deleteFlag(staffId: string, key: string): Promise<void> {
    await this.db.run(async (trx) => {
      await trx.deleteFrom('app.feature_flag').where('key', '=', key).execute();
      await this.log(trx, staffId, 'flag.delete', key);
    });
  }

  // ----- Notices and versions ---------------------------------------------------------------------

  async listNotices(): Promise<(SystemNoticeDto & { showFrom: string })[]> {
    return this.db.run(async (trx) => {
      const rows = await trx
        .selectFrom('app.system_notice')
        .selectAll()
        .orderBy('created_at', 'desc')
        .limit(100)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind as SystemNoticeDto['kind'],
        title: r.title,
        body: r.body,
        showFrom: r.show_from.toISOString(),
        startsAt: iso(r.starts_at),
        endsAt: iso(r.ends_at),
      }));
    });
  }

  /** OPS-03: planned maintenance has to be announced 48 hours ahead. An incident can't wait, so it's posted at once. */
  async createNotice(staffId: string, req: CreateNoticeRequest): Promise<{ id: string }> {
    const showFrom = req.showFrom ? new Date(req.showFrom) : new Date();
    const startsAt = req.startsAt ? new Date(req.startsAt) : null;
    if (req.kind === 'maintenance') {
      if (!startsAt) throw unprocessable('notice.starts_required', 'Say when the maintenance starts');
      if (!maintenanceNoticeOk(showFrom, startsAt)) {
        throw unprocessable('notice.too_soon', 'Planned maintenance has to be announced 48 hours ahead');
      }
    }
    return this.db.run(async (trx) => {
      const row = await trx
        .insertInto('app.system_notice')
        .values({
          kind: req.kind,
          title: req.title,
          body: req.body,
          show_from: req.showFrom ? showFrom : sql<Date>`now()`,
          starts_at: startsAt,
          ends_at: req.endsAt ? new Date(req.endsAt) : null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.log(trx, staffId, 'notice.create', row.id, { kind: req.kind });
      return { id: row.id };
    });
  }

  async endNotice(staffId: string, id: string): Promise<void> {
    await this.db.run(async (trx) => {
      const done = await trx
        .updateTable('app.system_notice')
        // The database's clock, which is the one the status page reads against.
        .set({
          ends_at: sql<Date>`now()`,
          // Called off before it began: it has no start any more, and can't end before it starts.
          starts_at: sql<Date | null>`case when starts_at > now() then null else starts_at end`,
        })
        .where('id', '=', id)
        .executeTakeFirst();
      if (!done.numUpdatedRows) throw notFound('Notice');
      await this.log(trx, staffId, 'notice.end', id);
    });
  }

  async appVersions(): Promise<AppVersionsStatusDto> {
    return this.db.run(async (trx) => {
      const rows = await trx.selectFrom('app.system_setting').select(['key', 'value']).execute();
      const get = (k: string) => rows.find((r) => r.key === k)?.value ?? '0.0.0';
      return {
        ios: get('min_app_version_ios'),
        android: get('min_app_version_android'),
        serverMinimum: MIN_PHONE_APP_VERSION,
      };
    });
  }

  /** AUTH-02 (ADR-0043): the auth gateway rereads it within a minute. */
  async passwordPolicy(): Promise<PasswordPolicyDto> {
    return this.db.run((trx) => readPasswordPolicy(trx));
  }

  async savePasswordPolicy(staffId: string, req: SavePasswordPolicyRequest): Promise<void> {
    await this.db.run(async (trx) => {
      for (const [key, value] of [
        [POLICY_KEYS.minLength, String(req.minLength)],
        [POLICY_KEYS.minScore, String(req.minScore)],
        ...(req.clearMinutes === undefined
          ? []
          : ([[POLICY_KEYS.clearMinutes, String(req.clearMinutes)]] as const)),
      ] as const) {
        await trx
          .insertInto('app.system_setting')
          .values({ key, value })
          .onConflict((oc) => oc.column('key').doUpdateSet({ value, updated_at: sql`now()` }))
          .execute();
      }
      await this.log(trx, staffId, 'password_policy.save', null, { ...req });
    });
  }

  async saveAppVersions(staffId: string, req: AppVersionsDto): Promise<void> {
    await this.db.run(async (trx) => {
      for (const [key, value] of [
        ['min_app_version_ios', req.ios],
        ['min_app_version_android', req.android],
      ] as const) {
        await trx
          .insertInto('app.system_setting')
          .values({ key, value })
          .onConflict((oc) => oc.column('key').doUpdateSet({ value, updated_at: sql`now()` }))
          .execute();
      }
      await this.log(trx, staffId, 'app_version.save', null, { ...req });
    });
  }

  // ----- The AI ceiling (ADR-0049 §2) -------------------------------------------------------------

  async aiCeiling(): Promise<AiCeilingDto> {
    const month = `${new Date().toISOString().slice(0, 7)}-01`;
    return this.db.run(async (trx) => {
      const ceiling = await readAiCeiling(trx);
      const { rows } = await sql<{
        spent: string;
      }>`select app.ai_service_spend(${month}::date) as spent`.execute(trx);
      const spent = BigInt(rows[0]?.spent ?? 0);
      return {
        ceilingUsd: ceiling === null ? null : Number(ceiling) / 1e6,
        month: month.slice(0, 7),
        spentUsd: Number(spent) / 1e6,
        reached: ceiling !== null && spent >= ceiling,
      };
    });
  }

  /** A new ceiling tells staff afresh when it's reached, even in a month that already reached the old one. */
  async saveAiCeiling(staffId: string, req: SaveAiCeilingRequest): Promise<void> {
    await this.db.run(async (trx) => {
      const value = req.ceilingUsd === null ? '' : (req.ceilingUsd * 1_000_000).toFixed(0);
      for (const [key, v] of [
        [AI_CEILING_SETTING, value],
        ['ai_ceiling_alerted_month', ''],
      ] as const) {
        await trx
          .insertInto('app.system_setting')
          .values({ key, value: v })
          .onConflict((oc) => oc.column('key').doUpdateSet({ value: v, updated_at: sql`now()` }))
          .execute();
      }
      await this.log(trx, staffId, 'ai_ceiling.save', null, { ceilingUsd: req.ceilingUsd });
    });
  }

  // ----- Staff log (OPS-01) -------------------------------------------------------------------------

  /**
   * What staff did, newest first. The cursor is the last row's time, at the database's precision, and id. Admins and
   * owners only: the database checks the role again before saying who each person is.
   */
  async staffLog(staffId: string, q: z.output<typeof AdminLogQuery>): Promise<AdminLogPageDto> {
    const after = q.cursor ? decodeLogCursor(q.cursor) : null;
    return this.db.run(async (trx) => {
      const { rows: staff } = await sql<{ user_id: string; email: string; display_name: string }>`
        select * from app.admin_log_staff(${staffId}::uuid)`
        .execute(trx)
        .catch((e: { code?: string }) => {
          if (e.code === '42501') throw new AppError(403, 'forbidden', 'This needs the admin role');
          throw e;
        });
      let query = trx
        .selectFrom('app.admin_log as l')
        .select([
          'l.id',
          'l.at',
          sql<string>`l.at::text`.as('at_text'),
          'l.staff_id',
          'l.action',
          'l.subject',
          'l.detail',
        ])
        .orderBy('l.at', 'desc')
        .orderBy('l.id', 'desc')
        .limit(q.limit + 1);
      if (after)
        query = query.where(sql<boolean>`(l.at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)`);
      if (q.action) query = query.where('l.action', '=', q.action);
      if (q.staffId) query = query.where('l.staff_id', '=', q.staffId);
      if (q.subject) query = query.where('l.subject', '=', q.subject);
      if (q.from) query = query.where(sql<boolean>`l.at >= (${q.from}::date)::timestamp at time zone 'UTC'`);
      if (q.to) query = query.where(sql<boolean>`l.at < (${q.to}::date + 1)::timestamp at time zone 'UTC'`);
      const rows = await query.execute();
      const page = rows.slice(0, q.limit);
      const who = new Map(staff.map((p) => [p.user_id, p]));
      const last = page[page.length - 1];
      return {
        data: page.map((r) => ({
          id: r.id,
          at: r.at.toISOString(),
          staffId: r.staff_id,
          staffEmail: who.get(r.staff_id)?.email ?? null,
          staffName: who.get(r.staff_id)?.display_name || null,
          action: r.action,
          subject: r.subject,
          detail: (r.detail ?? {}) as Record<string, unknown>,
        })),
        nextCursor: rows.length > q.limit && last ? encodeLogCursor(last.at_text, last.id) : null,
        staff: staff.map((p) => ({ userId: p.user_id, email: p.email, displayName: p.display_name })),
      };
    });
  }

  // ----- Analytics --------------------------------------------------------------------------------

  async importFailures(days: number): Promise<ImportFailureRowDto[]> {
    return this.db.run(async (trx) => {
      const { rows } = await sql<{
        institution: string;
        file_type: string;
        batches: string;
        failed: string;
        needed_mapping: string;
        rows_failed: string;
      }>`select * from app.admin_import_failures(${days}::int)`.execute(trx);
      return rows.map((r) => ({
        institution: r.institution,
        fileType: r.file_type,
        batches: Number(r.batches),
        failed: Number(r.failed),
        neededMapping: Number(r.needed_mapping),
        rowsFailed: Number(r.rows_failed),
      }));
    });
  }

  async aiAccuracy(days: number): Promise<AiAccuracyRowDto[]> {
    return this.db.run(async (trx) => {
      const { rows } = await sql<{
        task: string;
        provider: string;
        model: string;
        calls: string;
        failures: string;
        accepted: string;
        edited: string;
        rejected: string;
        cost_micro_usd: string;
      }>`select * from app.admin_ai_accuracy(${days}::int)`.execute(trx);
      return rows.map((r) => ({
        task: r.task,
        provider: r.provider,
        model: r.model,
        calls: Number(r.calls),
        failures: Number(r.failures),
        accepted: Number(r.accepted),
        edited: Number(r.edited),
        rejected: Number(r.rejected),
        costMicroUsd: String(r.cost_micro_usd),
      }));
    });
  }

  // ----- Support requests -------------------------------------------------------------------------

  async supportRequests(status: 'open' | 'closed'): Promise<AdminSupportRequestDto[]> {
    return this.db.run(async (trx) => {
      const { rows } = await sql<{
        id: string;
        email: string;
        kind: string;
        subject: string;
        body: string;
        context: Record<string, unknown>;
        has_screenshot: boolean;
        status: string;
        created_at: Date;
        workspace_id: string | null;
      }>`select * from app.admin_support_requests(${status})`.execute(trx);
      return rows.map((r) => ({
        id: r.id,
        email: r.email,
        kind: r.kind,
        subject: r.subject,
        body: r.body,
        context: r.context,
        hasScreenshot: r.has_screenshot,
        status: r.status,
        createdAt: r.created_at.toISOString(),
        workspaceId: r.workspace_id,
      }));
    });
  }

  async supportScreenshot(id: string): Promise<Buffer> {
    return this.db.run(async (trx) => {
      const { rows } = await sql<{ shot: Buffer | null }>`
        select app.admin_support_screenshot(${id}::uuid) as shot`.execute(trx);
      const shot = rows[0]?.shot;
      if (!shot) throw notFound('Screenshot');
      return shot;
    });
  }

  async closeSupportRequest(staffId: string, id: string): Promise<void> {
    await this.db.run(async (trx) => {
      await sql`select app.admin_close_support_request(${id}::uuid)`.execute(trx);
      await this.log(trx, staffId, 'support_request.close', id);
    });
  }

  // ----- Support access (OPS-02) ------------------------------------------------------------------

  /** Refuses unless the owner has let support in, and tells them each time someone looks. */
  async supportView(staffId: string, workspaceId: string): Promise<SupportViewDto> {
    const grant = await this.db.run(async (trx) => {
      const { rows } = await sql<{ granted_by: string; expires_at: Date }>`
        select granted_by, expires_at from app.admin_support_grant(${workspaceId}::uuid)`.execute(trx);
      const g = rows[0];
      if (!g) return null;
      await sql`select app.log_support_access(${workspaceId}::uuid, ${g.granted_by}::uuid, ${staffId}::uuid, 'summary')`.execute(
        trx,
      );
      return g;
    });
    // The same answer as a workspace that doesn't exist.
    if (!grant) throw notFound('Workspace');
    return this.support.run(workspaceId, grant.granted_by, async (trx) => {
      const workspace = await trx
        .selectFrom('app.workspace')
        .select(['id', 'name', 'base_currency'])
        .where('id', '=', workspaceId)
        .executeTakeFirstOrThrow();
      const entities = await trx
        .selectFrom('app.entity')
        .select(['id', 'type', 'name', 'functional_currency'])
        .where('workspace_id', '=', workspaceId)
        .execute();
      const imports = await trx
        .selectFrom('app.import_batch')
        .select([
          'id',
          'status',
          'file_type',
          'rows_read',
          'rows_added',
          'rows_failed',
          'mapping_source',
          'created_at',
        ])
        .where('workspace_id', '=', workspaceId)
        .orderBy('created_at', 'desc')
        .limit(25)
        .execute();
      const events = await trx
        .selectFrom('app.ai_event')
        .select(['task', 'provider', 'model', 'outcome', 'user_action', 'created_at'])
        .where('workspace_id', '=', workspaceId)
        .orderBy('created_at', 'desc')
        .limit(25)
        .execute();
      return {
        workspace: { id: workspace.id, name: workspace.name, baseCurrency: workspace.base_currency },
        expiresAt: grant.expires_at.toISOString(),
        entities: entities.map((e) => ({
          id: e.id,
          type: e.type,
          name: e.name,
          currency: e.functional_currency,
        })),
        imports: imports.map((b) => ({
          id: b.id,
          status: b.status,
          fileType: b.file_type,
          rowsRead: b.rows_read,
          rowsAdded: b.rows_added,
          rowsFailed: b.rows_failed,
          mappingSource: b.mapping_source,
          createdAt: b.created_at.toISOString(),
        })),
        aiEvents: events.map((e) => ({
          task: e.task,
          provider: e.provider,
          model: e.model,
          outcome: e.outcome,
          userAction: e.user_action,
          createdAt: e.created_at.toISOString(),
        })),
      };
    });
  }

  // ----- Reference data (OPS-05) ------------------------------------------------------------------

  async merchants(query: string) {
    return this.db.run(async (trx) => {
      const rows = await trx
        .selectFrom('ref.merchant')
        .selectAll()
        .where('display_name', 'ilike', `%${query.replace(/[%_\\]/g, '')}%`)
        .orderBy('display_name')
        .limit(100)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        displayName: r.display_name,
        matchKey: r.match_key,
        mcc: r.mcc,
        categoryHint: r.category_hint,
        version: r.version,
        staffEditedAt: iso(r.staff_edited_at),
      }));
    });
  }

  async saveMerchant(staffId: string, req: SaveMerchantRequest): Promise<void> {
    await this.db.run(async (trx) => {
      const values = {
        display_name: req.displayName,
        match_key: req.matchKey.toUpperCase(),
        mcc: req.mcc ?? null,
        category_hint: req.categoryHint ?? null,
        // The reference loader leaves it as saved here (migration 0078).
        staff_edited_at: sql<Date>`now()`,
      };
      await trx
        .insertInto('ref.merchant')
        .values({ id: req.id, ...values })
        .onConflict((oc) =>
          oc.column('id').doUpdateSet({
            ...values,
            version: sql`ref.merchant.version + 1`,
            updated_at: sql`now()`,
          }),
        )
        .execute();
      await this.log(trx, staffId, 'reference.merchant.save', req.id);
    });
  }

  async mileageRates() {
    return this.db.run(async (trx) => {
      const rows = await trx
        .selectFrom('ref.mileage_rate')
        .selectAll()
        .orderBy('country')
        .orderBy('effective_from', 'desc')
        .limit(100)
        .execute();
      return rows.map((r) => ({
        country: r.country,
        effectiveFrom: String(r.effective_from).slice(0, 10),
        tenthsOfCent: r.tenths_of_cent,
        source: r.source,
        staffEditedAt: iso(r.staff_edited_at),
      }));
    });
  }

  async saveMileageRate(staffId: string, req: SaveMileageRateRequest): Promise<void> {
    await this.db.run(async (trx) => {
      await sql`
        insert into ref.mileage_rate as m (country, effective_from, tenths_of_cent, source, staff_edited_at)
        values (${req.country.toUpperCase()}, ${req.effectiveFrom}::date, ${req.tenthsOfCent}, ${req.source}, now())
        on conflict (country, effective_from) do update
          set tenths_of_cent = excluded.tenths_of_cent, source = excluded.source,
              version = m.version + 1, updated_at = now(), staff_edited_at = now()`.execute(trx);
      await this.log(trx, staffId, 'reference.mileage.save', `${req.country}:${req.effectiveFrom}`, {
        tenthsOfCent: req.tenthsOfCent,
      });
    });
  }

  async taxLines(): Promise<AdminTaxLineDto[]> {
    return this.db.run(async (trx) => {
      const rows = await trx
        .selectFrom('ref.tax_line')
        .selectAll()
        .orderBy('country')
        .orderBy('sort_order')
        .orderBy('code')
        .execute();
      return rows.map((r) => ({
        country: r.country,
        code: r.code,
        form: r.form,
        line: r.line,
        label: r.label,
        sortOrder: r.sort_order,
        deductibleBps: r.deductible_bps,
        version: Number(r.version),
        staffEditedAt: iso(r.staff_edited_at),
      }));
    });
  }

  /**
   * Adds a tax line or changes one, by (country, code). Categories hold the code (`ledger_account.tax_line_code`) and
   * the Schedule C and E reports pick lines by form, so an existing line keeps its form: moving it would move every
   * category mapped to it onto another schedule. There's no delete for the same reason: a category may hold the code.
   */
  async saveTaxLine(staffId: string, req: SaveTaxLineRequest): Promise<void> {
    await this.db.run(async (trx) => {
      const existing = await trx
        .selectFrom('ref.tax_line')
        .select('form')
        .where('country', '=', req.country)
        .where('code', '=', req.code)
        .executeTakeFirst();
      if (existing && existing.form !== req.form)
        throw new AppError(
          409,
          'tax_line.form_fixed',
          'A tax line stays on its form. Add a line with a new code for the other form instead.',
        );
      await sql`
        insert into ref.tax_line as t (country, code, form, line, label, sort_order, deductible_bps, staff_edited_at)
        values (${req.country}, ${req.code}, ${req.form}, ${req.line}, ${req.label}, ${req.sortOrder},
                ${req.deductibleBps}, now())
        on conflict (country, code) do update
          set line = excluded.line, label = excluded.label, sort_order = excluded.sort_order,
              deductible_bps = excluded.deductible_bps,
              version = t.version + 1, updated_at = now(), staff_edited_at = now()`.execute(trx);
      await this.log(trx, staffId, 'reference.tax_line.save', `${req.country}:${req.code}`, {
        created: !existing,
        deductibleBps: req.deductibleBps,
      });
    });
  }

  async importProfiles(): Promise<AdminImportProfileDto[]> {
    return this.db.run(async (trx) => {
      const rows = await trx
        .selectFrom('ref.import_profile')
        .selectAll()
        .orderBy('name')
        .limit(500)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        institution: r.institution,
        source: r.source,
        fingerprint: r.fingerprint,
        mapping: r.mapping as unknown as AdminImportProfileDto['mapping'],
        version: r.version,
        staffEditedAt: iso(r.staff_edited_at),
      }));
    });
  }

  /**
   * A bank's layout for every workspace, by id (IMP-04, OPS-05). The importer uses it for a file of this fingerprint
   * when the workspace has none of its own. A sample of the file gives the fingerprint the importer would.
   */
  async saveImportProfile(staffId: string, req: SaveImportProfileRequest): Promise<{ fingerprint: string }> {
    const fp = req.fingerprint ?? sampleFingerprint(req.sample!);
    await this.db.run(async (trx) => {
      const taken = await trx
        .selectFrom('ref.import_profile')
        .select('id')
        .where('fingerprint', '=', fp)
        .where('id', '<>', req.id)
        .executeTakeFirst();
      if (taken)
        throw new AppError(
          409,
          'import_profile.fingerprint_taken',
          `Files of this shape already have a layout: ${taken.id}. Change that one instead.`,
        );
      const values = {
        name: req.name,
        institution: req.institution || null,
        source: req.source,
        fingerprint: fp,
        mapping: JSON.stringify(req.mapping),
        staff_edited_at: sql<Date>`now()`,
      };
      await trx
        .insertInto('ref.import_profile')
        .values({ id: req.id, ...values })
        .onConflict((oc) =>
          oc.column('id').doUpdateSet({
            ...values,
            version: sql`ref.import_profile.version + 1`,
            updated_at: sql`now()`,
          }),
        )
        .execute();
      await this.log(trx, staffId, 'reference.import_profile.save', req.id, { fingerprint: fp });
    });
    return { fingerprint: fp };
  }

  async deleteImportProfile(staffId: string, id: string): Promise<void> {
    await this.db.run(async (trx) => {
      const res = await trx.deleteFrom('ref.import_profile').where('id', '=', id).executeTakeFirst();
      if (!res.numDeletedRows) throw notFound('Import profile');
      await this.log(trx, staffId, 'reference.import_profile.delete', id);
    });
  }
}

/** The fingerprint the importer gives a file whose first lines are these (`sheetFingerprint`). */
export function sampleFingerprint(sample: { fileType: 'csv' | 'xlsx'; text: string }): string {
  const fp = sheetFingerprint([parseDelimited(sample.text)], sample.fileType);
  if (!fp) throw unprocessable('import_profile.sample', 'That sample has no rows to read');
  return fp;
}
