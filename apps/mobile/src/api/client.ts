/**
 * Typed API calls the app makes outside the sync engine (05 §2). Pure over an injected `fetch` and token
 * source so it is unit-testable; the sync endpoints themselves go through `FetchTransport` in @montra/sync.
 */
import type {
  IntakeDto,
  PasswordPolicyDto,
  AiTaskDto,
  AppRequirementsDto,
  FiledBillDto,
  HouseholdBillDto,
  SetHouseholdBillPagesRequest,
  PayHouseholdBillRequest,
  PaymentCandidateDto,
  BillerDto,
  BudgetDto,
  CreateReimbursementRequest,
  PayRunDto,
  LeaveBalancesRowDto,
  PayrollPersonDto,
  PayrollFileDto,
  ReimbursementDto,
  TransactionDto,
  BankFeedDto,
  BankFeedLinkDto,
  BudgetPeriodDto,
  CalendarBooksDto,
  CalendarDto,
  DashboardChartsDto,
  SetCategoryBudgetDto,
  MonthSummaryDto,
  SpendingExploreDto,
  DashboardDto,
  ForecastDto,
  GoalDto,
  NetWorthDto,
  PlanningSettingsDto,
  ReceiptHabitDto,
  ReceiptRecommendationDto,
  RecommendationDto,
  SankeyDto,
  CategoryProposalsResponse,
  ColumnMappingDto,
  ImportBatchDto,
  ImportRowDto,
  MeDto,
  ParseQuickAddRequest,
  QuickAddDraftDto,
  BillDto,
  AccountDto,
  AmortizationRowDto,
  CardStatementDto,
  InterestEarnedDto,
  InvestmentPerformanceDto,
  LoanDto,
  LoanPaymentRequest,
  ArrearsDto,
  AiSettingsDto,
  BillingDto,
  PlanOfferDto,
  StatusDto,
  CreateBackupRequest,
  CreateTaxPackageRequest,
  DeletionStatusDto,
  ExportJobDto,
  FamilyMemberDto,
  NotificationListDto,
  NotificationPrefsDto,
  PhoneStatusDto,
  RequestDeletionRequest,
  SecurityEventDto,
  StorageUsageDto,
  StorageDestinationDto,
  UpdateNotificationPrefsRequest,
  BusinessDashboardDto,
  BusinessLogoDto,
  BusinessProfileDto,
  UpdateBusinessProfileRequest,
  LeaseDto,
  PropertyDto,
  RentalContactDto,
  TenantDto,
  RentPaymentRequest,
  RentRollDto,
  ConfirmPayslipRequest,
  CreateTripRequest,
  InvoiceDto,
  MileageSummaryDto,
  MileageTripDto,
  PnlDto,
  TaxEstimateDto,
  CreatePayslipRequest,
  EmployerDto,
  PayslipDto,
  ReceiptDto,
  ReceiptFileDto,
  ScanDto,
  ReceiptPageDto,
  ReceiptItemSearchDto,
  RegisterPushDeviceRequest,
  SuggestionDto,
  SuggestRequest,
  UpdateGoalRequest,
  UploadDto,
  WorkspaceDto,
  CategoryDto,
  CategoryGroupDto,
  TaxFormDto,
  TaxFormReviewDto,
  TaxFormUploadDto,
  MissingFileDto,
  MissingFilesResponse,
  FileStorageStateDto,
  FileStorageStatesResponse,
  VaultConnectionDto,
  VaultOpenLinkDto,
  FileProvidedAgainDto,
  TaxYearDto,
  UpdateTaxFormRequest,
  CreateEntityRequest,
  CreateFamilyMemberRequest,
  UpdateAiSettingsRequest,
  UpdateEntityRequest,
  UpdateFamilyMemberRequest,
  UpdateMeRequest,
} from '@montra/schemas';
import { CLOSED_CODES } from '@montra/sync';

/** Review edits sent from the phone (RCP-06): line categories and amounts in minor units. */
export interface ReceiptReviewInput {
  version: string;
  lines: Array<{
    id?: string;
    rawText: string;
    expandedName?: string | null;
    lineTotal: string;
    discount?: string;
    taxable?: boolean;
    categoryId?: string | null;
    memberId?: string | null;
  }>;
}

/** Books as `GET /entities` lists them (OPS-13): archived ones too, as the web's Settings → Entities has them. */
export interface EntityDetailDto {
  id: string;
  type: 'personal' | 'business' | 'rental';
  name: string;
  functionalCurrency: string;
  businessType: string | null;
  fiscalYearStartMonth: number;
  archived: boolean;
  /** Books are closed through this date (DE-09); null when open. */
  lockedThrough: string | null;
  /** The calendar colour, `#rrggbb`; null when unpicked (clients use `bookColors`). */
  color: string | null;
}

export type ApplyReceiptInput =
  | { transactionId: string; version: string }
  | { createTransaction: { accountId: string; date?: string }; version: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** How long the server asked to wait (`Retry-After`, in seconds), when it said. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** No network or the server is down: the caller may fall back to offline behaviour. */
  get offline(): boolean {
    return this.status === 0;
  }
}

/**
 * Sends a device file as multipart/form-data (field `file`) natively, and resolves with any HTTP response; it rejects
 * only when the request couldn't be made. React Native's FormData is the fallback.
 */
