import S3Source, { isMediaStorageConfigured } from "@/apollo/sources/s3Source"
import * as schema from "@db/schema"
import { and, asc, eq, inArray, is, isNotNull, isNull } from "drizzle-orm"
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core"

import type { Queryable } from "./db"

// An upload no record uses any more is deleted in two steps, the same for every caller:
// 1. markUploadDeleted sets its deleted_at, with the change that leaves it unused, ideally in the same transaction. From then
//    on the media route no longer serves it (getUploadKey) and exports leave it out.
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

// Deletes the upload's file, then its row. Never throws: a failure keeps the row, still marked, for the next cleanup, and is
// returned for the caller to log. Without storage configured in this process (which deleteFile logs) nothing is deleted
async function purgeUpload(db: Queryable, key: string, storage: UploadStorage): Promise<{ deleted: true } | { deleted: false; error?: string }> {
  try {
    if (!(await storage.deleteFile(key))) return { deleted: false }
  } catch (error) {
    return { deleted: false, error: `media storage refused to delete the file: ${(error as Error).message}` }
  }

  try {
    await db.delete(uploads).where(eq(uploads.key, key))
    return { deleted: true }
  } catch (error) {
    return { deleted: false, error: `the file was deleted, but not the record: ${(error as Error).message}` }
  }
}

// For callers with media storage, the GraphQL API: marks the upload deleted and deletes its file and row right away. Call it
// only once the change that left it unused is committed: the record that used it is deleted or points at another upload.
// Never throws: by then that change is saved, so a failure is logged rather than reported as the change failing, and the
// upload stays marked for the cleanup
export async function deleteUploadedFile(db: Queryable, key: string, storage: UploadStorage = new S3Source()) {
  try {
    await markUploadDeleted(db, key)
  } catch (error) {
    console.error(`Couldn't mark upload ${key} as deleted`, (error as Error).message)
  }
  const outcome = await purgeUpload(db, key, storage)
  if (!outcome.deleted && outcome.error) console.error(`Couldn't delete upload ${key}, so the cleanup tries again: ${outcome.error}`)
}

// The columns of the schema that reference an upload, such as references.photo_key
function uploadKeyColumns() {
  const columns: { table: PgTable; column: PgColumn }[] = []
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue
    for (const foreignKey of getTableConfig(table).foreignKeys) {
      const reference = foreignKey.reference()
      if (reference.foreignTable !== uploads) continue
      for (const column of reference.columns) columns.push({ table, column })
    }
  }
  return columns
}

// Uploads per batch, and most uploads one run looks at; a run that stops early continues on the next
const PURGE_BATCH_SIZE = 50
const MAX_UPLOADS_PER_RUN = 5000
// No batch starts with less time left than this, so the run ends within its budget
const PURGE_TIME_RESERVE_MS = 60 * 1000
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
  // False when storage isn't configured, or the run left uploads for the next one: for its time budget, failures in a row or
  // more uploads than one run looks at
  complete: boolean
}

// The deleted uploads cleanup: deletes the files of the uploads marked deleted, then their rows, oldest first, in batches,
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

  const columns = uploadKeyColumns()
  let processed = 0
  let consecutiveFailures = 0
  let firstError: string | undefined
  while (processed < keys.length) {
    if (remainingTimeMs() < PURGE_TIME_RESERVE_MS) {
      console.warn(`Deleted uploads cleanup: stopping for its time budget, ${keys.length - processed} upload(s) are left for the next run`)
      break
    }
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      console.warn(
        `Deleted uploads cleanup: stopping after ${consecutiveFailures} failures in a row, ${keys.length - processed} upload(s) are left for the next run`
      )
      break
    }

    const batch = keys.slice(processed, processed + PURGE_BATCH_SIZE)
    processed += batch.length

    const inUse = new Set<string>()
    for (const { table, column } of columns) {
      const rows = await db.select({ key: column }).from(table).where(inArray(column, batch))
      for (const { key } of rows) if (typeof key === "string") inUse.add(key)
    }
    if (inUse.size > 0) {
      await db
        .update(uploads)
        .set({ deleted_at: null })
        .where(inArray(uploads.key, [...inUse]))
      result.inUse += inUse.size
    }

    for (const key of batch) {
      if (inUse.has(key)) continue
      const outcome = await purgeUpload(db, key, storage)
      if (outcome.deleted) {
        result.deleted++
        consecutiveFailures = 0
      } else {
        result.failed++
        consecutiveFailures++
        firstError ??= outcome.error
      }
    }
  }

  result.complete = processed === keys.length && keys.length < MAX_UPLOADS_PER_RUN
  console.log(
    `Deleted uploads cleanup: deleted ${result.deleted}, failed ${result.failed} (kept for the next run), unmarked ${result.inUse} in use again`
  )
  if (firstError) console.warn(`Deleted uploads cleanup: the first failure: ${firstError}`)
  return result
}
