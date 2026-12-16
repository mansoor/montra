/* eslint-disable @typescript-eslint/no-explicit-any -- test responses are untyped JSON */
import { createHmac, randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { todayIn } from '@montra/domain';
import { fingerprint } from '@montra/importers';
import { loadConfig } from '../src/config.js';
import { AwsKms } from '../src/crypto/crypto.service.js';
import { MAIL_PORT, type MemoryMail } from '../src/mail/mail.service.js';
import { verifyStripeSignature } from '../src/ops/billing.port.js';
import { BillingService } from '../src/ops/billing.service.js';
import { scrubEvent } from '../src/ops/errors.js';
import { AppVersionInterceptor, MIN_PHONE_APP_VERSION } from '../src/ops/metrics.js';
import { OpsJobs } from '../src/ops/ops-jobs.js';
import { StatusService, workerStates } from '../src/ops/support.service.js';
import { OwnershipService } from '../src/data/ownership.service.js';
import { ADMIN_URL } from './env.js';
import { startHarness, type Client, type Harness } from './harness.js';

// Running the service (UP-12, OPS-01..09, NFR-13; ADR-0020).
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });
const today = todayIn('UTC');
const usd = (amount: string) => ({ amount, currency: 'USD' });
const WEBHOOK_SECRET = 'whsec_test_secret_only_used_here';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/iZvQWQAAAABJRU5ErkJggg==',
  'base64',
);

let admin: pg.Client;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
});
afterAll(() => admin.end());