export type FileUploader = (
  url: string,
  file: UploadFile,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>;

export interface ApiOptions {
  baseUrl: string;
  token: () => Promise<string | null>;
  fetch?: typeof fetch;
  /** For pages the app holds (`file:` URIs): receipt and payslip photos. */
  uploadFile?: FileUploader;
  /** OPS-04: sent with every request, so the server can turn away a version too old to be safe. */
  app?: { version: string; platform: string };
  onUpdateRequired?: () => void;
  /**
   * ADR-0044: the workspace needs two-step verification: not set up yet (`mfa.setup_required`), or this session
   * didn't use it (`mfa.required`).
   */
  onTwoStepRequired?: () => void;
  /**
   * ADR-0049 §4, BAK-09: the account is suspended (`account.suspended`), the workspace's owner is
   * (`workspace.suspended`), or the account is being deleted (`account.deleting`).
   */
  onClosed?: (code: string, message: string) => void;
}

/** A file picked from Files, the share sheet or the camera (React Native's FormData file shape). */
export interface UploadFile {
  uri: string;
  name: string;
  type: string;
}

export type Api = ReturnType<typeof createApi>;

export function createApi(opts: ApiOptions) {
  const fetchImpl = opts.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));

  /** For a download the file system does itself, where `request` can't add the token. */
  async function authHeaders(): Promise<Record<string, string>> {
    const token = await opts.token();
    return token ? { authorization: `Bearer ${token}` } : {};
  }

  async function baseHeaders(): Promise<Record<string, string>> {
    const token = await opts.token();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.app) {
      headers['x-app-version'] = opts.app.version;
      headers['x-app-platform'] = opts.app.platform;
    }
    return headers;
  }

  function parse<T>(status: number, text: string, retryAfter?: string | null): T {
    if (status === 204) return undefined as T;
    const json = text ? (JSON.parse(text) as unknown) : undefined;
    if (status < 200 || status >= 300) {
      if (status === 426) opts.onUpdateRequired?.();
      const p = (json ?? {}) as { code?: string; title?: string; detail?: string };
      if (status === 403 && (p.code === 'mfa.setup_required' || p.code === 'mfa.required'))
        opts.onTwoStepRequired?.();
      const message = p.detail ?? p.title ?? `HTTP ${status}`;
      if (status === 403 && p.code && CLOSED_CODES.has(p.code)) opts.onClosed?.(p.code, message);
      const wait = retryAfter ? Number(retryAfter) : NaN;
      throw new ApiError(
        status,
        p.code ?? `http_${status}`,
        message,
        Number.isFinite(wait) && wait > 0 ? wait : undefined,
      );
    }
    return json as T;
  }

  /**
   * Uploads a device file to `path`: natively for a page the app saved, else with FormData. Statements stay on
   * FormData: the native upload names the part after the file on disk, and the picker's copy has a generated name.
   */
  async function sendFile<T>(
    path: string,
    file: UploadFile,
    native = true,
    fields: Record<string, string> = {},
  ): Promise<T> {
    if (native && opts.uploadFile && file.uri.startsWith('file:')) {
      let res: { status: number; body: string };
      try {
        res = await opts.uploadFile(`${opts.baseUrl}${path}`, file, await baseHeaders());
      } catch (err) {
        throw new ApiError(0, 'network', (err as Error).message || 'The upload failed');
      }
      return parse<T>(res.status, res.body);
    }
    const form = new FormData();
    // React Native's FormData accepts { uri, name, type } for files.
    form.append('file', file as unknown as Blob);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return request<T>('POST', path, undefined, form);
  }

  async function request<T>(method: string, path: string, body?: unknown, raw?: FormData): Promise<T> {
    const headers = await baseHeaders();
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await fetchImpl(`${opts.baseUrl}${path}`, {
        method,
        headers,
        body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
      });
    } catch (err) {
      throw new ApiError(0, 'network', (err as Error).message || 'Network request failed');
    }
    if (res.status === 204) return undefined as T;
    return parse<T>(res.status, await res.text(), res.headers?.get?.('retry-after'));
  }

  const ws = (id: string) => `/v1/workspaces/${encodeURIComponent(id)}`;

  return {
    request,
    me: () => request<MeDto>('GET', '/v1/me'),
    /** Your name and time zone (OPS-13), as the web's Settings → Profile sends them. */
    updateMe: (input: UpdateMeRequest) => request<MeDto>('PATCH', '/v1/me', input),
    /** AUTH-02 (ADR-0043): the service's password policy, for the strength meter. Needs no sign-in. */
    passwordPolicy: () => request<PasswordPolicyDto>('GET', '/v1/password-policy'),
    /** OPS-04: the oldest app version this server serves, and where to get a newer one. Needs no sign-in. */
    appRequirements: (platform: 'ios' | 'android') =>
      request<AppRequirementsDto>('GET', `/v1/app/requirements?platform=${platform}`),
    workspaces: async () => (await request<{ data: WorkspaceDto[] }>('GET', '/v1/workspaces')).data,
    aiSettings: (w: string) => request<AiSettingsDto>('GET', `${ws(w)}/ai/settings`),
    /** Owners and admins (OPS-13). The phone changes only the mode; keys and URLs are typed on the web. */
    updateAiSettings: (w: string, input: UpdateAiSettingsRequest) =>
      request<AiSettingsDto>('PATCH', `${ws(w)}/ai/settings`, input),
    /** Local AI mode (06 §2): claims parked work for this phone to run against the person's own model. */
    aiTasks: async (w: string) => (await request<{ data: AiTaskDto[] }>('GET', `${ws(w)}/ai/tasks`)).data,
    postAiTaskResult: (w: string, id: string, output: unknown) =>
      request<void>('POST', `${ws(w)}/ai/tasks/${encodeURIComponent(id)}/result`, { output }),
    /** The plan picker's list (ADR-0049 §1). The phone shows it; buying happens on the web. */
    plans: async () => (await request<{ data: PlanOfferDto[] }>('GET', '/v1/plans')).data,

    // Planning (Phase 6): online reads (cached on the device by useCached) and online-only budget writes.
    /** `period`: any date in the period to show (default today). */
    dashboard: (w: string, period?: string) =>
      request<DashboardDto>('GET', `${ws(w)}/dashboard${period ? `?period=${period}` : ''}`),
    /** Explore spending's "Make this my budget": one category, this period (the budget is created if needed). */
    setCategoryBudget: (
      w: string,
      input: { entityId?: string; memberId: string | null; categoryId: string; assigned: string },
    ) => request<SetCategoryBudgetDto>('POST', `${ws(w)}/budgets/set-category`, input),
    /** Month in review: one month (any date in it; default last month), worded by AI or in plain sentences. */
    monthSummary: (w: string, month?: string) =>
      request<MonthSummaryDto>('GET', `${ws(w)}/summary/month${month ? `?month=${month}` : ''}`),
    /** Explore spending: the picked categories (none: the three biggest everyday ones) over `months` months. */
    spendingExplore: (w: string, months: number, categoryIds: readonly string[]) =>
      request<SpendingExploreDto>(
        'GET',
        `${ws(w)}/spending/explore?months=${months}${categoryIds.length ? `&categoryIds=${categoryIds.join(',')}` : ''}`,
      ),
    /** The Home charts for the last `months` months (3, 6, 12 or 24). */
    dashboardCharts: (w: string, months: number) =>
      request<DashboardChartsDto>('GET', `${ws(w)}/dashboard/charts?months=${months}`),
    budgets: async (w: string) => (await request<{ data: BudgetDto[] }>('GET', `${ws(w)}/budgets`)).data,
    /** ADR-0048 §4: bill providers on the budget, with each one's next bill. */
    billers: async (w: string, entityId?: string) =>
      (
        await request<{ data: BillerDto[] }>(
          'GET',
          `${ws(w)}/billers${entityId ? `?entityId=${entityId}` : ''}`,
        )
      ).data,
    createBiller: (
      w: string,
      input: { name: string; categoryId: string; dueDay: number | null; accountLast4: string | null },
    ) => request<BillerDto>('POST', `${ws(w)}/billers`, input),
    createBudget: (w: string, input: { entityId: string; name: string }) =>
      request<BudgetDto>('POST', `${ws(w)}/budgets`, input),
    budgetPeriod: (w: string, id: string, start = 'current') =>
      request<BudgetPeriodDto>('GET', `${ws(w)}/budgets/${id}/periods/${start}`),
    assignBudget: (
      w: string,
      id: string,
      start: string,
      categoryId: string,
      assigned: string,
      version: number,
    ) =>
      request<BudgetPeriodDto>('PUT', `${ws(w)}/budgets/${id}/periods/${start}/lines/${categoryId}`, {
        assigned,
        version,
      }),
    moveBudget: (
      w: string,
      id: string,
      start: string,
      input: { from: string | null; to: string | null; amount: string; version: number },
    ) => request<BudgetPeriodDto>('POST', `${ws(w)}/budgets/${id}/periods/${start}/moves`, input),
    copyBudget: (w: string, id: string, start: string, from: 'last' | 'avg3', version: number) =>
      request<BudgetPeriodDto>('POST', `${ws(w)}/budgets/${id}/periods/${start}/copy`, { from, version }),
    goals: async (w: string) => (await request<{ data: GoalDto[] }>('GET', `${ws(w)}/goals`)).data,
    /** Edits or archives a goal; `version` is the one the screen showed (409 version.conflict when stale). */
    updateGoal: (w: string, id: string, patch: UpdateGoalRequest) =>
      request<GoalDto>('PATCH', `${ws(w)}/goals/${encodeURIComponent(id)}`, patch),
    sankey: (w: string, from: string, to: string) =>
      request<SankeyDto>('GET', `${ws(w)}/flow/sankey?from=${from}&to=${to}`),
    forecast: (w: string, days: number) => request<ForecastDto>('GET', `${ws(w)}/flow/forecast?days=${days}`),
    calendar: (w: string, from: string, to: string) =>
      request<CalendarDto>('GET', `${ws(w)}/calendar?from=${from}&to=${to}`),
    /** The books this person's calendar hides (FLOW-05), the same as on the web. */
    calendarBooks: (w: string) => request<CalendarBooksDto>('GET', `${ws(w)}/calendar/books`),
    setCalendarBooks: (w: string, hiddenEntityIds: string[]) =>
      request<CalendarBooksDto>('PUT', `${ws(w)}/calendar/books`, { hiddenEntityIds }),
    netWorth: (w: string, months = 12) => request<NetWorthDto>('GET', `${ws(w)}/net-worth?months=${months}`),
    recommendations: async (w: string) =>
      (await request<{ data: RecommendationDto[] }>('GET', `${ws(w)}/recommendations?status=open`)).data,
    refreshRecommendations: (w: string) =>
      request<{ created: number; expired: number }>('POST', `${ws(w)}/recommendations/refresh`),
    acceptRecommendation: (w: string, id: string) =>
      request<RecommendationDto>('POST', `${ws(w)}/recommendations/${id}/accept`, {}),
    dismissRecommendation: (w: string, id: string) =>
      request<RecommendationDto>('POST', `${ws(w)}/recommendations/${id}/dismiss`),
    suggest: (w: string, req: SuggestRequest) =>
      request<SuggestionDto>('POST', `${ws(w)}/categorize/suggest`, req),
    parseQuickAdd: (w: string, req: ParseQuickAddRequest) =>
      request<QuickAddDraftDto>('POST', `${ws(w)}/transactions/parse`, req),

    upload: (w: string, file: UploadFile) => sendFile<UploadDto>(`${ws(w)}/uploads`, file, false),
    /** `scanId`: a statement scanned and read already (ADR-0048), imported from that reading. */
    createImport: (w: string, fileId: string, accountId: string, scanId?: string) =>
      request<ImportBatchDto>('POST', `${ws(w)}/imports`, {
        fileId,
        accountId,
        ...(scanId ? { scanId } : {}),
      }),
    /** ADR-0048: a statement, payslip or bill read before it's filed; the reading suggests where it goes. */
    /** `autoFile` (bills, ADR-0051): filed straight away when the provider is learned, else it waits in Review. */
    createScan: (w: string, kind: ScanDto['kind'], fileIds: string[], opts: { autoFile?: boolean } = {}) =>
      request<ScanDto>('POST', `${ws(w)}/scans`, { kind, fileIds, ...opts }),
    getScan: (w: string, id: string) => request<ScanDto>('GET', `${ws(w)}/scans/${id}`),
    /** Import history (IMP-09), newest first; `accountId` narrows it to one account. */
    listImports: async (w: string, accountId?: string) =>
      (
        await request<{ data: ImportBatchDto[] }>(
          'GET',
          `${ws(w)}/imports${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ''}`,
        )
      ).data,
    getImport: (w: string, id: string) => request<ImportBatchDto>('GET', `${ws(w)}/imports/${id}`),
    importRows: async (w: string, id: string) =>
      (await request<{ data: ImportRowDto[] }>('GET', `${ws(w)}/imports/${id}/rows`)).data,
    setRowDecision: (w: string, id: string, rowId: string, decision: 'import' | 'skip' | null) =>
      request<ImportRowDto>('PATCH', `${ws(w)}/imports/${id}/rows/${rowId}`, { decision }),
    setMapping: (w: string, id: string, mapping: ColumnMappingDto) =>
      request<ImportBatchDto>('PUT', `${ws(w)}/imports/${id}/mapping`, { mapping, saveProfile: true }),
    commitImport: (w: string, id: string) => request<ImportBatchDto>('POST', `${ws(w)}/imports/${id}/commit`),
    categoryProposals: (w: string, id: string) =>
      request<CategoryProposalsResponse>('GET', `${ws(w)}/imports/${id}/category-proposals`),

    // ----- Receipts (TXN-08/09, RCP-06) -----
    uploadReceiptFile: (w: string, file: UploadFile) =>
      sendFile<ReceiptFileDto>(`${ws(w)}/receipts/files`, file),
    /** Idempotent with a client id: a replayed offline capture returns the existing receipt. */
    createReceipt: (w: string, input: { id: string; fileIds: string[]; transactionId?: string | null }) =>
      request<ReceiptDto>('POST', `${ws(w)}/receipts`, {
        id: input.id,
        fileIds: input.fileIds,
        source: 'camera',
        ...(input.transactionId ? { transactionId: input.transactionId } : {}),
      }),
    /** UP-09: this week's receipts kept and missing, the streak, and the latest still waiting. */
    receiptHabit: (w: string) => request<ReceiptHabitDto>('GET', `${ws(w)}/receipts/habit`),
    receiptRecommendations: async (w: string) =>
      (await request<{ data: ReceiptRecommendationDto[] }>('GET', `${ws(w)}/receipts/recommended`)).data,
    /** "Not needed": the purchase is never suggested again. */
    dismissReceiptRecommendation: (w: string, transactionId: string) =>
      request<void>('POST', `${ws(w)}/receipts/recommended/${transactionId}/dismiss`),
    planningSettings: (w: string) => request<PlanningSettingsDto>('GET', `${ws(w)}/planning/settings`),
    updatePlanningSettings: (w: string, patch: Partial<PlanningSettingsDto>) =>
      request<PlanningSettingsDto>('PATCH', `${ws(w)}/planning/settings`, patch),
    listReceipts: (w: string, status?: ReceiptDto['status']) =>
      request<ReceiptPageDto>('GET', `${ws(w)}/receipts?limit=100${status ? `&status=${status}` : ''}`),
    getReceipt: (w: string, id: string) => request<ReceiptDto>('GET', `${ws(w)}/receipts/${id}`),
    /** RCP-09: what was spent on an item and the receipts it is on, from `from` to today. */
    searchReceiptItems: (w: string, q: string, from: string) =>
      request<ReceiptItemSearchDto>(
        'GET',
        `${ws(w)}/receipts/items?q=${encodeURIComponent(q)}&from=${encodeURIComponent(from)}`,
      ),
    /** One transaction, fresh from the server (its receipt can change without the transaction changing). */
    getTransaction: (w: string, id: string) => request<TransactionDto>('GET', `${ws(w)}/transactions/${id}`),
    /** Path of a page image; load it with the bearer header. */
    receiptFilePath: (w: string, id: string, fileId: string) => `${ws(w)}/receipts/${id}/files/${fileId}`,
    updateReceipt: (w: string, id: string, input: ReceiptReviewInput) =>
      request<ReceiptDto>('PATCH', `${ws(w)}/receipts/${id}`, input),
    applyReceipt: (w: string, id: string, input: ApplyReceiptInput) =>
      request<ReceiptDto>('POST', `${ws(w)}/receipts/${id}/apply`, input),
    matchReceipt: (w: string, id: string) => request<ReceiptDto>('POST', `${ws(w)}/receipts/${id}/match`),
    rejectReceipt: (w: string, id: string) => request<ReceiptDto>('POST', `${ws(w)}/receipts/${id}/reject`),
    deleteReceipt: (w: string, id: string) => request<void>('DELETE', `${ws(w)}/receipts/${id}`),
    /** ADR-0059: the pages a receipt keeps, in their new order; a page left out goes to the Trash. */
    setReceiptPages: (w: string, id: string, input: { version: string; fileIds: string[] }) =>
      request<ReceiptDto>('PUT', `${ws(w)}/receipts/${id}/pages`, input),

    // ----- Categories (ACC-08): add one from the category picker. The sync pull brings it to the store. ------
    categoryGroups: async (w: string, entityId: string) =>
      (
        await request<{ data: CategoryGroupDto[] }>(
          'GET',
          `${ws(w)}/category-groups?entityId=${encodeURIComponent(entityId)}`,
        )
      ).data,
    createCategory: (
      w: string,
      input: { entityId: string; name: string; type: 'income' | 'expense'; groupId?: string },
    ) => request<CategoryDto>('POST', `${ws(w)}/categories`, input),

    // ----- Business (08 §3): reads, and logging a trip. Invoices and bills are written on the web. ------------
    businesses: async (w: string) =>
      (await request<{ data: BusinessProfileDto[] }>('GET', `${ws(w)}/businesses`)).data,
    pnl: (w: string, entityId: string) => request<PnlDto>('GET', `${ws(w)}/reports/pnl?entityId=${entityId}`),
    invoices: async (w: string, entityId: string) =>
      (await request<{ data: InvoiceDto[] }>('GET', `${ws(w)}/invoices?entityId=${entityId}`)).data,
    bills: async (w: string, entityId: string) =>
      (await request<{ data: BillDto[] }>('GET', `${ws(w)}/bills?entityId=${entityId}`)).data,
    taxEstimate: (w: string, entityId: string) =>
      request<TaxEstimateDto>('GET', `${ws(w)}/tax/estimates?entityId=${entityId}`),
    mileage: (w: string, entityId: string) =>
      request<MileageSummaryDto>('GET', `${ws(w)}/mileage-trips?entityId=${entityId}`),
    createMileageTrip: (w: string, input: CreateTripRequest) =>
      request<MileageTripDto>('POST', `${ws(w)}/mileage-trips`, input),
    /** ADR-0032: the landing page over 3–24 months, ending with `month` (a first of the month) or this month. */
    businessDashboard: (w: string, entityId: string, months: number, month?: string | null) =>
      request<BusinessDashboardDto>(
        'GET',
        `${ws(w)}/businesses/${entityId}/dashboard?months=${months}${month ? `&month=${month}` : ''}`,
      ),
    updateBusiness: (w: string, entityId: string, input: Partial<UpdateBusinessProfileRequest>) =>
      request<BusinessProfileDto>('PATCH', `${ws(w)}/businesses/${entityId}`, input),
    /** A PNG or JPEG from the device; the server checks what it really is. */
    setBusinessLogo: (w: string, entityId: string, file: UploadFile) =>
      sendFile<BusinessLogoDto>(`${ws(w)}/businesses/${entityId}/logo`, file),
    removeBusinessLogo: (w: string, entityId: string) =>
      request<void>('DELETE', `${ws(w)}/businesses/${entityId}/logo`),
    /** Load these with `authHeaders()`: an image source and a download both take headers. */
    businessLogoUrl: (w: string, entityId: string, fileId: string) =>
      `${opts.baseUrl}${ws(w)}/businesses/${entityId}/logo?v=${fileId}`,
    invoicePdfUrl: (w: string, id: string) => `${opts.baseUrl}${ws(w)}/invoices/${id}/pdf`,

    // ----- Rentals (08 §3): reads, and logging rent. The rest is managed on the web. ---------------
    rentalPortfolios: async (w: string) =>
      (
        await request<{ data: { id: string; name: string; type: string }[] }>('GET', `${ws(w)}/entities`)
      ).data.filter((e) => e.type === 'rental'),
    rentRoll: (w: string, entityId: string) =>
      request<RentRollDto>('GET', `${ws(w)}/rent-roll?entityId=${entityId}`),
    arrears: (w: string, entityId: string) =>
      request<ArrearsDto>('GET', `${ws(w)}/arrears?entityId=${entityId}`),
    accountList: async (w: string) =>
      (await request<{ data: AccountDto[] }>('GET', `${ws(w)}/accounts`)).data,
    /** ACC-15: an account's holders, the whole list in order. Needs a connection; the sync pull brings it back. */
    setAccountHolders: (w: string, id: string, holders: { name?: string; memberId: string | null }[]) =>
      request<AccountDto>('PATCH', `${ws(w)}/accounts/${id}`, { holders }),
    recordRent: (w: string, leaseId: string, input: RentPaymentRequest) =>
      request<LeaseDto>('POST', `${ws(w)}/leases/${leaseId}/payments`, input),
    /** RNT-22: read-only on the phone; contacts and tenants are edited on the web. */
    rentalProperties: async (w: string, entityId: string) =>
      (await request<{ data: PropertyDto[] }>('GET', `${ws(w)}/properties?entityId=${entityId}`)).data,
    rentalContacts: async (w: string, entityId: string) =>
      (await request<{ data: RentalContactDto[] }>('GET', `${ws(w)}/rental-contacts?entityId=${entityId}`))
        .data,
    rentalTenants: async (w: string, entityId: string) =>
      (await request<{ data: TenantDto[] }>('GET', `${ws(w)}/tenants?entityId=${entityId}`)).data,

    // ----- Account details by type (ADR-0024…0027): read live; recording a loan payment needs a connection. ------
    loans: async (w: string, entityId: string) =>
      (await request<{ data: LoanDto[] }>('GET', `${ws(w)}/loans?entityId=${entityId}`)).data,
    loanSchedule: async (w: string, id: string) =>
      (await request<{ data: AmortizationRowDto[] }>('GET', `${ws(w)}/loans/${id}/schedule`)).data,
    recordLoanPayment: (w: string, id: string, input: LoanPaymentRequest) =>
      request<LoanDto>('POST', `${ws(w)}/loans/${id}/payments`, input),
    accountPerformance: (w: string, id: string, range = '1y') =>
      request<InvestmentPerformanceDto>('GET', `${ws(w)}/accounts/${id}/performance?range=${range}`),
    cardStatement: async (w: string, id: string) =>
      (await request<{ data: CardStatementDto | null }>('GET', `${ws(w)}/accounts/${id}/statement`)).data,
    interestEarned: (w: string, id: string) =>
      request<InterestEarnedDto>('GET', `${ws(w)}/accounts/${id}/interest-earned`),

    // ----- Notifications and your data (OPS-13): read live, nothing is kept on the device. ---------
    status: () => request<StatusDto>('GET', '/v1/status'),
    billing: (w: string) => request<BillingDto>('GET', `${ws(w)}/billing`),
    familyMembers: async (w: string) =>
      (await request<{ data: FamilyMemberDto[] }>('GET', `${ws(w)}/family-members`)).data,
    /** Owners, admins and partners (OPS-13; the database refuses anyone else). */
    createFamilyMember: (w: string, input: CreateFamilyMemberRequest) =>
      request<FamilyMemberDto>('POST', `${ws(w)}/family-members`, input),
    updateFamilyMember: (w: string, id: string, input: UpdateFamilyMemberRequest) =>
      request<FamilyMemberDto>('PATCH', `${ws(w)}/family-members/${encodeURIComponent(id)}`, input),
    /** Every book, archived ones too (OPS-13); adding and changing them is for owners and admins. */
    entities: async (w: string) =>
      (await request<{ data: EntityDetailDto[] }>('GET', `${ws(w)}/entities`)).data,
    createEntity: (w: string, input: CreateEntityRequest) =>
      request<EntityDetailDto>('POST', `${ws(w)}/entities`, input),
    updateEntity: (w: string, id: string, input: UpdateEntityRequest) =>
      request<EntityDetailDto>('PATCH', `${ws(w)}/entities/${encodeURIComponent(id)}`, input),
    notifications: (w: string) => request<NotificationListDto>('GET', `${ws(w)}/notifications`),
    markNotificationRead: (w: string, id: string) =>
      request<void>('POST', `${ws(w)}/notifications/${id}/read`),
    markAllNotificationsRead: (w: string) => request<void>('POST', `${ws(w)}/notifications/read-all`),
    notificationPrefs: () => request<NotificationPrefsDto>('GET', '/v1/me/notification-prefs'),
    updateNotificationPrefs: (input: UpdateNotificationPrefsRequest) =>
      request<NotificationPrefsDto>('PATCH', '/v1/me/notification-prefs', input),
    /** ADR-0049 §6: the mobile number, confirmed by a code the API texts. Changing it needs a recent sign-in. */
    phone: () => request<PhoneStatusDto>('GET', '/v1/me/phone'),
    startPhone: (phone: string) =>
      request<{ phone: string; expiresAt: string }>('POST', '/v1/me/phone', { phone }),
    confirmPhone: (code: string) => request<PhoneStatusDto>('POST', '/v1/me/phone/confirm', { code }),
    removePhone: () => request<PhoneStatusDto>('DELETE', '/v1/me/phone'),
    listBackups: async (w: string) =>
      (await request<{ data: ExportJobDto[] }>('GET', `${ws(w)}/backups`)).data,
    createBackup: (w: string, input: CreateBackupRequest) =>
      request<ExportJobDto>('POST', `${ws(w)}/backups`, input),
    /** RPT-04: one set of books for one year; it appears with the backups when ready. Needs a recent sign-in. */
    createTaxPackage: (w: string, input: CreateTaxPackageRequest) =>
      request<ExportJobDto>('POST', `${ws(w)}/tax-package`, input),
    backupDownloadUrl: (w: string, id: string) => `${opts.baseUrl}${ws(w)}/backups/${id}/download`,
    authHeaders,
    storageUsage: (w: string) => request<StorageUsageDto>('GET', `${ws(w)}/storage`),
    /** The workspace's own storage (ADR-0031). Owners only: anyone else gets a 403. */
    storageDestination: async (w: string) =>
      (await request<{ destination: StorageDestinationDto | null }>('GET', `${ws(w)}/storage-destination`))
        .destination,
    securityActivity: async () =>
      (await request<{ data: SecurityEventDto[] }>('GET', '/v1/me/security-activity')).data,
    deletionStatus: () => request<DeletionStatusDto>('GET', '/v1/me/deletion'),
    requestDeletion: (input: RequestDeletionRequest) =>
      request<DeletionStatusDto>('POST', '/v1/me/deletion', input),
    /** Keeps an account that's being deleted (BAK-09), whoever asked for the deletion. */
    cancelDeletion: () => request<DeletionStatusDto>('DELETE', '/v1/me/deletion'),

    // ----- Payroll (PRL-22): pay runs, payslips and reimbursements, read live and never stored on the device. ------
    payRuns: async (w: string, entityId: string) =>
      (await request<{ data: PayRunDto[] }>('GET', `${ws(w)}/payroll/runs?entityId=${entityId}`)).data,
    payRun: (w: string, id: string) => request<PayRunDto>('GET', `${ws(w)}/payroll/runs/${id}`),
    reimbursements: async (w: string, entityId: string) =>
      (
        await request<{ data: ReimbursementDto[] }>(
          'GET',
          `${ws(w)}/payroll/reimbursements?entityId=${entityId}`,
        )
      ).data,
    /** Current employees' vacation and sick balances (PRL-25); refused without write access to the business. */
    leaveBalances: async (w: string, entityId: string) =>
      (await request<{ data: LeaveBalancesRowDto[] }>('GET', `${ws(w)}/payroll/leave?entityId=${entityId}`))
        .data,
    payrollPeople: async (w: string, entityId: string) =>
      (await request<{ data: PayrollPersonDto[] }>('GET', `${ws(w)}/payroll/people?entityId=${entityId}`))
        .data,
    uploadReimbursementReceipt: (w: string, entityId: string, file: UploadFile) =>
      sendFile<PayrollFileDto>(`${ws(w)}/payroll/files?entityId=${entityId}&purpose=receipt`, file),
    createReimbursement: (w: string, input: CreateReimbursementRequest) =>
      request<ReimbursementDto>('POST', `${ws(w)}/payroll/reimbursements`, input),

    // ----- Payslips (PAY-03): read live, never stored on the device (PAY-09). --------------------------------
    listEmployers: async (w: string) =>
      (await request<{ data: EmployerDto[] }>('GET', `${ws(w)}/employers`)).data,
    // ----- Bills (ADR-0048 §4) ------------------------------------------------------------------------------------
    uploadBillFile: (w: string, file: UploadFile) =>
      sendFile<ReceiptFileDto>(`${ws(w)}/household-bills/files`, file),
    householdBills: async (w: string) =>
      (await request<{ data: HouseholdBillDto[] }>('GET', `${ws(w)}/household-bills`)).data,
    createHouseholdBill: (
      w: string,
      input: {
        billerId: string;
        scanId?: string;
        amount: string;
        dueDate: string;
        billDate?: string | null;
        periodStart?: string | null;
        periodEnd?: string | null;
      },
    ) => request<FiledBillDto>('POST', `${ws(w)}/household-bills`, input),
    /** ADR-0059 §4: the pages the bill keeps, in their new order; a page left out goes to the Trash. */
    setHouseholdBillPages: (w: string, id: string, input: SetHouseholdBillPagesRequest) =>
      request<HouseholdBillDto>('PUT', `${ws(w)}/household-bills/${id}/pages`, input),
    householdBill: (w: string, id: string) =>
      request<HouseholdBillDto>('GET', `${ws(w)}/household-bills/${id}`),
    /**
     * ADR-0060 §2: marks the bill paid by hand (no transaction is made; the payment is linked when it comes in), or
     * changes how a paid one was paid. Receipt files are uploaded first with `uploadBillFile`.
     */
    payHouseholdBill: (w: string, id: string, input: PayHouseholdBillRequest) =>
      request<HouseholdBillDto>('PUT', `${ws(w)}/household-bills/${id}/payment`, input),
    /** A bill marked paid by hand, open again; its receipt files go to the Trash. */
    unpayHouseholdBill: (w: string, id: string, version: number) =>
      request<HouseholdBillDto>('DELETE', `${ws(w)}/household-bills/${id}/payment?version=${version}`),
    /** Payments in the books that could be this bill's, to link by hand. */
    householdBillCandidates: async (w: string, id: string) =>
      (await request<{ data: PaymentCandidateDto[] }>('GET', `${ws(w)}/household-bills/${id}/candidates`))
        .data,
    // ----- Statements and bills to file (ADR-0051): online only, like scans ---------------------------------------
    openIntakes: async (w: string) => (await request<{ data: IntakeDto[] }>('GET', `${ws(w)}/intakes`)).data,
    resolveIntake: (
      w: string,
      id: string,
      input: { targetId: string; commitIfClean?: boolean; amount?: string; dueDate?: string },
    ) => request<IntakeDto>('POST', `${ws(w)}/intakes/${id}/resolve`, input),
    dismissIntake: (w: string, id: string) => request<IntakeDto>('POST', `${ws(w)}/intakes/${id}/dismiss`),
    uploadPayslipFile: (w: string, file: UploadFile) =>
      sendFile<ReceiptFileDto>(`${ws(w)}/payslips/files`, file),
    createPayslip: (w: string, input: Partial<CreatePayslipRequest> & { employerId: string }) =>
      request<PayslipDto>('POST', `${ws(w)}/payslips`, input),
    listPayslips: async (w: string) =>
      (await request<{ data: PayslipDto[] }>('GET', `${ws(w)}/payslips`)).data,
    getPayslip: (w: string, id: string) => request<PayslipDto>('GET', `${ws(w)}/payslips/${id}`),
    /** Path of a payslip's page; load it with the bearer header. */
    payslipFilePath: (w: string, id: string, fileId: string) => `${ws(w)}/payslips/${id}/files/${fileId}`,
    confirmPayslip: (w: string, id: string, input: ConfirmPayslipRequest) =>
      request<PayslipDto>('POST', `${ws(w)}/payslips/${id}/confirm`, input),
    deletePayslip: (w: string, id: string) => request<void>('DELETE', `${ws(w)}/payslips/${id}`),

    // ----- Tax forms received (ADR-0052 §7.2): read and acted on online, never synced ------------------------------
    taxYear: (w: string, year: number) => request<TaxYearDto>('GET', `${ws(w)}/tax-forms?year=${year}`),
    /** Review's "Tax forms to check", every year. */
    taxFormsToCheck: async (w: string) =>
      (await request<TaxFormReviewDto>('GET', `${ws(w)}/tax-forms/review`)).data,
    getTaxForm: (w: string, id: string) => request<TaxFormDto>('GET', `${ws(w)}/tax-forms/${id}`),
    updateTaxForm: (w: string, id: string, input: UpdateTaxFormRequest) =>
      request<TaxFormDto>('PATCH', `${ws(w)}/tax-forms/${id}`, input),
    confirmTaxFormReading: (w: string, id: string, version: number) =>
      request<TaxFormDto>('POST', `${ws(w)}/tax-forms/${id}/confirm`, { version }),
    acceptTaxFormDifference: (w: string, id: string, input: { box: string; note: string }) =>
      request<TaxFormDto>('POST', `${ws(w)}/tax-forms/${id}/accept`, input),
    recordFromTaxForm: (w: string, id: string, amount: string) =>
      request<TaxFormDto>('POST', `${ws(w)}/tax-forms/${id}/record`, { amount }),
    undoRecordFromTaxForm: (w: string, id: string) =>
      request<TaxFormDto>('DELETE', `${ws(w)}/tax-forms/${id}/record`),
    /**
     * One file to read (TAX-01), with the year on screen and where it came from. FormData, as statements: the native
     * upload names the part after the file on disk, and the form is shown by its file name until it's read.
     */
    uploadTaxFormFile: (w: string, file: UploadFile, fields: { year: number; source: 'scan' | 'upload' }) =>
      sendFile<TaxFormUploadDto>(`${ws(w)}/tax-forms/files`, file, false, {
        year: String(fields.year),
        source: fields.source,
      }),

    // ----- Files to provide again (ADR-0054 §5a): read and uploaded online, never synced ---------------------------
    /** Review's "Files to provide again": what the vault didn't give back, for whoever may provide it. */
    listMissingFiles: async (w: string): Promise<MissingFileDto[]> =>
      (await request<MissingFilesResponse>('GET', `${ws(w)}/missing-files`)).data,
    /** The paper again, stored under the same file. FormData, as statements: the picker's copy has its own name. */
    provideMissingFile: (w: string, fileId: string, file: UploadFile, anyway = false) =>
      sendFile<FileProvidedAgainDto>(
        `${ws(w)}/missing-files/${encodeURIComponent(fileId)}${anyway ? '?anyway=true' : ''}`,
        file,
        false,
      ),

    // ----- Bank feeds (ADR-0055 §10): read online, never synced or cached; changing a feed is on the web --------------
    /** The live feed and its accounts, for owners, admins and partners; null for anyone else, or with none. */
    bankFeed: async (w: string) =>
      (await request<{ feed: BankFeedDto | null }>('GET', `${ws(w)}/bank-feeds`)).feed,
    /** Sync now (owners, admins and partners), at most once per SIMPLEFIN_SYNC_NOW_MINUTES. */
    syncBankFeed: async (w: string, feedId: string) =>
      (
        await request<{ feed: BankFeedDto | null }>(
          'POST',
          `${ws(w)}/bank-feeds/${encodeURIComponent(feedId)}/sync`,
        )
      ).feed,
    /** The accounts a live feed imports into, and through when. */
    bankFeedLinks: async (w: string): Promise<BankFeedLinkDto[]> =>
      (await request<{ data: BankFeedLinkDto[] }>('GET', `${ws(w)}/bank-feeds/links`)).data,
    /** Bank feed imports waiting in Review (preview), one per account. */
    feedImportsWaiting: async (w: string): Promise<ImportBatchDto[]> =>
      (await request<{ data: ImportBatchDto[] }>('GET', `${ws(w)}/imports?waiting=feed`)).data,

    // ----- Family Document Vault (ADR-0054 §9, §13; PR 6): read online, never synced or cached ------------------------
    /** The connection, for owners and admins (anyone else gets a 403). Read only: changing it is on the web. */
    vaultConnection: async (w: string) =>
      (await request<{ connection: VaultConnectionDto | null }>('GET', `${ws(w)}/family-vault`)).connection,
    /** Where some files are with the vault, for the badges: at most 100 ids, each the caller can see. */
    fileStorageStates: async (w: string, fileIds: readonly string[]): Promise<FileStorageStateDto[]> =>
      (
        await request<FileStorageStatesResponse>(
          'GET',
          `${ws(w)}/family-vault/files?ids=${fileIds.map(encodeURIComponent).join(',')}`,
        )
      ).data,
    /**
     * §9 "Open in the vault": a single-use link made for this tap, in the body. Hand it straight to the system browser
     * and keep it nowhere: not in state, a cache, the offline store or a log.
     */
    vaultOpenLink: (w: string, fileId: string, mode: 'view' | 'download' = 'view') =>
      request<VaultOpenLinkDto>(
        'POST',
        `${ws(w)}/family-vault/files/${encodeURIComponent(fileId)}/link${mode === 'download' ? '?mode=download' : ''}`,
      ),

    registerPushDevice: (req: RegisterPushDeviceRequest) =>
      request<{ id: string }>('POST', '/v1/me/push-devices', req),
    removePushDevice: (token: string) =>
      request<void>('DELETE', `/v1/me/push-devices/${encodeURIComponent(token)}`),
  };
}
