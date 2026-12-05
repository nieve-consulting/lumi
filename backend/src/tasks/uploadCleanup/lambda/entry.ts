import { purgeDeletedUploads } from "@/services/uploads"
import { createDb } from "@/utils/db-setup"
import { Handler } from "aws-lambda"

// Weekly: deletes from media storage the files of the uploads marked deleted, such as the photo of a reference deleted through
// MCP, then their records (src/services/uploads.ts, backend/MAINTENANCE.md). Any event runs it: it only ever deletes uploads
// no record uses
export const handler: Handler = (_event, context) => cleanUpDeletedUploads(() => context.getRemainingTimeInMillis())

// The Lambda's run, and in the container installation the api service's weekly run (src/container/api.ts), with
// remainingTimeMs the time the run has left
export async function cleanUpDeletedUploads(remainingTimeMs: () => number) {
  // Queries run one at a time
  const db = await createDb("lumi-upload-cleanup", { max: 1, connectionTimeoutMillis: 10_000, statement_timeout: 60_000, query_timeout: 90_000 })
  try {
    return await purgeDeletedUploads(db, { remainingTimeMs })
  } finally {
    await db.$client.end()
  }
}
