import S3Source, { isMediaStorageConfigured } from "@/apollo/sources/s3Source"
import * as schema from "@db/schema"
import { and, asc, eq, is, isNotNull, isNull } from "drizzle-orm"
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core"

import type { Queryable } from "./db"

// An upload no record uses any more is deleted in two steps, the same for every caller:
// 1. markUploadDeleted sets its deleted_at, with the change that leaves it unused, ideally in the same transaction. From then
//    on the media route no longer serves it (getUploadKey), though copies it already served stay cached for up to a day
//    (frontend/src/app/media/[key]/route.ts), and exports leave it out.
// 2. Its file is deleted from media storage, then its row. The GraphQL API, which has the storage, does it right away
//    (deleteUploadedFile). The MCP server has no storage access, so it only marks, and purgeDeletedUploads, the scheduled
//    cleanup (the api service weekly in a container installation, a scheduled Lambda on AWS: backend/MAINTENANCE.md), deletes
//    them later. An upload whose file couldn't be deleted stays marked, so the next cleanup tries again.

const { uploads } = schema

// What deleting an upload's file needs of media storage: S3Source, or the instance a GraphQL request carries
export type UploadStorage = Pick<S3Source, "deleteFile">

// Marks the upload as no longer used, keeping the time it was first marked. Throws on failure, so inside a transaction the
// change that left it unused fails with it
export async function markUploadDeleted(db: Queryable, key: string) {
  await db
    .update(uploads)
    .set({ deleted_at: new Date() })
    .where(and(eq(uploads.key, key), isNull(uploads.deleted_at)))
}

// What purging one upload did: its file and row deleted; nothing, as it is no longer marked (unmarked or purged meanwhile);
// unmarked, as a record uses it again; or failed, keeping it marked for the next cleanup
type PurgeOutcome = { outcome: "deleted" | "skipped" | "in_use" } | { outcome: "failed"; error?: string }

// Whether a record references the upload
export async function isInUse(db: Queryable, key: string) {
  for (const { table, column } of uploadKeyColumns()) {
    if ((await db.select({ key: column }).from(table).where(eq(column, key)).limit(1)).length) return true
  }
  return false
}

// Deletes a marked upload's file, then its row, holding the row's lock throughout: a record linking the upload meanwhile waits
// for it (its foreign key locks the row too) and then fails, rather than point at a deleted file. One a record uses is
// unmarked instead. Never throws: a failure keeps the row, still marked, for the next cleanup, and is returned for the caller
// to log. Without storage configured in this process (which deleteFile logs) nothing is deleted
async function purgeUpload(db: Queryable, key: string, storage: UploadStorage): Promise<PurgeOutcome> {
  let fileDeleted = false
  try {
    return await db.transaction(async (tx): Promise<PurgeOutcome> => {
      const [marked] = await tx
        .select({ key: uploads.key })
        .from(uploads)
        .where(and(eq(uploads.key, key), isNotNull(uploads.deleted_at)))
        .for("update")
      if (!marked) return { outcome: "skipped" }

      if (await isInUse(tx, key)) {
        await tx.update(uploads).set({ deleted_at: null }).where(eq(uploads.key, key))
        return { outcome: "in_use" }
      }

      try {
        if (!(await storage.deleteFile(key))) return { outcome: "failed" }
      } catch (error) {
        return { outcome: "failed", error: `media storage refused to delete the file: ${(error as Error).message}` }
      }
      fileDeleted = true
      await tx.delete(uploads).where(eq(uploads.key, key))
      return { outcome: "deleted" }
    })
  } catch (error) {
    const message = (error as Error).message
    return { outcome: "failed", error: fileDeleted ? `the file was deleted, but not the record: ${message}` : message }
  }
}

// For callers with media storage, the GraphQL API: marks the upload deleted and deletes its file and row right away. Call it
// only once the change that left it unused is committed: the record that used it is deleted or points at another upload.
// Never throws: by then that change is saved, so a failure is logged rather than reported as the change failing, and the
// upload stays marked for the cleanup. An upload a record still uses is unmarked and kept
export async function deleteUploadedFile(db: Queryable, key: string, storage: UploadStorage = new S3Source()) {
  try {
    await markUploadDeleted(db, key)
  } catch (error) {
    console.error(`Couldn't mark upload ${key} as deleted`, (error as Error).message)
  }
  const result = await purgeUpload(db, key, storage)
  if (result.outcome === "failed" && result.error) console.error(`Couldn't delete upload ${key}, so the cleanup tries again: ${result.error}`)
  if (result.outcome === "in_use") console.warn(`Upload ${key} is still used by a record, so it was kept`)
}

