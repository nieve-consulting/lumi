import { isMediaStorageConfigured } from "@/apollo/sources/s3Source"
import type { Context } from "@/apollo/types"
import { Resolvers } from "@/generated/graphql"

import { createImageUpload } from "./createImageUpload"

export const uploadsResolvers: Resolvers<Context> = {
  Query: {
    getDownloadUrl: async (_, { key }, context) => {
      const upload = await context.dataSources.db.getUploadKey(key)

      if (upload) {
        return {
          signedUrl: await context.dataSources.s3.getSignedDownloadUrl(key),
          contentType: upload.content_type,
        }
      } else {
        return null
      }
    },
    mediaStorageConfigured: () => isMediaStorageConfigured(),
  },
  Mutation: {
    createUpload: async (_, { contentType }, context) => createImageUpload(context, contentType),
  },
}
