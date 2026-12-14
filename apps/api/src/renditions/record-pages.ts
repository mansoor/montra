/**
 * A receipt's or bill's pages fixed after capture (ADR-0059 §4, VLT-15): moved up or down, or removed.
 *
 * The record keeps only pages it holds already, each once, and at least one (deleting the record is how the last page
 * goes). A page removed goes to the Trash (`deleted_at`), and the retention run deletes it for good 30 days later,
 * as any file in the Trash. Nothing is read again: the totals stay as they were read.
 *
 * The vault is told in the same transaction (`app.vault_pages_changed`): pages still waiting are looked at again, and
 * pages the vault has had make the record's PDF again, sent as a new document. A record the vault never had is not
 * sent because its pages moved.
 */
import { sql } from 'kysely';
import type { Trx } from '@montra/db';
import { unprocessable } from '../common/errors.js';

type Ctx = { workspaceId: string; userId: string };

/**
 * Checks `next` against the record's pages `current` and, when they differ, moves the pages left out to the Trash and
 * tells the vault. The caller writes `next` on the record in the same transaction. Answers whether anything changed.
 */
export async function changePages(
  trx: Trx,
  ctx: Ctx,
  current: readonly string[],
  next: readonly string[],
): Promise<{ changed: boolean; removed: string[] }> {
  const held = new Set(current);
  if (!next.length) throw unprocessable('pages.last', 'A record keeps at least one page; delete it instead');
  if (new Set(next).size !== next.length) throw unprocessable('pages.repeated', 'A page can be listed once');
  if (next.some((id) => !held.has(id)))
    throw unprocessable('pages.unknown', 'Only the pages this record holds can be moved or removed');
  const changed = next.length !== current.length || next.some((id, i) => id !== current[i]);
  if (!changed) return { changed: false, removed: [] };
  const keep = new Set(next);
  const removed = current.filter((id) => !keep.has(id));
  if (removed.length) {
    await trx
      .updateTable('app.file')
      .set({ deleted_at: new Date() })
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', 'in', removed)
      .where('deleted_at', 'is', null)
      .execute();
  }
  await sql`select app.vault_pages_changed(${[...next]}::uuid[])`.execute(trx);
  return { changed: true, removed };
}

/**
 * A payment's receipt files (ADR-0060 §4), changed: `next` are the files it keeps, in order, which may include new
 * uploads and may be none. A new file must be this workspace's, a bill file (kind `invoice`), not in the Trash and not
 * another bill's. A file left out goes to the Trash, and the vault is told, as for pages (a receipt already sent
 * makes the payment's PDF again). The caller writes `next` in the same transaction.
 */
export async function changePaymentFiles(
  trx: Trx,
  ctx: Ctx,
  current: readonly string[],
  next: readonly string[],
): Promise<{ changed: boolean; removed: string[] }> {
  if (new Set(next).size !== next.length) throw unprocessable('files.repeated', 'A file can be listed once');
  const held = new Set(current);
  const added = next.filter((id) => !held.has(id));
  if (added.length) {
    const ok = await trx
      .selectFrom('app.file')
      .select('id')
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', 'in', added)
      .where('kind', '=', 'invoice')
      .where('deleted_at', 'is', null)
      .execute();
    if (ok.length !== added.length)
      throw unprocessable('files.unknown', 'Upload the receipt again, then save');
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from (
        select 1 from app.household_bill h
         where h.workspace_id = ${ctx.workspaceId} and (h.attachment_ids && ${added}::uuid[] or h.payment_file_ids && ${added}::uuid[])
        union all
        select 1 from app.bill b
         where b.workspace_id = ${ctx.workspaceId} and (b.attachment_ids && ${added}::uuid[] or b.payment_file_ids && ${added}::uuid[])
      ) x`.execute(trx);
    if ((rows[0]?.n ?? 0) > 0) throw unprocessable('files.held', 'That file is already on a bill');
  }
  const keep = new Set(next);
  const removed = current.filter((id) => !keep.has(id));
  const kept = next.filter((id) => held.has(id));
  const moved = kept.some((id, i) => id !== current.filter((c) => keep.has(c))[i]);
  const changed = removed.length > 0 || added.length > 0 || moved;
  if (removed.length) {
    await trx
      .updateTable('app.file')
      .set({ deleted_at: new Date() })
      .where('workspace_id', '=', ctx.workspaceId)
      .where('id', 'in', removed)
      .where('deleted_at', 'is', null)
      .execute();
  }
  if (changed && next.length) {
    await sql`select app.vault_pages_changed(${[...next]}::uuid[])`.execute(trx);
  }
  return { changed, removed };
}
