/**
 * Kysely table types for schema `app` (docs/design/03-data-model.md). Hand-written in Phase 0; replaced by
 * kysely-codegen output checked in CI once the schema grows.
 */
import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';
import type { AssetDatabase } from './asset-types.js';
import type { PayrollDatabase } from './payroll-types.js';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type CalendarDateCol = ColumnType<string, string, string>;
type Int8 = ColumnType<bigint, bigint | number | string, bigint | number | string>;
type Int8Default = ColumnType<bigint, bigint | number | string | undefined, bigint | number | string>;
type Json<T = unknown> = ColumnType<T, T | string | undefined, T | string>;

export interface AppUserTable {
  id: Generated<string>;
  identity_id: string | null;
  email: string;
  display_name: Generated<string>;
  locale: Generated<string>;
  time_zone: Generated<string>;
  date_format: string | null;
  week_start: Generated<number>;
  email_verified_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
  purge_after: Date | null;
  /** When the retention job first kept this closing account because of a legal hold (migration 0080). */
  purge_held_at: Date | null;
  /** ADR-0049 §6: the number in Kratos's traits, as last seen at sign-in (migration 0055). */
  phone_e164: string | null;
  phone_verified: Generated<boolean>;
  phone_opted_out_at: Date | null;
  /** BAK-08: upload photos as they are instead of compressed (migration 0083). */
  keep_original_photos: Generated<boolean>;
}