async function newWorkspace(c: Client, type: 'household' | 'freelancer' = 'household') {
  const res = await c.post('/v1/workspaces', {
    name: 'Ops test',
    type,
    baseCurrency: 'USD',
    timeZone: 'UTC',
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

const userId = async (email: string) =>
  (await admin.query(`select id from app.app_user where email = $1`, [email])).rows[0].id as string;

async function makeStaff(c: Client, email: string, role: 'support' | 'admin') {
  await c.get('/v1/me');
  await admin.query(`insert into app.staff_user (user_id, role) values ($1, $2) on conflict do nothing`, [
    await userId(email),
    role,
  ]);
}

describe('plans switched off (self-hosted, development)', () => {
  let h: Harness;
  let c: Client;
  let ws: string;

  beforeAll(async () => {
    h = await startHarness();
    c = h.as('off@example.com');
    ws = await newWorkspace(c);
  });
  afterAll(() => h.close());

  it('lets everyone have everything', async () => {
    const billing = (await c.get(`/v1/workspaces/${ws}/billing`)).body;
    expect(billing).toMatchObject({
      mode: 'off',
      plan: 'free',
      planName: 'Free',
      features: { businessEntities: true, rentalEntities: true },
      entitlements: {
        features: ['payroll', 'staffTime', 'scans', 'voice', 'ownStorage', 'familyVault', 'bankFeeds'],
        aiMonthlyMicroUsd: null,
      },
      canManage: true,
    });
    const entity = await c.post(`/v1/workspaces/${ws}/entities`, { type: 'business', name: 'Allowed' });
    expect(entity.status).toBe(201);
  });

  it('has no way to buy anything', async () => {
    const res = await c.post(`/v1/workspaces/${ws}/billing/checkout`, { plan: 'pro', interval: 'month' });
    expect(res.status).toBe(404);
  });
});

describe('plans and billing (UP-12, OPS-08)', () => {
  let h: Harness;
  let c: Client;
  let ws: string;
  const stripe = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  let subscription: Record<string, unknown>;
  const realFetch = globalThis.fetch;
  let eventNo = 0;

  /** Signed exactly as the provider signs it. */
  const deliver = async (
    type: string,
    object: Record<string, unknown>,
    opts: { secret?: string; id?: string } = {},
  ) => {
    const body = JSON.stringify({ id: opts.id ?? `evt_${++eventNo}`, type, data: { object } });
    const t = Math.trunc(Date.now() / 1000);
    const sig = createHmac('sha256', opts.secret ?? WEBHOOK_SECRET)
      .update(`${t}.${body}`)
      .digest('hex');
    return h.app.inject({
      method: 'POST',
      url: '/v1/billing/stripe/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` },
      payload: body,
    });
  };

  const paid = (over: Record<string, unknown> = {}) => ({
    id: 'sub_1',
    customer: 'cus_1',
    status: 'active',
    cancel_at_period_end: false,
    trial_end: null,
    metadata: { workspace_id: ws },
    items: {
      data: [
        { current_period_end: 1_900_000_000, price: { id: 'price_month', recurring: { interval: 'month' } } },
      ],
    },
    ...over,
  });

  beforeAll(async () => {
    h = await startHarness({
      BILLING_MODE: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_only_used_here',
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });
    // ADR-0049: prices are on the plan's version, where the owner adds them, not in configuration.
    await admin.query(
      `insert into app.plan_price (plan_version_id, provider, billing_interval, price_ref, amount_minor, currency)
       select v.id, 'stripe', p.billing_interval, p.price_ref, p.amount, 'USD'
         from app.plan_version v,
              (values ('month', 'price_month', 900), ('year', 'price_year', 9000)) p (billing_interval, price_ref, amount)
        where v.plan_key = 'pro' and v.version = 1
       on conflict do nothing`,
    );
    c = h.as('paying@example.com');
    ws = await newWorkspace(c);
    subscription = paid();
    stripe.mockImplementation(async (url) => {
      const path = new URL(url).pathname;
      if (path === '/v1/checkout/sessions') {
        return new Response(JSON.stringify({ url: 'https://checkout.example/session' }), { status: 200 });
      }
      if (path === '/v1/billing_portal/sessions') {
        return new Response(JSON.stringify({ url: 'https://portal.example/session' }), { status: 200 });
      }
      return new Response(JSON.stringify(subscription), { status: 200 });
    });
    // Everything else, such as the local database, doesn't go through fetch.
    vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) =>
      String(url).startsWith('https://api.stripe.com') ? stripe(String(url), init) : realFetch(url, init),
    );
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await h.close();
  });
  afterEach(() => stripe.mockClear());

  const billing = async () => (await c.get(`/v1/workspaces/${ws}/billing`)).body;
  const quota = async () =>
    (await admin.query(`select storage_quota_bytes from app.workspace where id = $1`, [ws])).rows[0]
      .storage_quota_bytes as string;

  it('starts free: personal books yes, business and rental books no', async () => {
    expect(await billing()).toMatchObject({
      mode: 'stripe',
      plan: 'free',
      features: { businessEntities: false, rentalEntities: false },
    });
    for (const type of ['business', 'rental']) {
      const res = await c.post(`/v1/workspaces/${ws}/entities`, { type, name: 'Not yet' });
      expect(res.status).toBe(402);
      expect(res.body.code).toBe('plan.required');
    }
  });

  it('sends the owner to checkout, with a trial, and no card details come near us', async () => {
    const res = await c.post(`/v1/workspaces/${ws}/billing/checkout`, { plan: 'pro', interval: 'year' });
    expect(res.status).toBe(201);
    expect(res.body.url).toBe('https://checkout.example/session');
    const form = new URLSearchParams(String(stripe.mock.calls[0]![1]!.body));
    expect(form.get('line_items[0][price]')).toBe('price_year');
    expect(form.get('subscription_data[trial_period_days]')).toBe('14');
    expect(form.get('subscription_data[metadata][workspace_id]')).toBe(ws);
    expect(form.get('customer_email')).toBe('paying@example.com');
  });

  it('refuses a webhook with the wrong signature, and an old one', async () => {
    const bad = await deliver('customer.subscription.updated', paid(), { secret: 'whsec_wrong' });
    expect(bad.statusCode).toBe(400);
    expect((await billing()).plan).toBe('free');
    const body = Buffer.from('{}');
    const old = Math.trunc(Date.now() / 1000) - 3600;
    const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${old}.`).update(body).digest('hex');
    expect(() => verifyStripeSignature(body, `t=${old},v1=${sig}`, WEBHOOK_SECRET)).toThrow();
    expect(() => verifyStripeSignature(body, undefined, WEBHOOK_SECRET)).toThrow();
    expect(() => verifyStripeSignature(body, 't=abc,v1=00', WEBHOOK_SECRET)).toThrow();
  });

  it('turns Pro on from a signed event, reading the current state back from the provider', async () => {
    const res = await deliver('customer.subscription.created', paid({ status: 'incomplete' }));
    expect(res.statusCode).toBe(200);
    // The event said incomplete, but the provider now says active, which is what counts.
    expect(stripe.mock.calls[0]![0]).toContain('/v1/subscriptions/sub_1');
    expect(await billing()).toMatchObject({
      plan: 'pro',
      planName: 'Pro',
      status: 'active',
      provider: 'stripe',
      interval: 'month',
      features: { businessEntities: true, rentalEntities: true },
      entitlements: { businessBooks: 10, rentalPortfolios: 10, storageBytes: String(50n * 1024n ** 3n) },
    });
    expect(String(await quota())).toBe(String(50n * 1024n * 1024n * 1024n));
    const entity = await c.post(`/v1/workspaces/${ws}/entities`, { type: 'business', name: 'Now allowed' });
    expect(entity.status).toBe(201);
  });

  it('handles each event once', async () => {
    subscription = paid({ status: 'past_due' });
    await deliver('invoice.payment_failed', { subscription: 'sub_1' }, { id: 'evt_once' });
    const first = (await billing()).graceUntil as string;
    expect(first).toBeTruthy();
    subscription = paid({ status: 'active' });
    await deliver('invoice.paid', { subscription: 'sub_1' }, { id: 'evt_once' });
    expect((await billing()).status).toBe('past_due');
  });

  it('gives a failed payment 14 days, keeps them when it fails again, and clears them when paid', async () => {
    const before = (await billing()).graceUntil as string;
    const days = (Date.parse(before) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);
    expect((await billing()).plan).toBe('pro');
    subscription = paid({ status: 'past_due' });
    await deliver('invoice.payment_failed', { subscription: 'sub_1' });
    expect((await billing()).graceUntil).toBe(before);
    subscription = paid({ status: 'active' });
    await deliver('invoice.paid', { subscription: 'sub_1' });
    expect(await billing()).toMatchObject({ status: 'active', graceUntil: null });
  });

  it('notices a lapse by itself if the grace runs out with no word from the provider', async () => {
    subscription = paid({ status: 'past_due' });
    await deliver('invoice.payment_failed', { subscription: 'sub_1' });
    await admin.query(
      `update app.subscription set grace_until = now() - interval '1 hour' where workspace_id = $1`,
      [ws],
    );
    // The clock alone is enough, before the sweep has run.
    expect((await billing()).plan).toBe('free');
    expect(await h.app.get(BillingService).sweep()).toBe(1);
    expect(await billing()).toMatchObject({ plan: 'free', status: 'canceled' });
    expect(String(await quota())).toBe(String(5n * 1024n * 1024n * 1024n));
  });

  it('leaves books already there alone when a plan lapses', async () => {
    const entities = (await c.get(`/v1/workspaces/${ws}/entities`)).body.data;
    const business = entities.find((e: any) => e.type === 'business');
    expect(business.name).toBe('Now allowed');
    const account = await c.post(`/v1/workspaces/${ws}/accounts`, {
      name: 'Still works',
      kind: 'checking',
      entityId: business.id,
      openingBalance: usd('100'),
      openingDate: today,
    });
    expect(account.status).toBe(201);
    const more = await c.post(`/v1/workspaces/${ws}/entities`, { type: 'business', name: 'One more' });
    expect(more.status).toBe(402);
  });

  it('keeps a backup possible on a lapsed plan', async () => {
    const res = await c.post(`/v1/workspaces/${ws}/backups`, {});
    expect(res.status).toBe(201);
  });

  it('gives a workspace only one trial', async () => {
    await c.post(`/v1/workspaces/${ws}/billing/checkout`, { plan: 'pro', interval: 'month' });
    const form = new URLSearchParams(String(stripe.mock.calls[0]![1]!.body));
    expect(form.get('subscription_data[trial_period_days]')).toBeNull();
    expect(form.get('customer')).toBe('cus_1');
  });

  it('opens the portal for invoices and cancelling', async () => {
    const res = await c.post(`/v1/workspaces/${ws}/billing/portal`);
    expect(res.body.url).toBe('https://portal.example/session');
  });

  it('stops at the limit, even on Pro', async () => {
    subscription = paid({ status: 'active' });
    await deliver('customer.subscription.updated', paid());
    for (let i = 0; i < 9; i++) {
      await c.post(`/v1/workspaces/${ws}/entities`, { type: 'business', name: `Biz ${i}` });
    }
    const res = await c.post(`/v1/workspaces/${ws}/entities`, { type: 'business', name: 'Too many' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('plan.limit');
  });

  it('lets only the owner manage it', async () => {
    const partnerEmail = 'partner-billing@example.com';
    const partner = h.as(partnerEmail);
    await partner.get('/v1/me');
    await admin.query(
      `insert into app.workspace_member (workspace_id, user_id, role, status) values ($1, $2, 'partner', 'active')`,
      [ws, await userId(partnerEmail)],
    );
    expect((await partner.get(`/v1/workspaces/${ws}/billing`)).body.canManage).toBe(false);
    expect(
      (await partner.post(`/v1/workspaces/${ws}/billing/checkout`, { plan: 'pro', interval: 'month' }))
        .status,
    ).toBe(403);
    expect((await partner.post(`/v1/workspaces/${ws}/billing/portal`)).status).toBe(403);
  });

  it('ignores a subscription it can’t attach to anything', async () => {
    subscription = paid({ id: 'sub_stranger', customer: 'cus_stranger', metadata: {} });
    const res = await deliver('customer.subscription.created', subscription);
    expect(res.statusCode).toBe(200);
    const row = await admin.query(`select 1 from app.subscription where subscription_ref = 'sub_stranger'`);
    expect(row.rows).toEqual([]);
  });
});

describe('the staff console (OPS-01, ADR-0020)', () => {
  let h: Harness;
  let staff: Client;
  let adminStaff: Client;
  let owner: Client;
  let ws: string;
  let ownerId: string;

  beforeAll(async () => {
    h = await startHarness();
    staff = h.as('support-staff@example.com');
    adminStaff = h.as('admin-staff@example.com');
    owner = h.as('console-owner@example.com');
    ws = await newWorkspace(owner);
    ownerId = await userId('console-owner@example.com');
    await makeStaff(staff, 'support-staff@example.com', 'support');
    await makeStaff(adminStaff, 'admin-staff@example.com', 'admin');
  });
  afterAll(() => h.close());

  it('doesn’t exist for anyone else', async () => {
    for (const path of ['me', 'accounts?q=console', 'flags', `support/${ws}`]) {
      const res = await owner.get(`/v1/admin/${path}`);
      expect(res.status).toBe(404);
    }
    const unsigned = await h.app.inject({ method: 'GET', url: '/v1/admin/me' });
    expect(unsigned.statusCode).toBe(401);
  });

  it('finds an account: people and plans, and nothing about money', async () => {
    expect((await staff.get('/v1/admin/me')).body.role).toBe('support');
    const found = (await staff.get('/v1/admin/accounts?q=console-owner')).body.data;
    expect(found).toEqual([
      expect.objectContaining({
        id: ownerId,
        email: 'console-owner@example.com',
        workspaces: 1,
        deletedAt: null,
      }),
    ]);
    const workspaces = (await staff.get(`/v1/admin/accounts/${ownerId}/workspaces`)).body.data;
    expect(workspaces[0]).toMatchObject({
      id: ws,
      plan: 'free',
      role: 'owner',
      members: 1,
      supportUntil: null,
    });
    expect(JSON.stringify(workspaces)).not.toMatch(/balance|amount|payee/i);
  });

  it('treats search wildcards as text', async () => {
    expect((await staff.get(`/v1/admin/accounts?q=${encodeURIComponent('%%')}`)).body.data).toEqual([]);
    expect((await staff.get(`/v1/admin/accounts?q=${encodeURIComponent('__')}`)).body.data).toEqual([]);
  });

  it('keeps changes to the admin role, and logs them', async () => {
    const set = { plan: 'pro', reason: 'Beta tester', until: '2099-12-31' };
    expect((await staff.put(`/v1/admin/workspaces/${ws}/plan`, set)).status).toBe(403);
    expect((await adminStaff.put(`/v1/admin/workspaces/${ws}/plan`, set)).status).toBe(204);
    const row = (await staff.get(`/v1/admin/accounts/${ownerId}/workspaces`)).body.data[0];
    // ADR-0049 §4: a given plan, until a date.
    expect(row).toMatchObject({ plan: 'pro', planName: 'Pro', status: 'active', provider: 'comp' });
    const log = await admin.query(`select action, detail from app.admin_log where subject = $1`, [ws]);
    expect(log.rows[0]).toMatchObject({
      action: 'plan.give',
      detail: { plan: 'pro', reason: 'Beta tester', until: '2099-12-31' },
    });
    expect(
      (await adminStaff.put(`/v1/admin/workspaces/${ws}/plan`, { plan: 'pro', reason: 'x' })).status,
    ).toBe(400);
  });

  it('shows the staff log to admins and owners, with who did it', async () => {
    expect((await owner.get('/v1/admin/log')).status).toBe(404);
    expect((await staff.get('/v1/admin/log')).status).toBe(403);
    const page = (await adminStaff.get(`/v1/admin/log?subject=${ws}`)).body;
    expect(page.data[0]).toMatchObject({
      action: 'plan.give',
      subject: ws,
      staffEmail: 'admin-staff@example.com',
      detail: { plan: 'pro', reason: 'Beta tester' },
    });
    expect(page.staff.map((s: any) => s.email)).toContain('admin-staff@example.com');
    expect((await adminStaff.get(`/v1/admin/log?subject=${ws}&action=flag.save`)).body.data).toEqual([]);
    expect((await adminStaff.get(`/v1/admin/log?subject=${ws}&from=2099-01-01`)).body.data).toEqual([]);
    expect((await adminStaff.get(`/v1/admin/log?subject=${ws}&to=${today}`)).body.data).toHaveLength(1);
  });

  it('pages the staff log by time and id, even when times tie', async () => {
    const subject = `paging-${Date.now()}`;
    const staffId = await userId('admin-staff@example.com');
    await admin.query(
      `insert into app.admin_log (staff_id, action, subject, at)
       select $1, 'flag.save', $2, now() from generate_series(1, 5)`,
      [staffId, subject],
    );
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: any = await adminStaff.get(
        `/v1/admin/log?subject=${subject}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(res.status).toBe(200);
      seen.push(...res.body.data.map((r: any) => r.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect((await adminStaff.get('/v1/admin/log?cursor=nonsense')).status).toBe(400);
  });

  it('won’t override a plan someone is paying for', async () => {
    const paying = await newWorkspace(owner);
    await admin.query(
      `insert into app.subscription (workspace_id, plan, status, provider, subscription_ref)
       values ($1, 'pro', 'active', 'stripe', $2)`,
      [paying, `sub_${paying}`],
    );
    const res = await adminStaff.put(`/v1/admin/workspaces/${paying}/plan`, {
      plan: 'free',
      reason: 'Trying it',
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('billing.provider_managed');
  });

  it('runs feature flags, with overrides reaching the workspace', async () => {
    const flag = { key: 'new.thing', enabled: true, rollout: 100, note: 'Testing' };
    expect((await staff.put('/v1/admin/flags', flag)).status).toBe(403);
    expect((await adminStaff.put('/v1/admin/flags', flag)).status).toBe(204);
    expect((await staff.get('/v1/admin/flags')).body.data).toEqual([
      expect.objectContaining({ key: 'new.thing' }),
    ]);
    expect((await owner.get(`/v1/workspaces/${ws}/billing`)).body.flags['new.thing']).toBe(true);
    await admin.query(
      `insert into app.feature_flag_override (key, workspace_id, enabled) values ('new.thing', $1, false)`,
      [ws],
    );
    expect((await owner.get(`/v1/workspaces/${ws}/billing`)).body.flags['new.thing']).toBe(false);
    expect((await adminStaff.delete('/v1/admin/flags/new.thing')).status).toBe(204);
    expect((await owner.get(`/v1/workspaces/${ws}/billing`)).body.flags['new.thing']).toBeUndefined();
  });

  it('shows import failures by bank format, with nothing about whose they were', async () => {
    const res = await staff.get('/v1/admin/analytics/imports?days=30');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect((await staff.get('/v1/admin/analytics/imports?days=9999')).status).toBe(400);
    expect((await staff.get('/v1/admin/analytics/ai')).status).toBe(200);
  });

  it('edits reference data without a release (OPS-05)', async () => {
    const merchant = {
      id: 'test-cafe',
      displayName: 'Test Cafe',
      matchKey: 'test cafe',
      categoryHint: 'Dining out',
    };
    expect((await staff.put('/v1/admin/reference/merchants', merchant)).status).toBe(403);
    expect((await adminStaff.put('/v1/admin/reference/merchants', merchant)).status).toBe(204);
    await adminStaff.put('/v1/admin/reference/merchants', { ...merchant, displayName: 'Test Café' });
    const rows = (await staff.get('/v1/admin/reference/merchants?q=test%20caf')).body.data;
    expect(rows).toEqual([
      expect.objectContaining({ displayName: 'Test Café', matchKey: 'TEST CAFE', version: 2 }),
    ]);
    const rate = { country: 'US', effectiveFrom: '2030-01-01', tenthsOfCent: 800, source: 'Test' };
    expect((await adminStaff.put('/v1/admin/reference/mileage-rates', rate)).status).toBe(204);
    const rates = (await staff.get('/v1/admin/reference/mileage-rates')).body.data;
    expect(rates).toEqual(
      expect.arrayContaining([expect.objectContaining({ effectiveFrom: '2030-01-01', tenthsOfCent: 800 })]),
    );
    // Saved here, so the reference loader leaves them as staff left them (migration 0078).
    expect(rows[0].staffEditedAt).not.toBeNull();
    expect(rates.find((r: any) => r.effectiveFrom === '2030-01-01').staffEditedAt).not.toBeNull();
    await admin.query(`delete from ref.merchant where id = 'test-cafe'`);
    await admin.query(`delete from ref.mileage_rate where effective_from = '2030-01-01'`);
  });

  it('adds and changes tax lines, which stay on their form and are never deleted (OPS-05)', async () => {
    const line = {
      country: 'us',
      code: 'us_sch_c_test',
      form: 'schedule_c',
      line: '27b',
      label: 'Test line',
      sortOrder: 999,
      deductibleBps: 5000,
    };
    const path = '/v1/admin/reference/tax-lines';
    expect((await owner.get(path)).status).toBe(404);
    expect((await owner.put(path, line)).status).toBe(404);
    expect((await staff.put(path, line)).status).toBe(403);
    for (const bad of [
      { ...line, deductibleBps: 10001 },
      { ...line, form: 'form_1040' },
      { ...line, country: 'USA' },
      { ...line, code: 'has space' },
      { ...line, label: '' },
    ])
      expect((await adminStaff.put(path, bad)).status).toBe(400);
    try {
      expect((await adminStaff.put(path, line)).status).toBe(204);
      await adminStaff.put(path, { ...line, label: 'Test line, changed', deductibleBps: 10000 });
      const rows = (await staff.get(path)).body.data;
      const saved = rows.find((r: any) => r.code === 'US_SCH_C_TEST');
      expect(saved).toMatchObject({
        country: 'US',
        form: 'schedule_c',
        line: '27b',
        label: 'Test line, changed',
        sortOrder: 999,
        deductibleBps: 10000,
        version: 2,
      });
      expect(saved.staffEditedAt).not.toBeNull();
      // By country, then the order the forms print them in.
      const us = rows.filter((r: any) => r.country === 'US').map((r: any) => r.sortOrder);
      expect(us).toEqual([...us].sort((a: number, b: number) => a - b));
      // Moving it to another schedule would move every category mapped to it.
      const moved = await adminStaff.put(path, { ...line, form: 'schedule_e' });
      expect(moved.status).toBe(409);
      expect(moved.body.code).toBe('tax_line.form_fixed');
      // There's no delete.
      expect((await adminStaff.delete(`${path}/US/US_SCH_C_TEST`)).status).toBe(404);
      // The workspace's readers see it at once.
      const lines = (await owner.get(`/v1/workspaces/${ws}/tax/lines?form=schedule_c`)).body.data;
      expect(lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'US_SCH_C_TEST', label: 'Test line, changed' }),
        ]),
      );
      const log = await admin.query(
        `select action, detail from app.admin_log where subject = 'US:US_SCH_C_TEST' order by at`,
      );
      expect(log.rows).toEqual([
        { action: 'reference.tax_line.save', detail: { created: true, deductibleBps: 5000 } },
        { action: 'reference.tax_line.save', detail: { created: false, deductibleBps: 10000 } },
      ]);
    } finally {
      await admin.query(`delete from ref.tax_line where code = 'US_SCH_C_TEST'`);
    }
  });

  it('keeps bank import layouts for every workspace (OPS-05, IMP-04)', async () => {
    const path = '/v1/admin/reference/import-profiles';
    const mapping = {
      headerRow: 0,
      dataStart: 1,
      date: 0,
      dateFormat: 'DD.MM.YYYY',
      description: [1],
      amount: 2,
      sign: 'normal',
      decimal: ',',
    };
    const header = ['Buchungstag', 'Verwendungszweck', 'Betrag', 'Saldo'];
    const profile = {
      id: 'test-bank-giro',
      name: 'Test Bank Girokonto',
      institution: 'Test Bank',
      source: 'bank',
      sample: { fileType: 'csv', text: `${header.join(';')}\n01.10.2026;Miete;-800,00;1200,00\n` },
      mapping,
    };
    expect((await owner.get(path)).status).toBe(404);
    expect((await staff.put(path, profile)).status).toBe(403);
    for (const bad of [
      { ...profile, mapping: { ...mapping, amount: undefined } },
      { ...profile, mapping: { ...mapping, dateFormat: 'whenever' } },
      { ...profile, sample: undefined },
      { ...profile, fingerprint: 'abc' },
      { ...profile, fingerprint: '0'.repeat(32) },
      { ...profile, source: 'scraper' },
      { ...profile, id: 'Has Spaces' },
    ])
      expect((await adminStaff.put(path, bad)).status).toBe(400);
    try {
      const saved = await adminStaff.put(path, profile);
      expect(saved.status).toBe(200);
      // The fingerprint the importer gives a file of this shape.
      expect(saved.body.fingerprint).toBe(fingerprint('csv', header, header.length));
      const rows = (await staff.get(path)).body.data;
      expect(rows).toEqual([
        expect.objectContaining({
          id: 'test-bank-giro',
          institution: 'Test Bank',
          source: 'bank',
          fingerprint: saved.body.fingerprint,
          mapping,
          version: 1,
        }),
      ]);
      expect(rows[0].staffEditedAt).not.toBeNull();
      // Changed by id, with the fingerprint given directly this time.
      const { sample: _, ...rest } = profile;
      const again = { ...rest, name: 'Test Bank Giro', fingerprint: saved.body.fingerprint };
      expect((await adminStaff.put(path, again)).status).toBe(200);
      expect((await staff.get(path)).body.data[0]).toMatchObject({ name: 'Test Bank Giro', version: 2 });
      // One layout per file shape.
      const clash = await adminStaff.put(path, { ...again, id: 'test-bank-other' });
      expect(clash.status).toBe(409);
      expect(clash.body.code).toBe('import_profile.fingerprint_taken');

      expect((await staff.delete(`${path}/test-bank-giro`)).status).toBe(403);
      expect((await adminStaff.delete(`${path}/test-bank-giro`)).status).toBe(204);
      expect((await adminStaff.delete(`${path}/test-bank-giro`)).status).toBe(404);
      expect((await staff.get(path)).body.data).toEqual([]);
      const log = await admin.query(
        `select action, detail from app.admin_log where subject = 'test-bank-giro' order by at`,
      );
      expect(log.rows).toEqual([
        { action: 'reference.import_profile.save', detail: { fingerprint: saved.body.fingerprint } },
        { action: 'reference.import_profile.save', detail: { fingerprint: saved.body.fingerprint } },
        { action: 'reference.import_profile.delete', detail: {} },
      ]);
    } finally {
      await admin.query(`delete from ref.import_profile where id like 'test-bank-%'`);
    }
  });

  describe('support access (OPS-02)', () => {
    const view = () => staff.get(`/v1/admin/support/${ws}`);
    const events = async () =>
      (await owner.get('/v1/me/security-activity')).body.data.filter((e: any) => e.kind === 'support_access');

    it('is refused until the owner allows it, with the same answer as no such workspace', async () => {
      const res = await view();
      expect(res.status).toBe(404);
      expect((await staff.get(`/v1/admin/support/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
      expect(await events()).toEqual([]);
    });

    it('lasts 72 hours by default and is the owner’s to give', async () => {
      const partnerEmail = 'console-partner@example.com';
      const partner = h.as(partnerEmail);
      await partner.get('/v1/me');
      await admin.query(
        `insert into app.workspace_member (workspace_id, user_id, role, status) values ($1, $2, 'partner', 'active')`,
        [ws, await userId(partnerEmail)],
      );
      expect((await partner.post(`/v1/workspaces/${ws}/support-grants`, {})).status).toBe(403);
      const grant = await owner.post(`/v1/workspaces/${ws}/support-grants`, { reason: 'Import trouble' });
      expect(grant.status).toBe(201);
      const hours = (Date.parse(grant.body.expiresAt) - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(71.9);
      expect(hours).toBeLessThanOrEqual(72);
      expect((await owner.post(`/v1/workspaces/${ws}/support-grants`, { hours: 1000 })).status).toBe(400);
      expect((await partner.get(`/v1/workspaces/${ws}/support-grants`)).body.data[0].active).toBe(true);
    });

    it('shows what helps with a problem, not the money, and tells the owner each time', async () => {
      const entities = (await owner.get(`/v1/workspaces/${ws}/entities`)).body.data;
      const account = await owner.post(`/v1/workspaces/${ws}/accounts`, {
        name: 'Private savings',
        kind: 'checking',
        entityId: entities[0].id,
        openingBalance: usd('987654'),
        openingDate: today,
      });
      await owner.post(`/v1/workspaces/${ws}/transactions`, {
        date: today,
        accountId: account.body.id,
        amount: usd('-123456'),
        payee: 'Very Private Payee',
        memo: 'A private note',
      });
      const res = await view();
      expect(res.status).toBe(200);
      expect(res.body.workspace.id).toBe(ws);
      expect(res.body.entities.length).toBeGreaterThan(0);
      const seen = JSON.stringify(res.body);
      for (const secret of ['987654', '123456', 'Very Private Payee', 'A private note', 'Private savings']) {
        expect(seen).not.toContain(secret);
      }
      expect(await events()).toHaveLength(1);
      const log = await admin.query(
        `select action from app.admin_log where action = 'support.view' and subject = $1`,
        [ws],
      );
      expect(log.rows).toHaveLength(1);
    });

    it('ends when the owner says, and when the time’s up', async () => {
      const list = (await owner.get(`/v1/workspaces/${ws}/support-grants`)).body.data;
      expect((await owner.delete(`/v1/workspaces/${ws}/support-grants/${list[0].id}`)).status).toBe(204);
      expect((await view()).status).toBe(404);
      expect((await owner.delete(`/v1/workspaces/${ws}/support-grants/${list[0].id}`)).status).toBe(404);
      await owner.post(`/v1/workspaces/${ws}/support-grants`, {});
      expect((await view()).status).toBe(200);
      await admin.query(
        `update app.support_grant set expires_at = now() - interval '1 minute' where workspace_id = $1`,
        [ws],
      );
      expect((await view()).status).toBe(404);
      expect((await owner.get(`/v1/workspaces/${ws}/support-grants`)).body.data[0].active).toBe(false);
    });

    it('stops if whoever granted it is no longer the owner', async () => {
      await owner.post(`/v1/workspaces/${ws}/support-grants`, {});
      expect((await view()).status).toBe(200);
      await admin.query(
        `update app.workspace_member set role = 'partner' where workspace_id = $1 and user_id = $2`,
        [ws, ownerId],
      );
      expect((await view()).status).toBe(404);
      await admin.query(
        `update app.workspace_member set role = 'owner' where workspace_id = $1 and user_id = $2`,
        [ws, ownerId],
      );
    });
  });
});

describe('notices, status and the app version (OPS-03, OPS-04)', () => {
  let h: Harness;
  let staff: Client;
  const inHours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();

  beforeAll(async () => {
    h = await startHarness();
    staff = h.as('notice-staff@example.com');
    await makeStaff(staff, 'notice-staff@example.com', 'admin');
    await admin.query(`delete from app.system_notice`);
  });
  afterAll(async () => {
    await admin.query(`delete from app.system_notice`);
    await admin.query(`update app.system_setting set value = '0.0.0' where key like 'min_app_version%'`);
    await admin.query(`delete from app.system_setting where key like 'password_%'`);
    await h.close();
  });

  const status = async () => {
    h.app.get(StatusService).forget();
    const res = await h.app.inject({ method: 'GET', url: '/v1/status' });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body);
  };

  it('answers anyone, signed in or not', async () => {
    expect(await status()).toMatchObject({ status: 'operational', notices: [] });
  });

  it('won’t take planned maintenance announced less than 48 hours ahead', async () => {
    const soon = await staff.post('/v1/admin/notices', {
      kind: 'maintenance',
      title: 'Soon',
      startsAt: inHours(24),
    });
    expect(soon.status).toBe(422);
    expect(soon.body.code).toBe('notice.too_soon');
    const open = await staff.post('/v1/admin/notices', { kind: 'maintenance', title: 'When?' });
    expect(open.body.code).toBe('notice.starts_required');
    const ok = await staff.post('/v1/admin/notices', {
      kind: 'maintenance',
      title: 'Database upgrade',
      startsAt: inHours(49),
      endsAt: inHours(50),
    });
    expect(ok.status).toBe(201);
    const s = await status();
    expect(s.status).toBe('operational');
    expect(s.notices).toEqual([expect.objectContaining({ title: 'Database upgrade', kind: 'maintenance' })]);
    expect((await staff.post(`/v1/admin/notices/${ok.body.id}/end`)).status).toBe(204);
    expect((await status()).notices).toEqual([]);
  });

  it('holds back a notice until it’s time to show it', async () => {
    const later = await staff.post('/v1/admin/notices', {
      kind: 'info',
      title: 'Later',
      showFrom: inHours(5),
    });
    expect((await status()).notices).toEqual([]);
    await staff.post(`/v1/admin/notices/${later.body.id}/end`);
  });

  it('says when a worker isn’t picking up work, such as no doc-worker running', async () => {
    const { rows } = await admin.query(
      `insert into app.job (queue, type, run_after) values ('doc', 'test.nobody_home', now() - interval '10 minutes')
       returning id`,
    );
    try {
      expect((await status()).workers).toMatchObject({ documents: 'delayed' });
    } finally {
      await admin.query(`delete from app.job where id = $1`, [rows[0].id]);
    }
    // Which worker, judged by how long the oldest ready job has waited.
    expect(workerStates([])).toEqual({ documents: 'ok', jobs: 'ok' });
    expect(
      workerStates([
        { queue: 'doc', lag_seconds: 30 },
        { queue: 'ai', lag_seconds: 600 },
      ]),
    ).toEqual({ documents: 'ok', jobs: 'delayed' });
    expect(workerStates([{ queue: 'doc', lag_seconds: 600 }])).toEqual({ documents: 'delayed', jobs: 'ok' });
  });

  it('says so when something’s wrong', async () => {
    const incident = await staff.post('/v1/admin/notices', { kind: 'incident', title: 'Imports are slow' });
    expect(incident.status).toBe(201);
    expect((await status()).status).toBe('incident');
    await staff.post(`/v1/admin/notices/${incident.body.id}/end`);
    expect((await status()).status).toBe('operational');
  });

  it('turns away a phone app that’s too old, and nothing else', async () => {
    const res = await staff.put('/v1/admin/app-versions', { ios: '2.0.0', android: '1.5.0' });
    expect(res.status).toBe(204);
    h.app.get(AppVersionInterceptor).forget();
    const asPhone = (platform: string, version: string) =>
      h.app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: {
          authorization: 'Bearer dev:notice-staff@example.com',
          'x-app-platform': platform,
          'x-app-version': version,
        },
      });
    const old = await asPhone('ios', '1.9.9');
    expect(old.statusCode).toBe(426);
    expect(JSON.parse(old.body).code).toBe('app.update_required');
    expect((await asPhone('ios', '2.0.0')).statusCode).toBe(200);
    expect((await asPhone('android', '1.9.9')).statusCode).toBe(200);
    expect((await asPhone('android', '1.4.0')).statusCode).toBe(426);
    expect((await staff.get('/v1/me')).status).toBe(200);
    expect((await staff.put('/v1/admin/app-versions', { ios: 'soon', android: '1.0.0' })).status).toBe(400);
  });

  it("keeps this server's own minimum, and tells a phone before it signs in what it needs (OPS-04)", async () => {
    // Staff ask for nothing: the server's own minimum still holds.
    expect((await staff.put('/v1/admin/app-versions', { ios: '0.0.0', android: '0.0.0' })).status).toBe(204);
    h.app.get(AppVersionInterceptor).forget();
    // The admin console sees the floor alongside what staff set, so it can show what's really in effect.
    expect((await staff.get('/v1/admin/app-versions')).body).toEqual({
      ios: '0.0.0',
      android: '0.0.0',
      serverMinimum: MIN_PHONE_APP_VERSION,
    });
    const requirements = async (platform: string) => {
      const res = await h.app.inject({ method: 'GET', url: `/v1/app/requirements?platform=${platform}` });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    };
    expect(await requirements('android')).toEqual({
      status: 200,
      body: {
        platform: 'android',
        minVersion: MIN_PHONE_APP_VERSION,
        updateUrl: 'https://github.com/mansoor/montra/releases/latest',
      },
    });
    expect((await requirements('windows')).status).toBe(400);
    // A phone too old for everything else may still ask where to get a newer app.
    const oldAsks = await h.app.inject({
      method: 'GET',
      url: '/v1/app/requirements?platform=android',
      headers: { 'x-app-platform': 'android', 'x-app-version': '0.1.0' },
    });
    expect(oldAsks.statusCode).toBe(200);
    const asPhone = (version: string) =>
      h.app.inject({
        method: 'GET',
        url: '/v1/password-policy',
        headers: { 'x-app-platform': 'android', 'x-app-version': version },
      });
    expect((await asPhone('0.4.9')).statusCode).toBe(426);
    expect((await asPhone(MIN_PHONE_APP_VERSION)).statusCode).toBe(200);
    // Staff can ask for newer, never older.
    expect((await staff.put('/v1/admin/app-versions', { ios: '0.0.0', android: '9.1.0' })).status).toBe(204);
    h.app.get(AppVersionInterceptor).forget();
    expect((await requirements('android')).body.minVersion).toBe('9.1.0');
    expect((await requirements('ios')).body.minVersion).toBe(MIN_PHONE_APP_VERSION);
    expect((await staff.put('/v1/admin/app-versions', { ios: '0.0.0', android: '0.0.0' })).status).toBe(204);
    h.app.get(AppVersionInterceptor).forget();
  });

  it('sets the password policy the gateway enforces, and shows it to anyone (AUTH-02, ADR-0043)', async () => {
    const policy = async () => {
      const res = await h.app.inject({ method: 'GET', url: '/v1/password-policy' });
      expect(res.statusCode).toBe(200);
      return JSON.parse(res.body);
    };
    expect(await policy()).toEqual({ minLength: 12, minScore: 3, clearMinutes: 2 });
    expect((await staff.put('/v1/admin/password-policy', { minLength: 16, minScore: 4 })).status).toBe(204);
    expect(await policy()).toEqual({ minLength: 16, minScore: 4, clearMinutes: 2 });
    // How long a typed password stays (ADR-0061); left out, it keeps what it was.
    expect(
      (await staff.put('/v1/admin/password-policy', { minLength: 16, minScore: 4, clearMinutes: 5 })).status,
    ).toBe(204);
    expect((await staff.put('/v1/admin/password-policy', { minLength: 16, minScore: 4 })).status).toBe(204);
    expect((await staff.get('/v1/admin/password-policy')).body).toEqual({
      minLength: 16,
      minScore: 4,
      clearMinutes: 5,
    });
    // Never below Kratos's own 12, nor above what a score can be.
    for (const bad of [
      { minLength: 8, minScore: 3 },
      { minLength: 16, minScore: 5 },
      { minLength: 16 },
      { minLength: 16, minScore: 3, clearMinutes: 0 },
    ]) {
      expect((await staff.put('/v1/admin/password-policy', bad)).status).toBe(400);
    }
    const log = await admin.query(
      `select detail from app.admin_log where action = 'password_policy.save' order by at`,
    );
    expect(log.rows.map((r) => r.detail)).toEqual([
      { minLength: 16, minScore: 4 },
      { minLength: 16, minScore: 4, clearMinutes: 5 },
      { minLength: 16, minScore: 4 },
    ]);
    // Support staff can read it but not change it, and customers can't reach the console at all.
    const support = h.as('policy-support@example.com');
    await makeStaff(support, 'policy-support@example.com', 'support');
    expect((await support.put('/v1/admin/password-policy', { minLength: 12, minScore: 3 })).status).toBe(403);
    expect((await h.as('policy-customer@example.com').get('/v1/admin/password-policy')).status).toBe(404);
    await staff.put('/v1/admin/password-policy', { minLength: 12, minScore: 3, clearMinutes: 2 });
  });
});

describe('help (OPS-09)', () => {
  let h: Harness;
  let c: Client;
  let staff: Client;
  let ws: string;

  beforeAll(async () => {
    h = await startHarness({ SUPPORT_EMAIL: 'support@example.com' });
    c = h.as('asking@example.com');
    staff = h.as('help-staff@example.com');
    ws = await newWorkspace(c);
    await makeStaff(staff, 'help-staff@example.com', 'support');
  });
  afterAll(() => h.close());

  it('takes a bug report with a screenshot and logs, and staff can read it', async () => {
    const res = await c.post('/v1/support/requests', {
      kind: 'bug',
      subject: 'Import button does nothing',
      body: 'I pressed it and nothing happened.',
      workspaceId: ws,
      context: { path: '/w/x/imports', appVersion: '1.0.0', logs: ['clicked import'] },
      screenshot: PNG.toString('base64'),
    });
    expect(res.status).toBe(201);
    const open = (await staff.get('/v1/admin/support-requests')).body.data;
    const row = open.find((r: any) => r.id === res.body.id);
    expect(row).toMatchObject({
      email: 'asking@example.com',
      kind: 'bug',
      hasScreenshot: true,
      status: 'open',
      workspaceId: ws,
    });
    const shot = await h.app.inject({
      method: 'GET',
      url: `/v1/admin/support-requests/${res.body.id}/screenshot`,
      headers: { authorization: 'Bearer dev:help-staff@example.com' },
    });
    expect(shot.statusCode).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    expect(shot.headers['content-disposition']).toContain('attachment');
    expect(shot.rawPayload.equals(PNG)).toBe(true);
    expect((await staff.post(`/v1/admin/support-requests/${res.body.id}/close`)).status).toBe(204);
    expect((await staff.get('/v1/admin/support-requests')).body.data.map((r: any) => r.id)).not.toContain(
      res.body.id,
    );
    expect((await c.get('/v1/support/requests')).body.data[0]).toMatchObject({
      id: res.body.id,
      status: 'closed',
    });
  });

  it('tells support there’s something to read, without what it says', async () => {
    const mail = h.app.get<MemoryMail>(MAIL_PORT).outbox;
    const before = mail.length;
    await c.post('/v1/support/requests', {
      kind: 'question',
      subject: 'A private subject',
      body: 'A private question',
    });
    const sent = mail.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('support@example.com');
    expect(JSON.stringify(sent[0])).not.toContain('private');
  });

  it('won’t take something that isn’t an image', async () => {
    const res = await c.post('/v1/support/requests', {
      kind: 'bug',
      subject: 'x',
      body: 'y',
      screenshot: Buffer.from('<script>alert(1)</script>').toString('base64'),
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('support.bad_screenshot');
  });

  it('won’t attach a request to someone else’s workspace', async () => {
    const other = await newWorkspace(h.as('other-help@example.com'));
    const res = await c.post('/v1/support/requests', {
      kind: 'question',
      subject: 'x',
      body: 'y',
      workspaceId: other,
    });
    expect(res.status).toBe(404);
  });

  it('shows people only their own', async () => {
    const other = h.as('other-help@example.com');
    expect((await other.get('/v1/support/requests')).body.data).toEqual([]);
  });

  it('slows down someone sending too many', async () => {
    const pest = h.as('pest@example.com');
    for (let i = 0; i < 20; i++) {
      await pest.post('/v1/support/requests', { kind: 'question', subject: `Q${i}`, body: 'Again' });
    }
    const res = await pest.post('/v1/support/requests', {
      kind: 'question',
      subject: 'One more',
      body: 'Again',
    });
    expect(res.status).toBe(429);
  });

  it('goes when the person does (BAK-09)', async () => {
    const leaving = 'leaving-help@example.com';
    const l = h.as(leaving);
    await newWorkspace(l);
    await l.post('/v1/support/requests', { kind: 'question', subject: 'Before I go', body: 'Bye' });
    const id = await userId(leaving);
    await admin.query(
      `update app.app_user set purge_after = now() - interval '1 hour', deleted_at = now() where id = $1`,
      [id],
    );
    await admin.query(
      `update app.workspace set purge_after = now() - interval '1 hour', deleted_at = now()
        where id in (select workspace_id from app.workspace_member where user_id = $1)`,
      [id],
    );
    await h.app.get(OwnershipService).retention();
    const rows = await admin.query(`select 1 from app.support_request where user_id = $1`, [id]);
    expect(rows.rows).toEqual([]);
  });

  it('takes client errors from people signed in, and only them', async () => {
    const error = { message: 'Boom', source: 'web', path: '/w/x?secret=1' };
    expect((await c.post('/v1/client-errors', error)).status).toBe(204);
    const anon = await h.app.inject({ method: 'POST', url: '/v1/client-errors', payload: error });
    expect(anon.statusCode).toBe(401);
    expect((await c.post('/v1/client-errors', { message: 'x'.repeat(501), source: 'web' })).status).toBe(400);
  });
});

describe('metrics and reconciliation (NFR-13, OPS-07)', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let h: Harness;
  let c: Client;
  let ws: string;

  beforeAll(async () => {
    h = await startHarness({ METRICS_TOKEN: TOKEN });
    c = h.as('metrics@example.com');
    ws = await newWorkspace(c);
  });
  afterAll(() => h.close());

  const scrape = (token?: string) =>
    h.app.inject({
      method: 'GET',
      url: '/internal/metrics',
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    });

  it('doesn’t answer without the token', async () => {
    expect((await scrape()).statusCode).toBe(404);
    expect((await scrape('wrong')).statusCode).toBe(404);
  });

  it('doesn’t answer at all when no token is set', async () => {
    const other = await startHarness();
    const res = await other.app.inject({
      method: 'GET',
      url: '/internal/metrics',
      headers: { authorization: 'Bearer undefined' },
    });
    expect(res.statusCode).toBe(404);
    await other.close();
  });

  it('reports what the dashboards and alerts read, with routes and not ids', async () => {
    await c.get(`/v1/workspaces/${ws}/accounts`);
    const res = await scrape(TOKEN);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    for (const name of [
      'montra_http_request_duration_seconds',
      'montra_http_requests_total',
      'montra_job_queue_lag_seconds',
      'montra_job_failures_total',
      'montra_ai_calls_total',
      'montra_ai_suggestions_accepted_ratio',
      'montra_import_failures_total',
      'montra_import_parse_p95_seconds',
      'montra_reconciliation_failures',
      'montra_backup_job_failures_total',
    ]) {
      expect(res.body).toContain(name);
    }
    expect(res.body).toContain('route="/v1/workspaces/:workspaceId/accounts"');
    expect(res.body).not.toContain(ws);
    expect(res.body).not.toContain('metrics@example.com');
  });

  it('finds healthy books healthy', async () => {
    const entities = (await c.get(`/v1/workspaces/${ws}/entities`)).body.data;
    await c.post(`/v1/workspaces/${ws}/accounts`, {
      name: 'Reconciled',
      kind: 'checking',
      entityId: entities[0].id,
      openingBalance: usd('5000'),
      openingDate: today,
    });
    const result = await h.app.get(OpsJobs).reconcile();
    expect(result).toMatchObject({ unbalanced_entries: 0, read_model_gaps: 0 });
  });

  it('notices a read model that’s drifted from the postings, and reports only ids', async () => {
    const { rows } = await admin.query(
      `select ledger_account_id, date from app.account_balance_daily where workspace_id = $1 limit 1`,
      [ws],
    );
    await admin.query(
      `update app.account_balance_daily set delta_minor = delta_minor + 1 where workspace_id = $1 and ledger_account_id = $2 and date = $3`,
      [ws, rows[0].ledger_account_id, rows[0].date],
    );
    const result = await h.app.get(OpsJobs).reconcile();
    expect(result.read_model_gaps).toBe(1);
    expect(result.sample).toEqual([{ kind: 'account', workspace: ws, id: rows[0].ledger_account_id }]);
    expect((await scrape(TOKEN)).body).toMatch(/montra_reconciliation_failures 1/);
    await admin.query(
      `update app.account_balance_daily set delta_minor = delta_minor - 1 where workspace_id = $1 and ledger_account_id = $2 and date = $3`,
      [ws, rows[0].ledger_account_id, rows[0].date],
    );
    expect((await h.app.get(OpsJobs).reconcile()).read_model_gaps).toBe(0);
  });

  it('sends security headers', async () => {
    const res = await c.get('/v1/me');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('production settings (NFR-01)', () => {
  const prod = {
    NODE_ENV: 'production',
    AUTH_MODE: 'kratos',
    KRATOS_PUBLIC_URL: 'http://kratos:4433',
    ADMIN_DATABASE_URL: 'postgres://a',
    SUPPORT_DATABASE_URL: 'postgres://b',
  };

  it('needs a real key, and the staff connections', () => {
    expect(() => loadConfig(prod)).toThrow(/KMS_MODE=aws/);
    expect(() => loadConfig({ ...prod, KMS_MODE: 'aws' })).toThrow(/AWS_KMS_KEY_ID/);
    expect(() =>
      loadConfig({ ...prod, KMS_MODE: 'aws', AWS_KMS_KEY_ID: 'key', ADMIN_DATABASE_URL: undefined }),
    ).toThrow(/ADMIN_DATABASE_URL/);
    expect(loadConfig({ ...prod, KMS_MODE: 'aws', AWS_KMS_KEY_ID: 'key' }).KMS_MODE).toBe('aws');
  });

  it('refuses the vault fake and the local-vault switch in production', () => {
    const ready = { ...prod, KMS_MODE: 'aws', AWS_KMS_KEY_ID: 'key' };
    expect(() => loadConfig({ ...ready, FAMILY_VAULT_FAKE: 'on' })).toThrow(/FAMILY_VAULT_FAKE/);
    expect(() => loadConfig({ ...ready, FAMILY_VAULT_ALLOW_LOCAL_HTTP: 'on' })).toThrow(
      /FAMILY_VAULT_ALLOW_LOCAL_HTTP/,
    );
    expect(loadConfig({ FAMILY_VAULT_ALLOW_LOCAL_HTTP: 'on' }).FAMILY_VAULT_ALLOW_LOCAL_HTTP).toBe(true);
    expect(loadConfig({}).FAMILY_VAULT_ALLOW_LOCAL_HTTP).toBe(false);
  });

  it('won’t turn billing on without its secrets', () => {
    expect(() => loadConfig({ BILLING_MODE: 'stripe' })).toThrow(/STRIPE_SECRET_KEY/);
  });

  it('wraps data keys through KMS with a fixed context', async () => {
    const kms = new AwsKms(loadConfig({ KMS_MODE: 'aws', AWS_KMS_KEY_ID: 'alias/test' }));
    const send = vi.fn(async (command: any) =>
      command.input.Plaintext
        ? { CiphertextBlob: Buffer.from('sealed') }
        : { Plaintext: Buffer.from('plain') },
    );
    (kms as any).client = { send };
    expect((await kms.wrap(Buffer.from('plain'))).toString()).toBe('sealed');
    expect((await kms.unwrap(Buffer.from('sealed'))).toString()).toBe('plain');
    for (const [command] of send.mock.calls) {
      expect(command.input).toMatchObject({
        KeyId: 'alias/test',
        EncryptionContext: { purpose: 'montra:dek' },
      });
    }
  });

  it('keeps request details out of what goes to the error tracker', () => {
    const event = scrubEvent({
      message: 'Boom',
      request: { data: { amount: 5 }, url: 'https://x/?a=1' },
      breadcrumbs: [{ message: 'SELECT amount' }],
      user: { id: 'u1', email: 'a@example.com', ip_address: '1.2.3.4' },
    });
    expect(event.request).toBeUndefined();
    expect(event.breadcrumbs).toBeUndefined();
    expect(event.user).toEqual({ id: 'u1' });
  });
});
