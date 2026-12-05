import type { Context } from "@/apollo/types"
import { isUploadImageType } from "@lumi/shared-contracts/media"
import { GraphQLError } from "graphql"

// Records an image upload and returns its key with a signed URL to upload the file to. Only the types the web app's media
// route serves (see UPLOAD_IMAGE_TYPES), and nothing is recorded for an upload that has nowhere to go
export async function createImageUpload(context: Context, contentType: string) {
  if (!isUploadImageType(contentType)) {
    throw new GraphQLError("Only JPEG, PNG, WebP, GIF or AVIF images can be uploaded", { extensions: { code: "BAD_USER_INPUT" } })
  }
  context.dataSources.s3.assertConfigured()
  const key = await context.dataSources.db.createUpload(contentType)
  const url = await context.dataSources.s3.getSignedUploadUrl(key, contentType)
  return { key, signedUrl: url }
}
