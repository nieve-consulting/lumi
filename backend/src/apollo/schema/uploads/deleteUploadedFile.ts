import type { Context } from "@/apollo/types"
import { deleteUploadedFile as deleteUnusedUpload } from "@/services/uploads"

// Deletes an uploaded file no record uses any more, with the request's media storage and database: marks the upload deleted,
// then deletes its file and record right away, leaving it marked for the scheduled cleanup when that fails
// (src/services/uploads.ts, which says when to call it). Never throws
export async function deleteUploadedFile(context: Context, key: string) {
  await deleteUnusedUpload(context.drizzle, key, context.dataSources.s3)
}