export interface WorkspaceTable {
  id: string;
  name: string;
  base_currency: string;
  time_zone: Generated<string>;
  ai_mode: Generated<'builtin' | 'byok' | 'local' | 'off'>;
  ai_settings: Json<Record<string, unknown>>;
  priorities: Json<Record<string, unknown>>;
  inter_entity_mode: Generated<'equity' | 'due_to_from'>;
  /** AUTH-04 (ADR-0044): who must use two-step verification. */
  mfa_policy: Generated<'standard' | 'everyone'>;
  /** AUTH-07 (ADR-0044): the web's idle sign-out, 5–30 minutes. */
  idle_timeout_minutes: Generated<number>;
  /** ADR-0052 §8.4: accountants see members' tax forms. Only the owner changes it (a trigger backs the API). */
  accountant_sees_tax_forms: Generated<boolean>;
  plan: Generated<string>;
  storage_quota_bytes: Int8Default;
  deleted_at: Date | null;
  purge_after: Date | null;
  /** When the retention job first kept this closing workspace because of a legal hold (migration 0080). */
  purge_held_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type MemberRole = 'owner' | 'admin' | 'partner' | 'member' | 'viewer' | 'accountant';
export type InviteRole = Exclude<MemberRole, 'owner'>;

export interface WorkspaceMemberTable {
  workspace_id: string;
  user_id: string;
  role: MemberRole;
  status: Generated<'invited' | 'active' | 'revoked'>;
  invited_email: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EntityTable {
  workspace_id: string;
  id: string;
  type: 'personal' | 'business' | 'rental';
  name: string;
  functional_currency: string;
  fiscal_year_start_month: Generated<number>;
  business_type: string | null;
  tax_profile: Json<Record<string, unknown>>;
  archived_at: Date | null;
  /** `#rrggbb`; null lets the clients pick one from a palette by id (migration 0057). */
  color: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EntityGrantTable {
  workspace_id: string;
  user_id: string;
  entity_id: string;
  access: 'none' | 'read' | 'write';
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface FamilyMemberTable {
  workspace_id: string;
  id: string;
  name: string;
  relationship: 'self' | 'spouse_partner' | 'child' | 'parent' | 'other';
  birth_date: CalendarDateCol | null;
  color: string | null;
  status: Generated<'active' | 'inactive'>;
  linked_user_id: string | null;
  is_dependent: Generated<boolean>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CategoryGroupTable {
  workspace_id: string;
  id: string;
  entity_id: string;
  name: string;
  kind: 'income' | 'fixed' | 'daily' | 'fun' | 'savings' | 'debt' | 'business' | 'rental' | 'system';
  sort_order: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LedgerAccountTable {
  workspace_id: string;
  id: string;
  entity_id: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  subtype: Generated<string>;
  name: string;
  parent_id: string | null;
  currency: string;
  is_category: Generated<boolean>;
  category_group_id: string | null;
  tax_line_code: string | null;
  /** FAM-10: the kind of education expense this spending category holds (migration 0090). */
  education_expense_type: 'tuition_fees' | 'books_supplies' | 'room_board' | 'computer' | null;
  system_role: string | null;
  counterparty_entity_id: string | null;
  tracks_account_id: string | null;
  sort_order: Generated<number>;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type BankAccountKind =
  | 'checking'
  | 'savings'
  | 'credit_card'
  | 'cash'
  | 'loan'
  | 'mortgage'
  | 'line_of_credit'
  | 'investment'
  | 'asset'
  | 'liability';

export interface BankAccountTable {
  workspace_id: string;
  ledger_account_id: string;
  kind: BankAccountKind;
  institution: string | null;
  /** The last four of the account number. When the full number is kept (ACC-16), they're its last four. */
  last4: string | null;
  /** ACC-16 (migration 0091): the full number, sealed with FieldCrypto (label `bank_account.account_number`). */
  account_number_enc: Buffer | null;
  opening_balance_minor: Int8Default;
  opening_date: CalendarDateCol | null;
  default_member_id: string | null;
  credit_limit_minor: Int8 | null;
  /** Kept for older code (0096): the rate rounded half up to whole basis points. Read `interest_rate_ppm`. */
  interest_rate_bps: number | null;
  /** 0096: the yearly rate in parts per million (1 = 0.0001%). Null with no rate; a trigger fills it from bps for old writers. */
  interest_rate_ppm: number | null;
  statement_day: number | null;
  due_day: number | null;
  pay_from_account_id: string | null;
  pay_rule: string | null;
  pay_fixed_minor: Int8 | null;
  purchase_price_minor: Int8 | null;
  purchase_date: string | null;
  loan_account_id: string | null;
  due_date: string | null;
  /** Debt payoff (BUD-08): the minimum monthly payment. */
  min_payment_minor: Int8 | null;
  /** FLOW-03: the forecast warns below this balance (migration 0015). */
  low_balance_minor: Int8Default;
  plan_type: string | null;
  employer_id: string | null;
  employer_contributions: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** ACC-15 (migration 0091): who the bank says holds an account, in order; each optionally a family member. */
export interface AccountHolderTable {
  workspace_id: string;
  id: Generated<string>;
  ledger_account_id: string;
  position: number;
  name: string;
  member_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayeeTable {
  workspace_id: string;
  id: string;
  display_name: string;
  normalized_key: string;
  kind: Generated<string>;
  default_category_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TagTable {
  workspace_id: string;
  id: string;
  name: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TransactionTable {
  workspace_id: string;
  id: string;
  primary_entity_id: string;
  txn_date: CalendarDateCol;
  payee_raw: string | null;
  payee_id: string | null;
  description: Generated<string>;
  memo_enc: Buffer | null;
  status: Generated<'scheduled' | 'pending' | 'posted' | 'void'>;
  review_state: Generated<'auto_applied' | 'needs_review' | 'reviewed'>;
  source: Generated<
    | 'manual'
    | 'camera'
    | 'import'
    | 'receipt'
    | 'payslip'
    | 'recurring'
    | 'system'
    | 'feed'
    | 'invoice'
    | 'bill'
    | 'rent'
    | 'security_deposit'
    | 'loan'
    | 'payroll'
  >;
  dedupe_key: string | null;
  original_amount_minor: Int8 | null;
  original_currency: string | null;
  fx_rate: string | null;
  recurring_item_id: string | null;
  /** The user-level input the entries were built from (TransactionSpec in the API). */
  spec: Json<Record<string, unknown>> | null;
  posted_at: Date | null;
  statement_date: CalendarDateCol | null;
  raw_description: string | null;
  payee_key: string | null;
  /** How the category was chosen: { step, confidence, explanation, ruleId, suggested } (AI-06). */
  categorization: Json<Record<string, unknown>> | null;
  /** Field-group clocks for offline LWW: { group: { v, at } } (ADR-0013). */
  field_clock: Generated<Json<Record<string, { v: number; at: string }>>>;
  /** Travel mode (CUR-09). */
  trip_id: string | null;
  /** The receipt's wall-clock time, 'HH:MM:SS' (TZ-03); txn_date stays the statement date. */
  local_time: string | null;
  /** Where fx_rate came from (CUR-05, ADR-0014). */
  fx_rate_source: 'implied' | 'reference' | 'user' | null;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface TransactionTagTable {
  workspace_id: string;
  transaction_id: string;
  tag_id: string;
}

export interface JournalEntryTable {
  workspace_id: string;
  id: string;
  entity_id: string;
  transaction_id: string | null;
  entry_date: CalendarDateCol;
  description: Generated<string>;
  kind: Generated<string>;
  reverses_entry_id: string | null;
  locked: Generated<boolean>;
  restricted: Generated<boolean>;
  restricted_member_id: string | null;
  posted_by: string | null;
  posted_at: Generated<Date>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PostingTable {
  workspace_id: string;
  id: string;
  journal_entry_id: string;
  /** Copied from the journal entry by trigger; any value written is overwritten. */
  entity_id: ColumnType<string, string | undefined, string>;
  entry_date: ColumnType<string, string | undefined, string>;
  restricted: Generated<boolean>;
  line_no: number;
  ledger_account_id: string;
  amount_minor: Int8;
  currency: string;
  functional_amount_minor: Int8;
  fx_rate: string | null;
  member_id: string | null;
  property_id: string | null;
  unit_id: string | null;
  memo: string | null;
  cleared: Generated<'uncleared' | 'cleared' | 'reconciled'>;
  reconciliation_id: string | null;
  /** The receipt line this split came from (RCP-09 item reports). */
  receipt_line_id: string | null;
  /** In a restricted entry, this line stays visible (a payslip's net deposit; migration 0017). */
  public_line: Generated<boolean>;
  /** Copied from the journal entry by trigger (migration 0015, read models). */
  restricted_member_id: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PeriodLockTable {
  workspace_id: string;
  entity_id: string;
  locked_through: CalendarDateCol;
  locked_by: string | null;
  locked_at: Generated<Date>;
  note: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PeriodLockEventTable {
  workspace_id: string;
  id: Generated<bigint>;
  entity_id: string;
  action: 'lock' | 'unlock' | 'relock';
  locked_through: CalendarDateCol | null;
  actor_user_id: string | null;
  note: string | null;
  at: Generated<Date>;
}

export interface AuditLogTable {
  workspace_id: string;
  id: Generated<bigint>;
  actor_user_id: string | null;
  actor_type: Generated<string>;
  action: string;
  subject_type: string;
  subject_id: string | null;
  diff: Json | null;
  at: Generated<Date>;
}

export interface ChangeLogTable {
  workspace_id: string;
  /** Shared by all changes of one transaction (migration 0009); `sub` orders them. */
  seq: bigint;
  sub: number;
  table_name: string;
  row_id: string;
  op: 'insert' | 'update' | 'delete';
  entity_id: string | null;
  restricted: boolean;
  /** Whose restricted row it is, as RLS checks it (`app.can_read_restricted`); null when not restricted (0062). */
  restricted_member_id: string | null;
  changed_at: Date;
}

export interface IdempotencyKeyTable {
  workspace_id: string;
  key: string;
  request_hash: string;
  status_code: number;
  response: Json | null;
  created_at: Generated<Date>;
  expires_at: Timestamp;
}

export interface WorkspaceInviteTable {
  workspace_id: string;
  id: string;
  email: string;
  role: InviteRole;
  entity_grants: Json<{ entityId: string; access: 'none' | 'read' | 'write' }[]>;
  token_hash: string;
  invited_by: string | null;
  expires_at: Timestamp;
  accepted_at: Date | null;
  accepted_by: string | null;
  revoked_at: Date | null;
  family_member_id: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RecurringItemTable {
  workspace_id: string;
  id: string;
  primary_entity_id: string;
  name: string;
  spec: Json<Record<string, unknown>>;
  cadence: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';
  start_date: CalendarDateCol;
  end_date: CalendarDateCol | null;
  next_date: CalendarDateCol;
  auto_create: Generated<'scheduled' | 'posted'>;
  status: Generated<'active' | 'paused' | 'ended'>;
  detected: Generated<boolean>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkspaceKeyTable {
  workspace_id: string;
  key_version: Generated<number>;
  wrapped_key: Buffer;
  created_at: Generated<Date>;
}

export interface AccountVisibilityTable {
  workspace_id: string;
  user_id: string;
  ledger_account_id: string;
  hidden: Generated<boolean>;
}

/** Which books a person's calendar hides, per workspace (migration 0057). */
export interface CalendarBookPrefTable {
  workspace_id: string;
  user_id: string;
  hidden_entity_ids: Generated<string[]>;
  updated_at: Generated<Date>;
}

export interface SessionDeviceTable {
  user_id: string;
  kratos_session_id: string;
  user_agent: string | null;
  ip_address: string | null;
  first_seen_at: Generated<Date>;
  last_seen_at: Generated<Date>;
}

export interface EmailChangeRequestTable {
  id: Generated<string>;
  user_id: string;
  new_email: string;
  old_code_hash: string;
  new_code_hash: string;
  old_confirmed_at: Date | null;
  new_confirmed_at: Date | null;
  attempts: Generated<number>;
  expires_at: Generated<Date>;
  completed_at: Date | null;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
}

/** A number waiting to be confirmed by a code the API texted (ADR-0049 §6, migration 0056). */
export interface PhoneVerificationTable {
  id: Generated<string>;
  user_id: string;
  phone: string;
  code_hash: string;
  attempts: Generated<number>;
  expires_at: Generated<Date>;
  completed_at: Date | null;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
}

export interface MfaResetRequestTable {
  id: Generated<string>;
  user_id: string;
  requested_at: Generated<Date>;
  eligible_at: Generated<Date>;
  status: Generated<'pending' | 'cancelled' | 'completed'>;
  closed_at: Date | null;
}

export interface FileTable {
  workspace_id: string;
  id: string;
  kind: 'statement' | 'receipt' | 'payslip' | 'lease' | 'invoice' | 'export' | 'other' | 'logo' | 'tax_form';
  /**
   * Montra's object, or null for a file held only in the vault (ADR-0054 §5, migration 0066). Read a file's bytes
   * through `FileBytes`, never by this key alone; a check keeps it set while `location = 'montra'`.
   */
  storage_key: string | null;
  file_name: string;
  mime: string;
  bytes: Int8;
  sha256: string;
  uploaded_by: string | null;
  /** RCP-10: receipt images are kept until this date (7 years by default). */
  retain_until: CalendarDateCol | null;
  page_count: number | null;
  /** ADR-0034: the bytes in storage are sealed with the workspace data key (copies of identity documents). */
  sealed: Generated<boolean>;
  created_at: Generated<Date>;
  deleted_at: Date | null;
  /** ADR-0054 §5 (migration 0063): `vault` once the vault is the record and Montra's copy is gone (no `storage_key`). */
  location: Generated<FileLocation>;
  /** ADR-0054 §5a: the vault didn't return the file, and a person is asked to provide it again. Both or neither. */
  missing_since: Date | null;
  missing_reason: string | null;
  /** ADR-0054 §5a: provided again with a hash different from the original's. */
  replaced_sha256: string | null;
  /**
   * ADR-0057 §4 (migration 0092): the file this one was rendered from, in the same workspace. Null for an upload, and
   * once the original is deleted for good.
   */
  derived_from_file_id: string | null;
  /** ADR-0057 §4: what rendering this file is, or null for an upload. A rendering is never rendered again. */
  rendition: FileRendition | null;
  /** ADR-0057 §4 (migration 0093): a rendering "Send again" replaced. It stays in the vault; no longer current. */
  superseded_at: Date | null;
  /**
   * ADR-0059 (migration 0097): for a record PDF (`rendition = 'record_pdf'`), the files it was made from, in page order.
   * Null for every other file.
   */
  source_file_ids: string[] | null;
}

export type FileLocation = 'montra' | 'vault';
/** `statement_pdf`: a statement drawn from its rows (ADR-0057). `record_pdf`: a receipt's or bill's pages (ADR-0059). */
export type FileRendition = 'statement_pdf' | 'record_pdf';

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobTable {
  id: Generated<string>;
  workspace_id: string | null;
  queue: 'import' | 'doc' | 'schedule' | 'ai' | 'report' | 'notify';
  type: string;
  payload: Json<Record<string, unknown>>;
  status: Generated<JobStatus>;
  priority: Generated<number>;
  run_after: Generated<Date>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  locked_by: string | null;
  locked_at: Date | null;
  progress: number | null;
  result: Json<Record<string, unknown>> | null;
  error: string | null;
  then_job: Json<{ queue: string; type: string; payload: Record<string, unknown> }> | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  finished_at: Date | null;
}

export interface ImportProfileTable {
  workspace_id: string;
  id: string;
  name: string;
  institution: string | null;
  fingerprint: string;
  mapping: Json<Record<string, unknown>>;
  ledger_account_id: string | null;
  use_count: Generated<number>;
  last_used_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type ImportBatchStatus =
  | 'uploaded'
  | 'parsing'
  | 'needs_mapping'
  | 'preview'
  | 'committing'
  | 'committed'
  | 'failed'
  | 'undone'
  | 'discarded';

/** Switching from another app (IMP-13): the batches made from one export, and the user's plan for it. */
export interface ImportMigrationTable {
  workspace_id: string;
  id: string;
  source: string;
  plan: Json<Record<string, unknown>>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface ImportBatchTable {
  workspace_id: string;
  id: string;
  entity_id: string;
  ledger_account_id: string;
  /** Null for a bank feed's batch (0071), which has no file. */
  file_id: string | null;
  file_name: string;
  file_type: 'csv' | 'xlsx' | 'xls' | 'pdf' | 'qif' | 'ofx' | 'feed';
  /** Where the rows came from (0071, ADR-0055 §2): an uploaded file or a bank feed's sync. */
  source: Generated<'file' | 'feed'>;
  /** The feed account a `feed` batch came from; no foreign key, as archives leave feeds out. */
  bank_feed_account_id: string | null;
  profile_id: string | null;
  fingerprint: string | null;
  mapping: Json<Record<string, unknown>> | null;
  mapping_source: 'profile' | 'reference' | 'heuristic' | 'ai' | 'user' | null;
  mapping_confidence: string | null;
  status: Generated<ImportBatchStatus>;
  currency: string;
  rows_read: Generated<number>;
  rows_added: Generated<number>;
  rows_matched: Generated<number>;
  rows_skipped: Generated<number>;
  rows_failed: Generated<number>;
  /** Rows the commit made transfers on its own (0081, ADR-0028 amendment of 2026-11-23). */
  rows_transferred: Generated<number>;
  min_date: CalendarDateCol | null;
  max_date: CalendarDateCol | null;
  statement_opening_minor: Int8 | null;
  statement_closing_minor: Int8 | null;
  balance_check: Generated<'ok' | 'mismatch' | 'n_a'>;
  balance_gap_minor: Int8 | null;
  warnings: Json<string[]>;
  analysis: Json<Record<string, unknown>> | null;
  job_id: string | null;
  error: string | null;
  /** The migration (switching from another app) this batch belongs to (IMP-13). */
  migration_id: string | null;
  committed_at: Date | null;
  undo_until: Date | null;
  undone_at: Date | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type ImportRowStatus = 'new' | 'duplicate' | 'probable_duplicate' | 'match' | 'error';

export interface ImportRowTable {
  workspace_id: string;
  id: string;
  import_batch_id: string;
  row_no: number;
  raw: Json<string[]>;
  /** A bank feed's transaction id (0072, ADR-0055 §5): a sync skips ids already brought into the account. */
  external_id?: string | null;
  txn_date: CalendarDateCol | null;
  amount_minor: Int8 | null;
  description: string | null;
  payee_raw: string | null;
  normalized_desc: string | null;
  balance_minor: Int8 | null;
  ordinal: Generated<number>;
  dedupe_key: string | null;
  status: ImportRowStatus;
  decision: 'import' | 'skip' | 'match' | null;
  match_transaction_id: string | null;
  duplicate_of_transaction_id: string | null;
  score: string | null;
  suggestion: Json<Record<string, unknown>> | null;
  category_id: string | null;
  member_id: string | null;
  entity_id: string | null;
  error: string | null;
  outcome: 'added' | 'matched' | 'skipped' | 'failed' | null;
  transaction_id: string | null;
  created_at: Generated<Date>;
}

export interface TransactionSourceTable {
  workspace_id: string;
  transaction_id: string;
  import_row_id: string;
  import_batch_id: string;
  ledger_account_id: string;
  role: 'created' | 'matched' | 'second_leg';
  before_image: Json<Record<string, unknown>> | null;
  created_at: Generated<Date>;
}

/**
 * What making a transfer changed (0081, ADR-0028 amendment of 2026-11-23), so undoing it puts both sides back. One row
 * per transfer made from a plain transaction; `import_batch_id` is set when an import's commit made it.
 */
export interface TransferConversionTable {
  workspace_id: string;
  transaction_id: string;
  absorbed_id: string | null;
  import_batch_id: string | null;
  before: Json<Record<string, unknown>>;
  created_at: Generated<Date>;
}

export interface PayeeAliasTable {
  workspace_id: string;
  pattern: string;
  payee_id: string;
  created_at: Generated<Date>;
}

export interface ReconciliationTable {
  workspace_id: string;
  id: string;
  entity_id: string;
  ledger_account_id: string;
  statement_date: CalendarDateCol;
  statement_balance_minor: Int8;
  status: Generated<'in_progress' | 'completed' | 'undone'>;
  completed_at: Date | null;
  completed_by: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** DE-11 (migration 0039): the previous completed statement's ending balance, natural terms; 0 for the first. */
  opening_balance_minor: Int8;
  /** Set on completion: what the statement's cleared lines added and took away, natural terms. */
  deposits_minor: Int8 | null;
  payments_minor: Int8 | null;
  /** DE-12: the balance adjustment posted on finishing with a difference (natural terms, signed). */
  adjustment_transaction_id: string | null;
  adjustment_minor: Int8 | null;
  /** DE-13: undone by an owner or accountant, with their reason. */
  undone_at: Date | null;
  undone_by: string | null;
  undo_reason: string | null;
}

export interface RefImportProfileTable {
  id: string;
  name: string;
  institution: string | null;
  source: 'bank' | 'app_template';
  fingerprint: string;
  mapping: Json<Record<string, unknown>>;
  version: Generated<number>;
  updated_at: Generated<Date>;
  /** Set by a staff console save (OPS-05): the reference loader leaves the row alone (migration 0078). */
  staff_edited_at: Date | null;
}

export interface RefMerchantTable {
  id: string;
  display_name: string;
  match_key: string;
  mcc: string | null;
  category_hint: string | null;
  domain: string | null;
  logo_url: string | null;
  version: Generated<number>;
  updated_at: Generated<Date>;
  /** Set by a staff console save (OPS-05): the reference loader leaves the row alone (migration 0078). */
  staff_edited_at: Date | null;
}

export interface RuleTable {
  workspace_id: string;
  id: string;
  entity_id: string | null;
  name: string;
  scope: Generated<'transaction' | 'receipt_line'>;
  priority: Generated<number>;
  conditions: Json<Record<string, unknown>>;
  actions: Json<Record<string, unknown>>;
  origin: Generated<'user' | 'ai_suggested' | 'correction'>;
  enabled: Generated<boolean>;
  hit_count: Generated<number>;
  last_hit_at: Date | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PayeeHistoryTable {
  workspace_id: string;
  id: Generated<string>;
  payee_key: string;
  amount_band: number;
  category_id: string;
  member_id: string | null;
  count: Generated<number>;
  last_used_at: Generated<Date>;
}

/** A transfer the person made by hand, remembered for the payee (0070). */
export interface PayeeTransferTable {
  workspace_id: string;
  id: Generated<string>;
  payee_key: string;
  account_id: string;
  count: Generated<number>;
  last_used_at: Generated<Date>;
}

/** The rental property (and unit) a payee's lines went to, learned for AI-02 (0082). */
export interface PayeePropertyTable {
  workspace_id: string;
  id: Generated<string>;
  payee_key: string;
  property_id: string;
  unit_id: string | null;
  count: Generated<number>;
  last_used_at: Generated<Date>;
}

export interface CorrectionTable {
  workspace_id: string;
  id: Generated<string>;
  transaction_id: string;
  payee_key: string;
  field: 'category' | 'member' | 'entity';
  from_value: string | null;
  to_value: string | null;
  from_step: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface RuleSuggestionTable {
  workspace_id: string;
  id: Generated<string>;
  payee_key: string;
  name: string;
  conditions: Json<Record<string, unknown>>;
  actions: Json<Record<string, unknown>>;
  evidence: number;
  status: Generated<'pending' | 'accepted' | 'dismissed'>;
  rule_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AiCacheTable {
  workspace_id: string;
  task: string;
  key_hash: string;
  output: Json<unknown>;
  model: string;
  created_at: Generated<Date>;
  expires_at: Timestamp;
}

export interface AiEventTable {
  workspace_id: string;
  id: Generated<string>;
  task: string;
  provider: string;
  model: string;
  prompt_version: string;
  input_hash: string;
  outcome: 'ok' | 'cached' | 'off' | 'budget' | 'invalid_output' | 'provider_error' | 'refused';
  output: Json<unknown> | null;
  confidence: string | null;
  items: Generated<number>;
  latency_ms: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_micro_usd: Int8Default;
  user_action: 'pending' | 'accepted' | 'edited' | 'rejected' | null;
  subject_type: string | null;
  subject_id: string | null;
  created_at: Generated<Date>;
}

export interface AiUsageTable {
  workspace_id: string;
  month: CalendarDateCol;
  calls: Generated<number>;
  cost_micro_usd: Int8Default;
  /** Built-in AI only, which the service pays for (ADR-0049 §2). */
  builtin_micro_usd: Int8Default;
  /** 0, 80 or 100: the share of the month's limit the owners have been told about. */
  alerted_pct: Generated<number>;
}

export interface AiCredentialTable {
  workspace_id: string;
  provider: 'anthropic' | 'openai' | 'gemini' | 'azure_openai' | 'openai_compatible';
  key_enc: Buffer;
  last4: string;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface AiTaskTable {
  workspace_id: string;
  id: Generated<string>;
  task: string;
  input: Json<unknown>;
  status: Generated<'pending' | 'claimed' | 'done' | 'expired'>;
  subject_type: string;
  subject_id: string;
  claimed_at: Date | null;
  result: Json<unknown> | null;
  created_at: Generated<Date>;
  expires_at: Generated<Date>;
  /** 0073: the parked request's hash, so it is parked once and its answer is found again. */
  input_hash: string | null;
  /** 0073: row tasks' cache key per wire item (i0, i1, ...). */
  item_keys: string[] | null;
  /** 0073: who the work was for; the follow-up applying the answer runs as them. */
  created_by: string | null;
}

export type InsightKind =
  | 'recurring'
  | 'unusual_amount'
  | 'duplicate_charge'
  | 'new_subscription'
  | 'price_increase'
  | 'separation'
  | 'capital_improvement';

export interface InsightTable {
  workspace_id: string;
  id: Generated<string>;
  kind: InsightKind;
  entity_id: string;
  transaction_id: string | null;
  payee_key: string | null;
  dedupe_key: string;
  data: Json<Record<string, unknown>>;
  status: Generated<'open' | 'dismissed' | 'accepted'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SyncOpTable {
  workspace_id: string;
  op_id: string;
  user_id: string;
  kind: string;
  result: Json<Record<string, unknown>>;
  created_at: Generated<Date>;
}

export interface PushDeviceTable {
  id: Generated<string>;
  user_id: string;
  token: string;
  platform: 'ios' | 'android';
  device_name: string | null;
  app_version: string | null;
  created_at: Generated<Date>;
  last_seen_at: Generated<Date>;
}

// ----- Phase 5: receipts and multi-currency (migration 0012, ADR-0014) -----

export interface RefCurrencyTable {
  code: string;
  minor_units: number;
  name: string;
  symbol: string | null;
  version: Generated<number>;
  updated_at: Generated<Date>;
}

export type FxRateSource = 'ecb' | 'oxr';

export interface RefFxRateTable {
  rate_date: CalendarDateCol;
  base: string;
  quote: string;
  /** numeric(20, 10) as a string: 1 base = rate quote. */
  rate: string;
  source: FxRateSource;
  fetched_at: Generated<Date>;
}

export interface TripTable {
  workspace_id: string;
  id: Generated<string>;
  name: string;
  start_date: CalendarDateCol;
  end_date: CalendarDateCol;
  currency: string;
  time_zone: string | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export type ReceiptStatus = 'processing' | 'inbox' | 'matched' | 'needs_review' | 'rejected';

export interface ReceiptTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  source: Generated<'camera' | 'upload' | 'order_import'>;
  /** Ordered: multi-shot pages and PDF invoices keep page order. */
  attachment_ids: Generated<string[]>;
  status: Generated<ReceiptStatus>;
  merchant: string | null;
  merchant_raw: string | null;
  /** The store's details as printed (migration 0047). */
  store_address: string | null;
  store_phone: string | null;
  store_website: string | null;
  payee_id: string | null;
  receipt_date: CalendarDateCol | null;
  local_time: string | null;
  currency: string | null;
  subtotal_minor: Int8 | null;
  tax_minor: Int8Default;
  /** Prices include the tax (VAT receipts): reported, not added (migration 0014). */
  tax_included: Generated<boolean>;
  discount_minor: Int8Default;
  fees_minor: Int8Default;
  tip_minor: Int8Default;
  total_minor: Int8 | null;
  card_last4: string | null;
  validation_gap_minor: Int8 | null;
  /** { provider, model, confidence, warnings[], mode } */
  extraction: Json<Record<string, unknown>> | null;
  transaction_id: string | null;
  match_score: string | null;
  /** [{ transactionId, score, reasons[] }] */
  match_candidates: Json<unknown[]> | null;
  fx_rate: string | null;
  trip_id: string | null;
  order_ref: string | null;
  ocr_text: string | null;
  /** Generated tsvector over merchant and OCR text (RCP-10); query it with sql, never write it. */
  search: ColumnType<string, never, never>;
  /** Null for a personal receipt: no minimum retention (migration 0088). */
  retain_until: ColumnType<string | null, string | null | undefined, string | null>;
  reviewed_at: Date | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface ReceiptLineTable {
  workspace_id: string;
  id: Generated<string>;
  receipt_id: string;
  line_no: number;
  raw_text: string;
  expanded_name: string | null;
  /** numeric(12, 3) as a string. */
  qty: string | null;
  unit_price_minor: Int8 | null;
  /** Negative for returns (RCP-08); is_return must agree. */
  line_total_minor: Int8;
  discount_minor: Int8Default;
  taxable: Generated<boolean>;
  is_return: Generated<boolean>;
  category_id: string | null;
  entity_id: string | null;
  member_id: string | null;
  confidence: string | null;
  categorization: Json<Record<string, unknown>> | null;
  /** Normalized printed text, for item history (RCP-03/06). */
  item_key: string | null;
  /** Why the line is for its member (0094): { source, explanation, ruleId }. Null for lines stored before. */
  member_reason: Json<Record<string, unknown>> | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ReceiptFlagDismissalTable {
  workspace_id: string;
  transaction_id: string;
  dismissed_by: string | null;
  created_at: Generated<Date>;
}

// Phase 6: budgeting, goals, expected income, recommendations and read models (migration 0015, ADR-0015).

export type BudgetMethod = 'zero_based' | 'category_limits' | 'light';
export type BudgetPeriodType = 'monthly' | 'weekly' | 'biweekly';
export type RolloverMode = 'carry_surplus' | 'carry_deficit' | 'carry_both' | 'reset';

export interface BudgetTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  /** Null = the household budget (FAM-06). */
  member_id: string | null;
  name: string;
  method: Generated<BudgetMethod>;
  period_type: Generated<BudgetPeriodType>;
  /** Weekly/biweekly: the first day of a period. */
  anchor_date: CalendarDateCol | null;
  /** UP-11 light mode: savings set aside first each period. */
  revenue_target_minor: Int8 | null;
  savings_target_minor: Int8 | null;
  archived_at: Date | null;
  created_by: string | null;
  /** Bumped by every period, line and move change: the budget's concurrency token. */
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BudgetPeriodTable {
  workspace_id: string;
  id: Generated<string>;
  budget_id: string;
  start_date: CalendarDateCol;
  end_date: CalendarDateCol;
  /** BUD-03: null = derived from expected income. */
  expected_income_minor: Int8 | null;
  status: Generated<'open' | 'closed'>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BudgetLineTable {
  workspace_id: string;
  budget_period_id: string;
  category_id: string;
  assigned_minor: Int8Default;
  rollover_mode: Generated<RolloverMode>;
  updated_at: Generated<Date>;
}

export interface BudgetMoveTable {
  workspace_id: string;
  id: Generated<string>;
  budget_period_id: string;
  /** Null = "left to assign". */
  from_category_id: string | null;
  to_category_id: string | null;
  amount_minor: Int8;
  note: string | null;
  moved_by: string | null;
  moved_at: Generated<Date>;
}

export type GoalType = 'emergency_fund' | 'debt_payoff' | 'savings' | 'sinking_fund';

export interface GoalTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  member_id: string | null;
  name: string;
  type: GoalType;
  target_minor: Int8 | null;
  due_date: CalendarDateCol | null;
  category_id: string | null;
  strategy: 'snowball' | 'avalanche' | null;
  linked_account_ids: Generated<string[]>;
  extra_payment_minor: Int8 | null;
  archived_at: Date | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type IncomeCadence = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';

export interface ExpectedIncomeTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  member_id: string | null;
  name: string;
  source_type: 'salary' | 'business' | 'rent' | 'other';
  amount_minor: Int8;
  currency: string;
  cadence: IncomeCadence;
  next_date: CalendarDateCol;
  account_id: string | null;
  payee_key: string | null;
  /** PAY-07: follows this employer's payslips. */
  employer_id: string | null;
  active: Generated<boolean>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type RecommendationType =
  | 'REC-01'
  | 'REC-02'
  | 'REC-03'
  | 'REC-04'
  | 'REC-05'
  | 'REC-06'
  | 'REC-07'
  | 'REC-08'
  | 'REC-09'
  | 'BIZ-09'
  | 'BIZ-11';
export type RecommendationStatus = 'open' | 'accepted' | 'edited' | 'dismissed' | 'expired';

export interface RecommendationTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  budget_id: string | null;
  type: RecommendationType;
  period_start: CalendarDateCol;
  dedupe_key: string;
  payload: Json<Record<string, unknown>>;
  wording: string | null;
  status: Generated<RecommendationStatus>;
  notified_at: Date | null;
  resolved_at: Date | null;
  resolved_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Read model (trigger-maintained, select only). Zero uuid = Household / no restricted member. */
export interface CategoryActivityMonthlyTable {
  workspace_id: string;
  entity_id: string;
  ledger_account_id: string;
  month: CalendarDateCol;
  member_key: string;
  restricted: boolean;
  restricted_member_key: string;
  /** Σ functional amounts, debit positive. */
  activity_minor: Int8;
  postings: number;
}

/** Read model (trigger-maintained, select only): balance through a date = Σ delta. */
export interface AccountBalanceDailyTable {
  workspace_id: string;
  entity_id: string;
  ledger_account_id: string;
  date: CalendarDateCol;
  restricted: boolean;
  restricted_member_key: string;
  delta_minor: Int8;
  functional_delta_minor: Int8;
}

// Phase 7: employers and payslips (migration 0017, ADR-0016). Amounts are positive minor units.

export type EmployerType = 'employer' | 'freelance' | 'pension' | 'benefits' | 'other';
export type PayFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';

export interface EmployerTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  member_id: string;
  name: string;
  type: Generated<EmployerType>;
  pay_frequency: Generated<PayFrequency>;
  deposit_account_id: string;
  payee_key: string | null;
  retirement_account_id: string | null;
  archived_at: Date | null;
  restricted: Generated<boolean>;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type PayslipStatus = 'processing' | 'needs_review' | 'posted' | 'rejected';

export interface PayslipTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  employer_id: string;
  member_id: string;
  status: Generated<PayslipStatus>;
  pay_date: CalendarDateCol | null;
  period_start: CalendarDateCol | null;
  period_end: CalendarDateCol | null;
  currency: string;
  gross_minor: Int8Default;
  net_minor: Int8Default;
  employer_posted_minor: Int8Default;
  attachment_ids: Generated<string[]>;
  /** { provider, model, confidence, warnings[], mode } */
  extraction: Json<Record<string, unknown>> | null;
  transaction_id: string | null;
  /** The matched deposit's spec before the payslip took it over (restored if the payslip is deleted). */
  deposit_spec: Json<Record<string, unknown>> | null;
  /** [{ transactionId, date, amount, payee }] when more than one deposit could be this pay. */
  match_candidates: Json<unknown[]> | null;
  restricted: Generated<boolean>;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type PayslipLineSection = 'earning' | 'pre_tax' | 'tax' | 'post_tax' | 'employer';

export interface PayslipLineTable {
  workspace_id: string;
  id: Generated<string>;
  payslip_id: string;
  line_no: number;
  section: PayslipLineSection;
  code: string;
  label: string;
  amount_minor: Int8;
  ytd_minor: Int8 | null;
  ledger_account_id: string | null;
}

export interface EmployerDepositTable {
  workspace_id: string;
  id: Generated<string>;
  employer_id: string;
  account_id: string;
  amount_minor: Int8;
  sort_order: Generated<number>;
}

export interface PayslipDepositTable {
  workspace_id: string;
  id: Generated<string>;
  payslip_id: string;
  account_id: string;
  amount_minor: Int8;
  sort_order: Generated<number>;
  transaction_id: string | null;
  deposit_spec: Json<unknown> | null;
}

/** A scanned document read before it's filed (migration 0048, ADR-0048 §3); its uploader's own. */
export interface DocumentScanTable {
  workspace_id: string;
  id: Generated<string>;
  user_id: string;
  kind: 'statement' | 'payslip' | 'bill';
  file_ids: string[];
  status: Generated<'reading' | 'ready' | 'failed' | 'used'>;
  result: Json<Record<string, unknown>> | null;
  detected: Json<Record<string, unknown>> | null;
  error: string | null;
  used_id: string | null;
  job_id: string | null;
  /** File the bill automatically once its biller is learned (migration 0058, ADR-0051). */
  auto_file: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** A statement or bill without a destination yet (migration 0058, ADR-0051); the workspace's. */
export interface DocumentIntakeTable {
  workspace_id: string;
  id: Generated<string>;
  kind: 'statement' | 'bill';
  file_ids: string[];
  file_name: string;
  file_type: 'csv' | 'xlsx' | 'xls' | 'pdf' | 'qif' | 'ofx' | 'image';
  status: Generated<'reading' | 'suggested' | 'review' | 'importing' | 'done' | 'dismissed'>;
  reason: string | null;
  signal: string | null;
  detected: Json<Record<string, unknown>> | null;
  reading: Json<Record<string, unknown>> | null;
  target_id: string | null;
  automatic: Generated<boolean>;
  commit_if_clean: Generated<boolean>;
  import_batch_id: string | null;
  scan_id: string | null;
  filed: Json<Record<string, unknown>> | null;
  job_id: string | null;
  created_by: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * Per workspace, kind and signal: the account or biller it points to (migration 0058, ADR-0051 §3); for tax forms the
 * employer or account (`tax_issuer`) or the family member (`tax_person`) (migration 0059, ADR-0052 §4).
 */
export interface MatchMemoryTable {
  workspace_id: string;
  id: Generated<string>;
  kind: 'statement' | 'bill' | 'tax_issuer' | 'tax_person';
  signal: string;
  target_id: string;
  confirmations: Generated<number>;
  last_confirmed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type TaxFormKind = 'w2' | '1099_int' | '1099_div' | '1098';
export type TaxFormStatus = 'reading' | 'review' | 'confirmed' | 'dismissed' | 'superseded';

/**
 * A tax form received (migration 0059, ADR-0052 §3). `boxes` is checked by `parseTaxFormBoxes` in @montra/domain:
 * money as strings of integer minor units.
 */
export interface TaxFormTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  tax_year: number;
  kind: TaxFormKind;
  corrected: Generated<boolean>;
  supersedes_id: string | null;
  issuer_name: string | null;
  /** Nine digits, only when the printed TIN is EIN-shaped. */
  issuer_ein: string | null;
  issuer_tin_last4: string | null;
  person_tin_last4: string | null;
  account_last4: string | null;
  person_member_id: string | null;
  restricted: Generated<boolean>;
  boxes: Json<Record<string, unknown>>;
  file_ids: Generated<string[]>;
  pages: number[] | null;
  sha256: string | null;
  status: Generated<TaxFormStatus>;
  reason: string | null;
  source: 'upload' | 'scan' | 'typed';
  reading: Json<Record<string, unknown>> | null;
  detected: Json<Record<string, unknown>> | null;
  accepted: Json<Record<string, unknown>> | null;
  job_id: string | null;
  created_by: string | null;
  confirmed_by: string | null;
  confirmed_at: Date | null;
  deleted_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** What a tax form is matched to: an employer, or one of several accounts (migration 0059). */
export interface TaxFormTargetTable {
  workspace_id: string;
  id: Generated<string>;
  tax_form_id: string;
  employer_id: string | null;
  account_id: string | null;
  created_at: Generated<Date>;
}

/** An expected tax form that won't come (migration 0059, ADR-0052 §7.1). */
export interface TaxFormWaiverTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  tax_year: number;
  kind: TaxFormKind;
  employer_id: string | null;
  account_id: string | null;
  person_member_id: string | null;
  reason: 'not_issued' | 'combined' | 'other';
  note: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** A provider that sends a budget category's bills (migration 0049, ADR-0048 §4). */
export interface BillerTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  category_id: string;
  name: string;
  match_key: string;
  member_id: string | null;
  account_last4: string | null;
  due_day: number | null;
  cadence: Generated<'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly'>;
  archived_at: Date | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** How a bill was paid (migration 0099, ADR-0060). */
export type BillPaymentMethod = 'online' | 'card' | 'bank_transfer' | 'check' | 'cash' | 'other';

/** A bill from a biller on personal books (migration 0050, ADR-0048 §4). */
export interface HouseholdBillTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  biller_id: string;
  member_id: string | null;
  status: Generated<'open' | 'paid' | 'void'>;
  amount_minor: Int8;
  currency: string;
  due_date: CalendarDateCol;
  bill_date: CalendarDateCol | null;
  period_start: CalendarDateCol | null;
  period_end: CalendarDateCol | null;
  attachment_ids: Generated<string[]>;
  transaction_id: string | null;
  paid_at: Date | null;
  /** How it was paid (migration 0099, ADR-0060): set when paid. */
  paid_on: CalendarDateCol | null;
  paid_by: 'auto' | 'manual' | null;
  payment_amount_minor: Int8 | null;
  payment_method: BillPaymentMethod | null;
  payment_account_id: string | null;
  payment_reference: string | null;
  payment_note: string | null;
  payment_file_ids: Generated<string[]>;
  extraction: Json<Record<string, unknown>> | null;
  created_by: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SavedReportTable {
  workspace_id: string;
  id: string;
  user_id: string;
  name: string;
  type: string;
  filters: Json<Record<string, unknown>>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type NotificationChannelStatus = 'sent' | 'off' | 'capped' | 'failed' | 'none';

export interface NotificationTable {
  workspace_id: string;
  id: Generated<string>;
  user_id: string;
  type: string;
  title: string;
  body: Generated<string>;
  link: string | null;
  dedupe_key: string;
  deliver_after: Timestamp;
  email_status: NotificationChannelStatus | null;
  push_status: NotificationChannelStatus | null;
  read_at: Date | null;
  created_at: Generated<Date>;
}

export interface NotificationPrefTable {
  user_id: string;
  channels: Json<Record<string, { inApp: boolean; email: boolean; push: boolean }>>;
  quiet_start: number | null;
  quiet_end: number | null;
  daily_cap: Generated<number>;
  digest_weekday: Generated<number>;
  large_transaction_minor: Int8Default;
  low_balance_days: Generated<number>;
  import_reminder_days: Generated<number>;
  email_unsubscribed_at: Date | null;
  unsubscribe_token: Generated<string>;
  version: Int8Default;
  updated_at: Generated<Date>;
  /** ADR-0049 §6: texts, off until the person turns them on (migration 0055). */
  sms_security: Generated<boolean>;
  sms_reminders: Generated<boolean>;
}

// Phase 11: running the service (migration 0021, ADR-0020).

export interface SubscriptionTable {
  workspace_id: string;
  plan: Generated<string>;
  status: Generated<string>;
  provider: string | null;
  customer_ref: string | null;
  subscription_ref: string | null;
  billing_interval: string | null;
  trial_end: Date | null;
  current_period_end: Date | null;
  grace_until: Date | null;
  cancel_at_period_end: Generated<boolean>;
  updated_at: Generated<Date>;
  /** ADR-0049: the version of the plan it's on. Null only on rows written before migration 0051 by an old task. */
  plan_version_id: string | null;
  /** A move to a version that gives less, from the first renewal on or after a date (migration 0052). */
  pending_version_id: string | null;
  pending_from: Date | null;
}

// Plans as data (migration 0051, ADR-0049 §1).

export interface PlanTable {
  key: string;
  name: string;
  description: Generated<string>;
  sort_order: Generated<number>;
  offered: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PlanVersionTable {
  id: Generated<string>;
  plan_key: string;
  version: number;
  /** PlanEntitlements in @montra/domain, checked with parseEntitlements. */
  entitlements: Json<unknown>;
  created_by: string | null;
  created_at: Generated<Date>;
  /** When it becomes the plan's current version (migration 0052). */
  effective_from: Generated<Date>;
}

export interface PlanPriceTable {
  id: Generated<string>;
  plan_version_id: string;
  provider: 'stripe' | 'apple' | 'google';
  billing_interval: 'month' | 'year';
  price_ref: string;
  amount_minor: Int8;
  currency: string;
  active: Generated<boolean>;
  created_at: Generated<Date>;
}

/** A customer told about a plan change that gives them less, once (migration 0052). */
/** Reminder texts a workspace sent in a month, against its plan's smsMonthly (migration 0055). */
export interface SmsUsageTable {
  workspace_id: string;
  month: string;
  sent: Generated<number>;
}

export interface PlanChangeNoticeTable {
  id: Generated<string>;
  version_id: string;
  workspace_id: string;
  apply_at: Date;
  sent_at: Date | null;
  created_at: Generated<Date>;
}

export interface FeatureFlagTable {
  key: string;
  enabled: Generated<boolean>;
  rollout: Generated<number>;
  note: Generated<string>;
  updated_at: Generated<Date>;
}

export interface FeatureFlagOverrideTable {
  key: string;
  workspace_id: string;
  enabled: boolean;
}

export interface SystemNoticeTable {
  id: Generated<string>;
  kind: string;
  title: string;
  body: Generated<string>;
  show_from: Generated<Date>;
  starts_at: Date | null;
  ends_at: Date | null;
  created_at: Generated<Date>;
}

/** AUTH-08 (ADR-0042): failed attempts per keyed hash, kept by the auth gateway. */
export interface AuthThrottleTable {
  key: string;
  failures: Generated<number>;
  window_started: Generated<Date>;
  locked_until: Date | null;
  updated_at: Generated<Date>;
}

export interface SystemSettingTable {
  key: string;
  value: string;
  updated_at: Generated<Date>;
}

export interface SupportGrantTable {
  workspace_id: string;
  id: Generated<string>;
  granted_by: string;
  reason: Generated<string>;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Generated<Date>;
}

export interface SupportRequestTable {
  id: Generated<string>;
  user_id: string;
  workspace_id: string | null;
  kind: string;
  subject: string;
  body: string;
  context: Json<Record<string, unknown>>;
  screenshot: Buffer | null;
  status: Generated<string>;
  created_at: Generated<Date>;
}

export interface AdminLogTable {
  id: Generated<string>;
  staff_id: string;
  action: string;
  subject: string | null;
  detail: Json<Record<string, unknown>>;
  at: Generated<Date>;
}

export interface ReconciliationRunTable {
  id: Generated<string>;
  finished_at: Generated<Date>;
  unbalanced_entries: number;
  read_model_gaps: number;
  sample: Json<unknown[]>;
}

export interface SecurityEventTable {
  id: Generated<string>;
  user_id: string;
  workspace_id: string | null;
  kind: string;
  detail: Json<Record<string, unknown>>;
  at: Generated<Date>;
}

export interface ExportJobTable {
  workspace_id: string;
  id: string;
  requested_by: string;
  kind: 'backup' | 'tax_package';
  entity_id: string | null;
  tax_year: number | null;
  status: Generated<'queued' | 'running' | 'ready' | 'failed' | 'expired'>;
  encrypted: Generated<boolean>;
  storage_key: string | null;
  file_name: string | null;
  bytes: Int8 | null;
  error: string | null;
  created_at: Generated<Date>;
  finished_at: Date | null;
  expires_at: Date | null;
  /** ADR-0031 §7: a copy sent to the workspace's own storage. */
  destination_id: Generated<string | null>;
  destination_status: Generated<StorageCopyStatus | null>;
  destination_path: Generated<string | null>;
  destination_error: Generated<string | null>;
  destination_attempts: Generated<number>;
  destination_next_at: Generated<Date | null>;
  scheduled: Generated<boolean>;
  /** ADR-0054 §5a: files the archive couldn't include, listed in its README (migration 0068). */
  missing_files: Generated<number>;
  /** A background archive waiting once for the vault's daily read cap to reset, until then. */
  waiting_until: Generated<Date | null>;
}

export type StorageCopyStatus = 'pending' | 'done' | 'failed' | 'pruned';

export interface BackupScheduleTable {
  workspace_id: string;
  user_id: string;
  cadence: 'weekly' | 'monthly';
  destination: Generated<'email_link' | 'storage'>;
  next_run_on: CalendarDateCol;
  last_run_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  /** A scheduled password's key, wrapped by the KMS port (ADR-0031 §7). Never the password. */
  wrapped_key: Generated<Buffer | null>;
  kdf: ColumnType<Record<string, unknown> | null, string | null | undefined, string | null>;
}

// Your own storage (migration 0029, ADR-0031).

/** `fdv` is the household's Family Document Vault (ADR-0054, migration 0063); the others are mirrors (ADR-0031). */
export type StorageDestinationKind = 's3' | 'webdav' | 'fdv';
export type StorageFileKind =
  'statement' | 'receipt' | 'payslip' | 'lease' | 'invoice' | 'other' | 'tax_form';

export interface StorageDestinationTable {
  workspace_id: string;
  id: Generated<string>;
  kind: StorageDestinationKind;
  label: string;
  /** What isn't secret: { endpoint, region, bucket, pathStyle } or { url, username }. */
  config: Json<Record<string, unknown>>;
  /**
   * Sealed by FieldCrypto as 'storage_destination.secret'. Never sent to a client. Null only for a vault connection
   * disconnected while files were held only in the vault: its key is wiped (ADR-0054 §10, migration 0068).
   */
  secret_enc: Buffer | null;
  secret_hint: string | null;
  folder: string;
  mirror_files: Generated<boolean>;
  file_kinds: Generated<StorageFileKind[]>;
  delete_with_montra: Generated<boolean>;
  keep_backups: Generated<number>;
  can_delete: Generated<boolean>;
  /** `needs_vault` is for a vault connection only: something needs a person on the vault's side (ADR-0054 §12). */
  status: Generated<'active' | 'paused' | 'failing' | 'needs_vault' | 'disconnected'>;
  consecutive_failures: Generated<number>;
  last_success_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  version: Int8Default;
}

export interface StorageMirrorItemTable {
  workspace_id: string;
  destination_id: string;
  file_id: string;
  status: Generated<'pending' | 'done' | 'failed' | 'skipped' | 'delete'>;
  attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  last_error: string | null;
  remote_path: string | null;
  bytes: Int8 | null;
  mirrored_at: Date | null;
  created_at: Generated<Date>;
}

// The household's Family Document Vault (migration 0063, ADR-0054 §11). Owners and admins only.

/**
 * `converted` (migration 0093, ADR-0057 §1): a file the vault doesn't keep, sent as PDFs rendered from it instead. The
 * row stays for the original, which is never sent itself; each PDF has a row of its own.
 */
export type VaultItemStatus =
  | 'queued'
  | 'pending'
  | 'received'
  | 'filed'
  | 'not_kept'
  | 'failed'
  | 'out_of_reach'
  | 'delete'
  | 'converted';
/** ADR-0057 §4 (migration 0093): how far a converted original's conversion to PDF got. */
export type VaultRenderState = 'rendering' | 'rendered' | 'not_converted' | 'import_undone';

export interface VaultConnectionStateTable {
  workspace_id: string;
  destination_id: string;
  destination_kind: Generated<'fdv'>;
  feed_cursor: string | null;
  feed_read_at: Date | null;
  full_read_at: Date | null;
  checked_at: Date | null;
  next_check_at: Generated<Date>;
  daily_reset_at: Date | null;
  send_held_until: Date | null;
  read_held_until: Date | null;
  clock_offset_ms: number | null;
  key_rotation: Generated<'none' | 'made' | 'registered'>;
  key_rotation_at: Date | null;
  /** §9: when the job next reads the changes feed; null while Montra may not read (migration 0065). */
  feed_next_at: Date | null;
  /** §9: a full read of the feed in progress (the first, or starting over), since then (migration 0065). */
  full_read_started_at: Date | null;
  /** §10 "Bring the files back": when the job next looks; null while none are being brought back (migration 0068). */
  bring_back_at: Date | null;
  /** What happens once they are back: the connection stays, or is disconnected. */
  bring_back_then: 'keep' | 'disconnect' | null;
  /** The owner who asked, for the security log. */
  bring_back_by: string | null;
  updated_at: Generated<Date>;
}

export interface VaultItemTable {
  workspace_id: string;
  destination_id: string;
  destination_kind: Generated<'fdv'>;
  file_id: string;
  /** Chosen once, before the first send; a trigger refuses changing it. */
  vault_ref: string | null;
  status: Generated<VaultItemStatus>;
  not_kept_reason: string | null;
  resend_allowed: Generated<boolean>;
  auto_resends: Generated<number>;
  /** Null for a document the vault filed that Montra may not read (migration 0064). */
  vault_document_id: string | null;
  vault_version: string | null;
  vault_sha256: string | null;
  vault_meta: Json<Record<string, unknown>> | null;
  /** The vault says Montra could download the exact file it sent again; null until it has said (migration 0064). */
  content_available: boolean | null;
  /** §9: when the changes feed last showed this row's document (migration 0065). */
  feed_seen_at: Date | null;
  received_at: Date | null;
  filed_at: Date | null;
  /** §5: Montra's object still to remove once the vault is the record, and when it was removed. */
  source_key: string | null;
  source_removed_at: Date | null;
  /** §5: when the job next looks at removing Montra's copy of a filed file; null when there is nothing to look at (0067). */
  remove_at: Date | null;
  /** ADR-0057 §1, §4 (0093): for a `converted` original only, how far its conversion got. */
  render_state: VaultRenderState | null;
  /** ADR-0057 §3, §4 (0093): what the original's current PDFs were made with, or were asked for. */
  render_options: Json<Record<string, unknown>> | null;
  /** ADR-0057 §7 (0093): this row's file is a PDF with its original attached inside it. */
  carries_original: Generated<boolean>;
  /** ADR-0059 (0097): the record this file is a page of had its pages moved or removed; its PDF is made again. */
  pages_changed_at: Date | null;
  attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type BankFeedProvider = 'simplefin';
export type BankFeedStatus =
  'active' | 'needs_attention' | 'revoked' | 'payment_required' | 'paused' | 'failing' | 'disconnected';

/** A workspace's bank feed (0071, ADR-0055 §2): one live per provider; the access URL sealed in `secret_enc`. */
export interface BankFeedTable {
  workspace_id: string;
  id: Generated<string>;
  provider: BankFeedProvider;
  status: Generated<BankFeedStatus>;
  /** Null once disconnected. Read only by connecting and syncing; never returned. */
  secret_enc: Buffer | null;
  host: string | null;
  label: string | null;
  connected_by: string | null;
  connected_at: Generated<Date>;
  disconnected_at: Date | null;
  /** The minute of the workspace's local day the daily sync runs at (0–1439). */
  sync_minute: number;
  last_sync_at: Date | null;
  last_success_at: Date | null;
  next_sync_at: Date | null;
  last_manual_sync_at: Date | null;
  attempts: Generated<number>;
  last_error: string | null;
  attention_notified_at: Date | null;
  requests_day: CalendarDateCol | null;
  requests_today: Generated<number>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type BankFeedAccountState = 'new' | 'linked' | 'ignored';
export type BankFeedProblem = 'reauth_needed' | 'account_failed' | 'missing_data' | 'unknown';

/** An account a feed reports (0071, ADR-0055 §4): linked to a Montra account, ignored, or not decided yet. */
export interface BankFeedAccountTable {
  workspace_id: string;
  id: Generated<string>;
  bank_feed_id: string;
  provider_account_id: string;
  provider_institution_id: string | null;
  name: string;
  institution_name: string | null;
  /** Null for a custom currency, which can't be linked. */
  currency: string | null;
  ledger_account_id: string | null;
  state: Generated<BankFeedAccountState>;
  start_date: CalendarDateCol | null;
  synced_through: CalendarDateCol | null;
  last_balance_minor: Int8 | null;
  last_available_minor: Int8 | null;
  balance_date: CalendarDateCol | null;
  problem: BankFeedProblem | null;
  last_error: string | null;
  missing_since: Date | null;
  last_seen_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One sync of a feed (0071, ADR-0055 §2), kept 90 days: what it used and made, never a provider response. */
export interface BankFeedRunTable {
  workspace_id: string;
  id: Generated<string>;
  bank_feed_id: string;
  trigger: 'connect' | 'first' | 'schedule' | 'manual';
  started_at: Generated<Date>;
  finished_at: Date | null;
  outcome: Generated<'running' | 'ok' | 'partial' | 'held' | 'failed'>;
  requests: Generated<number>;
  accounts: Generated<number>;
  batches: Generated<number>;
  rows_read: Generated<number>;
  error: string | null;
}

export interface RestoreJobTable {
  id: string;
  user_id: string;
  status: Generated<'uploaded' | 'ready' | 'restoring' | 'done' | 'failed'>;
  storage_key: string;
  wrapped_key: Buffer;
  preview: Json<unknown> | null;
  mode: 'new' | 'existing' | null;
  target_workspace_id: string | null;
  result: Json<unknown> | null;
  error: string | null;
  created_at: Generated<Date>;
  finished_at: Date | null;
  expires_at: Timestamp;
}

/**
 * RCP-10 (migration 0079): a receipt or file past its retention date, waiting for an owner. Owners read it; only the
 * `app.retention_*` functions write it. Purged by the retention job once approved, unless a legal hold stops it.
 */
export interface RetentionItemTable {
  workspace_id: string;
  kind: 'receipt' | 'file';
  subject_id: string;
  retain_until: CalendarDateCol;
  found_at: Generated<Date>;
  approved_at: Date | null;
  approved_by: string | null;
}

export interface Database extends PayrollDatabase, AssetDatabase {
  'app.app_user': AppUserTable;
  'app.workspace': WorkspaceTable;
  'app.workspace_member': WorkspaceMemberTable;
  'app.entity': EntityTable;
  'app.entity_grant': EntityGrantTable;
  'app.family_member': FamilyMemberTable;
  'app.category_group': CategoryGroupTable;
  'app.ledger_account': LedgerAccountTable;
  'app.bank_account': BankAccountTable;
  'app.account_holder': AccountHolderTable;
  'app.payee': PayeeTable;
  'app.tag': TagTable;
  'app.transaction': TransactionTable;
  'app.transaction_tag': TransactionTagTable;
  'app.journal_entry': JournalEntryTable;
  'app.posting': PostingTable;
  'app.period_lock': PeriodLockTable;
  'app.period_lock_event': PeriodLockEventTable;
  'app.audit_log': AuditLogTable;
  'app.change_log': ChangeLogTable;
  'app.idempotency_key': IdempotencyKeyTable;
  'app.workspace_invite': WorkspaceInviteTable;
  'app.recurring_item': RecurringItemTable;
  'app.workspace_key': WorkspaceKeyTable;
  'app.account_visibility': AccountVisibilityTable;
  'app.calendar_book_pref': CalendarBookPrefTable;
  'app.session_device': SessionDeviceTable;
  'app.email_change_request': EmailChangeRequestTable;
  'app.phone_verification': PhoneVerificationTable;
  'app.mfa_reset_request': MfaResetRequestTable;
  'app.file': FileTable;
  'app.job': JobTable;
  'app.import_profile': ImportProfileTable;
  'app.import_batch': ImportBatchTable;
  'app.import_migration': ImportMigrationTable;
  'app.import_row': ImportRowTable;
  'app.transaction_source': TransactionSourceTable;
  'app.transfer_conversion': TransferConversionTable;
  'app.payee_alias': PayeeAliasTable;
  'app.reconciliation': ReconciliationTable;
  'ref.import_profile': RefImportProfileTable;
  'ref.merchant': RefMerchantTable;
  'app.rule': RuleTable;
  'app.payee_history': PayeeHistoryTable;
  'app.payee_transfer': PayeeTransferTable;
  'app.payee_property': PayeePropertyTable;
  'app.correction': CorrectionTable;
  'app.rule_suggestion': RuleSuggestionTable;
  'app.ai_cache': AiCacheTable;
  'app.ai_event': AiEventTable;
  'app.ai_usage': AiUsageTable;
  'app.ai_credential': AiCredentialTable;
  'app.ai_task': AiTaskTable;
  'app.insight': InsightTable;
  'app.sync_op': SyncOpTable;
  'app.push_device': PushDeviceTable;
  'ref.currency': RefCurrencyTable;
  'ref.fx_rate': RefFxRateTable;
  'app.trip': TripTable;
  'app.receipt': ReceiptTable;
  'app.receipt_line': ReceiptLineTable;
  'app.receipt_flag_dismissal': ReceiptFlagDismissalTable;
  'app.budget': BudgetTable;
  'app.budget_period': BudgetPeriodTable;
  'app.budget_line': BudgetLineTable;
  'app.budget_move': BudgetMoveTable;
  'app.goal': GoalTable;
  'app.expected_income': ExpectedIncomeTable;
  'app.recommendation': RecommendationTable;
  'app.category_activity_monthly': CategoryActivityMonthlyTable;
  'app.account_balance_daily': AccountBalanceDailyTable;
  'app.employer': EmployerTable;
  'app.payslip': PayslipTable;
  'app.payslip_line': PayslipLineTable;
  'app.employer_deposit': EmployerDepositTable;
  'app.payslip_deposit': PayslipDepositTable;
  'app.business_profile': BusinessProfileTable;
  'app.business_registration': BusinessRegistrationTable;
  'app.account_move': AccountMoveTable;
  'app.business_party': BusinessPartyTable;
  'app.invoice': InvoiceTable;
  'app.invoice_line': InvoiceLineTable;
  'app.invoice_payment': InvoicePaymentTable;
  'app.bill': BillTable;
  'app.mileage_trip': MileageTripTable;
  'app.property': PropertyTable;
  'app.unit': UnitTable;
  'app.tenant': TenantTable;
  'app.lease': LeaseTable;
  'app.lease_tenant': LeaseTenantTable;
  'app.lease_person': LeasePersonTable;
  'app.lease_cost': LeaseCostTable;
  'app.rental_contact': RentalContactTable;
  'app.rental_contact_property': RentalContactPropertyTable;
  'app.rent_charge': RentChargeTable;
  'app.rent_payment': RentPaymentTable;
  'app.security_deposit_event': SecurityDepositEventTable;
  'app.allocation_rule': AllocationRuleTable;
  'app.loan_schedule': LoanScheduleTable;
  'app.account_valuation': AccountValuationTable;
  'app.loan_payment': LoanPaymentTable;
  'app.depreciation_schedule': DepreciationScheduleTable;
  'app.rental_reminder': RentalReminderTable;
  'app.maintenance_log': MaintenanceLogTable;
  'app.property_budget': PropertyBudgetTable;
  'app.property_budget_line': PropertyBudgetLineTable;
  'app.saved_report': SavedReportTable;
  'app.document_scan': DocumentScanTable;
  'app.document_intake': DocumentIntakeTable;
  'app.match_memory': MatchMemoryTable;
  'app.tax_form': TaxFormTable;
  'app.tax_form_target': TaxFormTargetTable;
  'app.tax_form_waiver': TaxFormWaiverTable;
  'app.biller': BillerTable;
  'app.household_bill': HouseholdBillTable;
  'app.notification': NotificationTable;
  'app.notification_pref': NotificationPrefTable;
  'app.security_event': SecurityEventTable;
  'app.export_job': ExportJobTable;
  'app.backup_schedule': BackupScheduleTable;
  'app.storage_destination': StorageDestinationTable;
  'app.storage_mirror_item': StorageMirrorItemTable;
  'app.vault_connection_state': VaultConnectionStateTable;
  'app.vault_item': VaultItemTable;
  'app.bank_feed': BankFeedTable;
  'app.bank_feed_account': BankFeedAccountTable;
  'app.bank_feed_run': BankFeedRunTable;
  'app.restore_job': RestoreJobTable;
  'app.retention_item': RetentionItemTable;
  'app.subscription': SubscriptionTable;
  'app.plan': PlanTable;
  'app.plan_version': PlanVersionTable;
  'app.plan_price': PlanPriceTable;
  'app.plan_change_notice': PlanChangeNoticeTable;
  'app.sms_usage': SmsUsageTable;
  'app.feature_flag': FeatureFlagTable;
  'app.feature_flag_override': FeatureFlagOverrideTable;
  'app.system_notice': SystemNoticeTable;
  'app.system_setting': SystemSettingTable;
  'app.auth_throttle': AuthThrottleTable;
  'app.support_grant': SupportGrantTable;
  'app.support_request': SupportRequestTable;
  'app.admin_log': AdminLogTable;
  'app.reconciliation_run': ReconciliationRunTable;
  'ref.tax_line': TaxLineTable;
  'ref.mileage_rate': MileageRateTable;
}

// Phase 8: small business (migration 0018, ADR-0017). Amounts are positive minor units.

/** ADR-0033: an account moved to another entity's books, its history re-posted there. */
export interface AccountMoveTable {
  workspace_id: string;
  id: Generated<string>;
  ledger_account_id: string;
  from_entity_id: string;
  to_entity_id: string;
  transactions: number;
  entries: number;
  moved_by: string | null;
  moved_at: Generated<Date>;
}

export interface BusinessProfileTable {
  workspace_id: string;
  entity_id: string;
  legal_name: string | null;
  address: string | null;
  email: string | null;
  invoice_prefix: Generated<string>;
  next_invoice_number: Generated<number>;
  default_terms_days: Generated<number>;
  default_deposit_account_id: string | null;
  tax_rate_bps: number | null;
  tax_savings_account_id: string | null;
  receipt_threshold_minor: Int8Default;
  /** ADR-0032: a PNG or JPEG printed on invoices, and the website or email domain as a bare host name. */
  logo_file_id: string | null;
  domain: string | null;
  /** ADR-0037: legal and tax setup, and registrations (migration 0037). */
  s_corp_election_date: CalendarDateCol | null;
  ein: string | null;
  irs_name: string | null;
  naics_code: string | null;
  formation_state: string | null;
  sos_entity_number: string | null;
  formation_date: CalendarDateCol | null;
  ftb_entity_id: string | null;
  ca_employer_account: string | null;
  cdtfa_permit: string | null;
  registered_agent_name: string | null;
  registered_agent_address: string | null;
  dba_name: string | null;
  dba_county: string | null;
  dba_expires_on: CalendarDateCol | null;
  city_license_number: string | null;
  city_license_expires_on: CalendarDateCol | null;
  filing_line1: string | null;
  filing_line2: string | null;
  filing_city: string | null;
  filing_state: string | null;
  filing_zip: string | null;
  /**
   * BIZ-26 (migration 0089): the tax account numbers sealed (FieldCrypto, label `business_profile.<column>`), with their
   * last four for the masked display. The plain `ein`, `ftb_entity_id`, `ca_employer_account` and `cdtfa_permit` above
   * are no longer written; the `business.seal_tax_ids` job seals and clears what's left in them.
   */
  ein_enc: Buffer | null;
  ein_last4: string | null;
  ftb_entity_id_enc: Buffer | null;
  ftb_entity_id_last4: string | null;
  ca_employer_account_enc: Buffer | null;
  ca_employer_account_last4: string | null;
  cdtfa_permit_enc: Buffer | null;
  cdtfa_permit_last4: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** ADR-0037: a registration beyond the named ones (a county permit, a professional licence). */
export interface BusinessRegistrationTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  label: string;
  number: string | null;
  issuer: string | null;
  expires_on: CalendarDateCol | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BusinessPartyTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  kind: 'customer' | 'vendor';
  name: string;
  payee_key: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  terms_days: number | null;
  notes: string | null;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InvoiceTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  party_id: string;
  number: string;
  status: Generated<'draft' | 'sent' | 'void'>;
  issue_date: string;
  due_date: string;
  currency: string;
  subtotal_minor: Int8Default;
  tax_minor: Int8Default;
  total_minor: Int8Default;
  notes: string | null;
  pdf_file_id: string | null;
  sent_at: Date | null;
  sent_to: string | null;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InvoiceLineTable {
  workspace_id: string;
  id: Generated<string>;
  invoice_id: string;
  line_no: number;
  description: string;
  quantity_milli: Int8;
  unit_price_minor: Int8;
  tax_rate_bps: Generated<number>;
  amount_minor: Int8;
  tax_minor: Int8;
  income_account_id: string;
}

export interface InvoicePaymentTable {
  workspace_id: string;
  id: Generated<string>;
  invoice_id: string;
  entity_id: string;
  transaction_id: string;
  amount_minor: Int8;
  source: 'auto' | 'manual';
  deposit_spec: unknown;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface BillTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  party_id: string;
  reference: string | null;
  status: Generated<'open' | 'paid' | 'void'>;
  bill_date: string;
  due_date: string;
  currency: string;
  amount_minor: Int8;
  expense_account_id: string;
  notes: string | null;
  attachment_ids: Generated<string[]>;
  transaction_id: string | null;
  payment_source: 'auto' | 'manual' | null;
  payment_spec: unknown;
  /** How it was paid (migration 0099, ADR-0060). */
  payment_method: BillPaymentMethod | null;
  payment_reference: string | null;
  payment_note: string | null;
  payment_file_ids: Generated<string[]>;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MileageTripTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  trip_date: string;
  origin: string | null;
  destination: string | null;
  purpose: string;
  vehicle: string | null;
  miles_tenths: number;
  tenths_of_cent: number;
  deduction_minor: Int8;
  driver: Generated<'owner' | 'person'>;
  driver_person_id: string | null;
  driver_name: string | null;
  reimbursement_id: string | null;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TaxLineTable {
  country: string;
  code: string;
  form: string;
  line: string;
  label: string;
  sort_order: number;
  deductible_bps: Generated<number>;
  version: Int8Default;
  updated_at: Generated<Date>;
  /** Set by a staff console save (OPS-05): the reference loader leaves the row alone (migration 0078). */
  staff_edited_at: Date | null;
}

export interface MileageRateTable {
  country: string;
  effective_from: string;
  tenths_of_cent: number;
  source: string;
  version: Int8Default;
  updated_at: Generated<Date>;
  /** Set by a staff console save (OPS-05): the reference loader leaves the row alone (migration 0078). */
  staff_edited_at: Date | null;
}

// Phase 9: rental properties (migration 0019, ADR-0018). Amounts are non-negative minor units.

export interface PropertyTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  name: string;
  address: string | null;
  type: Generated<'sfh' | 'multi_family' | 'condo' | 'str' | 'commercial'>;
  purchase_date: string | null;
  purchase_price_minor: Int8 | null;
  land_value_minor: Int8 | null;
  cash_invested_minor: Int8 | null;
  ownership_bps: Generated<number>;
  current_value_minor: Int8 | null;
  sqft: number | null;
  improvements_account_id: string | null;
  archived_at: Date | null;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface UnitTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string;
  label: string;
  beds: number | null;
  baths_tenths: number | null;
  sqft: number | null;
  market_rent_minor: Int8 | null;
  under_repair: Generated<boolean>;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TenantTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  payee_keys: Generated<string[]>;
  notes: string | null;
  /** RNT-17 (migration 0038): sealed under the workspace key as `tenant.birth_date`. */
  birth_date_enc: Buffer | null;
  phone_alt: string | null;
  mailing_address: string | null;
  emergency_name: string | null;
  emergency_relationship: string | null;
  emergency_phone: string | null;
  employer: string | null;
  monthly_income_minor: Int8 | null;
  vehicle: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LeaseTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string;
  unit_id: string;
  start_date: string;
  end_date: string | null;
  ended_on: string | null;
  rent_minor: Int8;
  due_day: Generated<number>;
  late_grace_days: Generated<number>;
  late_fee_flat_minor: Int8Default;
  late_fee_bps: Generated<number>;
  late_fee_cap_minor: Int8 | null;
  deposit_minor: Int8Default;
  deposit_account_id: string | null;
  attachment_ids: Generated<string[]>;
  notes: string | null;
  /** RNT-19: the broker or agent, a contact with role `broker`. */
  broker_contact_id: string | null;
  version: Int8Default;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LeaseTenantTable {
  workspace_id: string;
  lease_id: string;
  tenant_id: string;
}

/** RNT-18: a co-signer or occupant. The tenants who sign and pay stay in `lease_tenant`. */
export interface LeasePersonTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  lease_id: string;
  role: 'cosigner' | 'occupant';
  tenant_id: string | null;
  name: string | null;
  relationship: string | null;
  email: string | null;
  phone: string | null;
  mailing_address: string | null;
  /** Sealed as `lease_person.birth_date`. */
  birth_date_enc: Buffer | null;
  notes: string | null;
  sort_order: Generated<number>;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** RNT-19: a broker's fee or legal fees, posted as an expense the lease owns. */
export interface LeaseCostTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  lease_id: string;
  kind: 'broker_fee' | 'legal_fee';
  contact_id: string | null;
  amount_minor: Int8;
  transaction_id: string;
  previous_spec: unknown;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export type RentalContactRoleCol =
  | 'property_manager'
  | 'handyman'
  | 'insurance'
  | 'home_warranty'
  | 'hoa'
  | 'landscaping'
  | 'broker'
  | 'attorney'
  | 'water'
  | 'electricity'
  | 'gas'
  | 'garbage'
  | 'internet'
  | 'other';

/** RNT-21: a contact of a rental portfolio. */
export interface RentalContactTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  role: RentalContactRoleCol;
  company_name: string;
  contact_person: string | null;
  website: string | null;
  email: string | null;
  phone: string | null;
  account_number: string | null;
  notes: string | null;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RentalContactPropertyTable {
  workspace_id: string;
  contact_id: string;
  property_id: string;
  entity_id: string;
}

export interface RentChargeTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  lease_id: string;
  kind: Generated<'rent' | 'late_fee'>;
  period_start: string;
  due_date: string;
  amount_minor: Int8;
  waived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RentPaymentTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  lease_id: string;
  transaction_id: string;
  amount_minor: Int8;
  source: 'auto' | 'manual';
  deposit_spec: unknown;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface SecurityDepositEventTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  lease_id: string;
  kind: 'received' | 'returned' | 'forfeited';
  event_date: string;
  amount_minor: Int8;
  transaction_id: string;
  deposit_spec: unknown;
  source: Generated<'auto' | 'manual'>;
  notes: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface AllocationRuleTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  name: string;
  basis: 'percent' | 'units' | 'sqft';
  targets: unknown;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AccountValuationTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  account_id: string;
  value_date: string;
  value_minor: Int8;
  change_minor: Int8;
  entry_id: string | null;
  note: string | null;
  created_at: Generated<Date>;
}

export interface LoanScheduleTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string | null;
  loan_account_id: string;
  name: string;
  principal_minor: Int8;
  /** Kept for older code (0096): the rate rounded half up to whole basis points. Read `rate_ppm`. */
  rate_bps: number;
  /** 0096: the yearly rate in parts per million (1 = 0.0001%; 5.625% = 56250). Null only if written before 0096's backfill. */
  rate_ppm: ColumnType<number | null, number | null | undefined, number | null>;
  term_months: number;
  first_payment_date: string;
  escrow_taxes_minor: Int8Default;
  escrow_insurance_minor: Int8Default;
  start_date: string | null;
  paying_account_id: string | null;
  payment_minor: Int8 | null;
  payments_before: ColumnType<number, number | undefined, number>;
  auto_record: ColumnType<boolean, boolean | undefined, boolean>;
  /** 0095: how interest is charged (ADR-0024 §13). */
  interest_method: ColumnType<'monthly' | 'daily', 'monthly' | 'daily' | undefined, 'monthly' | 'daily'>;
  /** 0095: a payment more than this many days after its due date is late (ADR-0024 §14). */
  grace_days: ColumnType<number, number | undefined, number>;
  /** 0095: the late fee, fixed and as a percent of the scheduled payment; the greater of the two when both are set. */
  late_fee_minor: Int8 | null;
  late_fee_bps: number | null;
  archived_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LoanPaymentTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  loan_id: string;
  number: number;
  transaction_id: string;
  source: 'auto' | 'manual';
  deposit_spec: unknown;
  interest_minor: Int8 | null;
  principal_minor: Int8 | null;
  escrow_minor: Int8 | null;
  /** 0095: the late fee paid with this payment. */
  late_fee_minor: Int8 | null;
  created_at: Generated<Date>;
}

export interface DepreciationScheduleTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string;
  name: string;
  basis_minor: Int8;
  in_service_date: string;
  method: Generated<'SL_27_5' | 'SL_39'>;
  transaction_id: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface RentalReminderTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string | null;
  kind: 'insurance' | 'property_tax' | 'inspection' | 'other';
  title: string;
  due_date: string;
  lead_days: Generated<number>;
  done_at: Date | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MaintenanceLogTable {
  workspace_id: string;
  id: Generated<string>;
  entity_id: string;
  property_id: string;
  unit_id: string | null;
  issue: string;
  vendor: string | null;
  cost_minor: Int8 | null;
  status: Generated<'open' | 'scheduled' | 'done'>;
  reported_on: string;
  completed_on: string | null;
  attachment_ids: Generated<string[]>;
  transaction_ids: Generated<string[]>;
  notes: string | null;
  /** RNT-21: the vendor as a contact; `vendor` stays for free text. */
  contact_id: string | null;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PropertyBudgetTable {
  workspace_id: string;
  property_id: string;
  entity_id: string;
  capex_reserve_per_unit_minor: Int8Default;
  version: Int8Default;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PropertyBudgetLineTable {
  workspace_id: string;
  property_id: string;
  entity_id: string;
  category_id: string;
  amount_minor: Int8;
}

export type LedgerAccountRow = Selectable<LedgerAccountTable>;
export type AccountHolderRow = Selectable<AccountHolderTable>;
export type NewLedgerAccount = Insertable<LedgerAccountTable>;
export type EntityRow = Selectable<EntityTable>;
export type TransactionRow = Selectable<TransactionTable>;
export type TransactionUpdate = Updateable<TransactionTable>;
export type PostingRow = Selectable<PostingTable>;
export type ReceiptRow = Selectable<ReceiptTable>;
export type DocumentScanRow = Selectable<DocumentScanTable>;
export type DocumentIntakeRow = Selectable<DocumentIntakeTable>;
export type MatchMemoryRow = Selectable<MatchMemoryTable>;
export type TaxFormRow = Selectable<TaxFormTable>;
export type TaxFormTargetRow = Selectable<TaxFormTargetTable>;
export type TaxFormWaiverRow = Selectable<TaxFormWaiverTable>;
export type BillerRow = Selectable<BillerTable>;
export type HouseholdBillRow = Selectable<HouseholdBillTable>;
export type ReceiptLineRow = Selectable<ReceiptLineTable>;
export type TripRow = Selectable<TripTable>;
export type BudgetRow = Selectable<BudgetTable>;
export type BusinessProfileRow = Selectable<BusinessProfileTable>;
export type BusinessRegistrationRow = Selectable<BusinessRegistrationTable>;
export type BusinessPartyRow = Selectable<BusinessPartyTable>;
export type InvoiceRow = Selectable<InvoiceTable>;
export type InvoiceLineRow = Selectable<InvoiceLineTable>;
export type BillRow = Selectable<BillTable>;
export type MileageTripRow = Selectable<MileageTripTable>;
export type PropertyRow = Selectable<PropertyTable>;
export type UnitRow = Selectable<UnitTable>;
export type TenantRow = Selectable<TenantTable>;
export type LeaseRow = Selectable<LeaseTable>;
export type LeasePersonRow = Selectable<LeasePersonTable>;
export type LeaseCostRow = Selectable<LeaseCostTable>;
export type RentalContactRow = Selectable<RentalContactTable>;
export type RentChargeRow = Selectable<RentChargeTable>;
export type LoanRow = Selectable<LoanScheduleTable>;
export type DepreciationRow = Selectable<DepreciationScheduleTable>;
export type MaintenanceRow = Selectable<MaintenanceLogTable>;
export type ReminderRow = Selectable<RentalReminderTable>;
export type BudgetPeriodRow = Selectable<BudgetPeriodTable>;
export type BudgetLineRow = Selectable<BudgetLineTable>;
export type GoalRow = Selectable<GoalTable>;
export type ExpectedIncomeRow = Selectable<ExpectedIncomeTable>;
export type RecommendationRow = Selectable<RecommendationTable>;
export type EmployerRow = Selectable<EmployerTable>;
export type PayslipRow = Selectable<PayslipTable>;
export type PayslipLineRow = Selectable<PayslipLineTable>;