// The columns of the schema that reference an upload, such as references.photo_key, found once
let keyColumns: { table: PgTable; column: PgColumn }[] | undefined
function uploadKeyColumns() {
  if (keyColumns) return keyColumns
  const columns: { table: PgTable; column: PgColumn }[] = []
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue
    for (const foreignKey of getTableConfig(table).foreignKeys) {
      const reference = foreignKey.reference()
      if (reference.foreignTable !== uploads) continue
      for (const column of reference.columns) columns.push({ table, column })
    }
  }
  keyColumns = columns
  return columns
}

// Most uploads one run looks at; a run that stops early continues on the next
const MAX_UPLOADS_PER_RUN = 5000
// No upload is started with less time left than this, so the run ends within its budget. A quarter of the budget for a short
// one, so a run with a minute or less still deletes
const PURGE_TIME_RESERVE_MS = 30 * 1000
// Failures in a row after which the run stops, as the storage is most likely down
const MAX_CONSECUTIVE_FAILURES = 10

export interface PurgeDeletedUploadsResult {
  // Uploads marked deleted when the run started (at most MAX_UPLOADS_PER_RUN)
  marked: number
  // Files and records deleted
  deleted: number
  // Kept marked for the next run: the storage refused the delete
  failed: number
  // Marked uploads a record uses again, unmarked rather than deleted
  inUse: number
  // False when storage isn't configured, or the run left uploads for the next one: failed ones, or those it didn't reach for
  // its time budget, failures in a row or more uploads than one run looks at
  complete: boolean
}

// The deleted uploads cleanup: deletes the files of the uploads marked deleted, then their rows, oldest first, one at a time
// while the time budget allows. An upload a record uses again is unmarked instead, so its file is never deleted from under
// it. Never throws for one upload: it stays marked for the next run. Logs only counts
export async function purgeDeletedUploads(
  db: Queryable,
  { remainingTimeMs, storage = new S3Source() }: { remainingTimeMs: () => number; storage?: UploadStorage }
): Promise<PurgeDeletedUploadsResult> {
  const result: PurgeDeletedUploadsResult = { marked: 0, deleted: 0, failed: 0, inUse: 0, complete: false }
  if (!isMediaStorageConfigured()) {
    console.warn("Deleted uploads cleanup: media storage isn't configured, so nothing is deleted")
    return result
  }
  const reserve = Math.min(PURGE_TIME_RESERVE_MS, remainingTimeMs() / 4)

  const keys = (
    await db
      .select({ key: uploads.key })
      .from(uploads)
      .where(isNotNull(uploads.deleted_at))
      .orderBy(asc(uploads.deleted_at))
      .limit(MAX_UPLOADS_PER_RUN)
  ).map(({ key }) => key)
  result.marked = keys.length
  console.log(`Deleted uploads cleanup: ${keys.length} upload(s) to delete`)

  let processed = 0
  let consecutiveFailures = 0
  let firstError: string | undefined
  for (const key of keys) {
    if (remainingTimeMs() < reserve) {
      console.warn(`Deleted uploads cleanup: stopping for its time budget, ${keys.length - processed} upload(s) are left for the next run`)
      break
    }
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      console.warn(
        `Deleted uploads cleanup: stopping after ${consecutiveFailures} failures in a row, ${keys.length - processed} upload(s) are left for the next run`
      )
      break
    }

    processed++
    const purged = await purgeUpload(db, key, storage)
    if (purged.outcome === "failed") {
      result.failed++
      consecutiveFailures++
      firstError ??= purged.error
      continue
    }
    consecutiveFailures = 0
    if (purged.outcome === "deleted") result.deleted++
    if (purged.outcome === "in_use") result.inUse++
  }

  result.complete = processed === keys.length && keys.length < MAX_UPLOADS_PER_RUN && result.failed === 0
  console.log(
    `Deleted uploads cleanup: deleted ${result.deleted}, failed ${result.failed} (kept for the next run), unmarked ${result.inUse} in use again`
  )
  if (firstError) console.warn(`Deleted uploads cleanup: the first failure: ${firstError}`)
  return result
}
