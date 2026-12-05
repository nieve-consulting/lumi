import { isMediaStorageConfigured } from "@/apollo/sources/s3Source"
import type { Context } from "@/apollo/types"
import { ReferenceApprovalStatus, Resolvers } from "@/generated/graphql"
import { ServiceError } from "@/services/errors"
import { mediaUrl } from "@/services/media"
import { isoOrNull } from "@/services/records"
import {
  assertEditableShareLink,
  createReferenceShareLink,
  getSharedReference,
  linkSharedReferencePhoto,
  loadReferenceApprovals,
  removeSharedReferencePhoto,
  revokeReferenceShareLink,
  saveSharedReference,
  ShareLinkError,
  type ReferenceApproval,
  type SharedReference,
  type SharedReferenceInput,
} from "@/services/referenceShareLinks"
import { currentContent, type LocalizedContent, type RecordTranslation } from "@/services/translations"
import type { references } from "@db/schema"
import type { Language } from "@lumi/shared-contracts/language"
import { MAX_SHARED_PHOTO_BYTES } from "@lumi/shared-contracts/media"
import { GraphQLError } from "graphql"

import { translationsForGraphQL } from "../translations"
import { createImageUpload } from "../uploads/createImageUpload"
import { deleteUploadedFile } from "../uploads/deleteUploadedFile"
import { asGraphQLError, checkAdmin, parseLanguage, parseOptionalLanguage } from "../validation"

type LocalizedReference = typeof references.$inferSelect &
  LocalizedContent<"reference"> & { language: Language; fallback_fields: string[]; translations: RecordTranslation<"reference">[] }

// An id that is not a UUID names no reference, and the database refuses to compare one
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notFound = () => new GraphQLError("Reference not found")

// A reference read in a language, whose projects are read in the requested one. The photo's display URL is sized like a team
// member's profile photo
function toReference(reference: LocalizedReference, requested_language: Language) {
  return {
    ...reference,
    created_at: reference.created_at.toISOString(),
    updated_at: reference.updated_at.toISOString(),
    photo_url: mediaUrl(reference.photo_key, { w: 200, h: 200 }),
    translations: translationsForGraphQL(reference.translations),
    requested_language,
  }
}

async function getReferences(
  context: Context,
  language: Language,
  missingLanguage: Language | undefined,
  includeUnpublished: boolean,
  featured: boolean | undefined
) {
  const rows = await context.dataSources.db.getReferences(missingLanguage, includeUnpublished, featured)
  return (await context.dataSources.db.localize("reference", rows, currentContent(language))).map((reference) => toReference(reference, language))
}

// The reference, or undefined for a missing id or one that isn't a UUID
async function findReference(id: string, context: Context) {
  if (!UUID.test(id)) return undefined
  return context.dataSources.db.getReferenceById(id)
}

// An unpublished reference is not found unless includeUnpublished, like a missing id
async function getReference(id: string, context: Context, language: Language, includeUnpublished: boolean) {
  const reference = await findReference(id, context)
  if (!reference || (!includeUnpublished && !reference.published)) throw notFound()

  const [localized] = await context.dataSources.db.localize("reference", [reference], currentContent(language))
  return toReference(localized, language)
}

async function getProjectReferences(projectId: string, context: Context, language: Language, includeUnpublished: boolean) {
  const rows = await context.dataSources.db.getProjectReferences(projectId, includeUnpublished)
  return (await context.dataSources.db.localize("reference", rows, currentContent(language))).map((reference) => toReference(reference, language))
}

// Deletes the reference, then its photo. False when the reference couldn't be deleted, which leaves its photo as it is
async function deleteReference(id: string, context: Context) {
  if (!UUID.test(id)) throw notFound()

  let deleted
  try {
    deleted = await context.dataSources.db.deleteReference(id)
  } catch (error) {
    console.error(`Couldn't delete reference ${id}`, (error as Error).message)
    return false
  }
  if (!deleted) throw notFound()

  if (deleted.photo_key) await deleteUploadedFile(context, deleted.photo_key)
  return true
}

async function linkUploadToReferencePhoto(referenceId: string, key: string, context: Context) {
  const reference = await findReference(referenceId, context)
  if (!reference) throw notFound()

  // The photo it replaced, read as it was replaced, goes only once the record no longer uses it
  const linked = await context.dataSources.db.linkUploadToReferencePhoto(key, referenceId)
  if (!linked) return false
  if (linked.replaced && linked.replaced !== key) await deleteUploadedFile(context, linked.replaced)
  return true
}

// True when the reference has no photo left. The file goes only once the record no longer uses it; a photo linked meanwhile is
// kept, and reported as not removed
async function removeReferencePhoto(referenceId: string, context: Context) {
  const reference = await findReference(referenceId, context)
  if (!reference) throw notFound()
  if (!reference.photo_key) return true

  if (!(await context.dataSources.db.removeReferencePhoto(referenceId, reference.photo_key))) return false
  await deleteUploadedFile(context, reference.photo_key)
  return true
}

const STATUSES = {
  DRAFT: ReferenceApprovalStatus.Draft,
  AWAITING_APPROVAL: ReferenceApprovalStatus.AwaitingApproval,
  PUBLISHED: ReferenceApprovalStatus.Published,
} as const

// The approvals a request asks for, read together: a query's references ask for theirs in one pass, so they wait for the next
// tick and are read in a single query, as DataLoader batches
const approvalBatches = new WeakMap<Context, { ids: string[]; loaded: Promise<Map<string, ReferenceApproval>> }>()

function loadApproval(id: string, context: Context) {
  let batch = approvalBatches.get(context)
  if (!batch) {
    const ids: string[] = []
    const loaded = new Promise<void>((resolve) => process.nextTick(resolve)).then(() => {
      // Later asks start a new batch
      approvalBatches.delete(context)
      return loadReferenceApprovals(context.drizzle, [...new Set(ids)])
    })
    batch = { ids, loaded }
    approvalBatches.set(context, batch)
  }
  batch.ids.push(id)
  return batch.loaded.then((approvals) => approvals.get(id))
}

// The reference's approval. Its English content and share link are read apart from the reference's content, which may be in
// another language
async function getApproval(id: string, context: Context) {
  const approval = await loadApproval(id, context)
  if (!approval) throw notFound()
  return {
    ...approval,
    status: STATUSES[approval.status],
    approved_at: isoOrNull(approval.approved_at),
    link_created_at: isoOrNull(approval.link_created_at),
  }
}

async function createShareLink(referenceId: string, context: Context) {
  if (!(await findReference(referenceId, context))) throw notFound()
  try {
    const link = await createReferenceShareLink(context.drizzle, referenceId)
    return { token: link.token, created_at: link.created_at.toISOString() }
  } catch (error) {
    asGraphQLError(error)
  }
}

async function revokeShareLink(referenceId: string, context: Context) {
  if (!(await findReference(referenceId, context))) throw notFound()
  try {
    return await revokeReferenceShareLink(context.drizzle, referenceId)
  } catch (error) {
    asGraphQLError(error)
  }
}

// Share link operations

// One error for an unknown or revoked token, whatever it names, so a token reveals nothing
const shareLinkInvalid = () => new GraphQLError("This link is no longer valid", { extensions: { code: "SHARE_LINK_INVALID" } })
const shareLinkApproved = () =>
  new GraphQLError("This reference was approved through this link, so it can't be changed any more", {
    extensions: { code: "SHARE_LINK_APPROVED" },
  })

// Runs a share link operation, turning its errors into GraphQL ones: a link that can't be used, or invalid input
async function throughShareLink<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ShareLinkError) throw error.reason === "approved" ? shareLinkApproved() : shareLinkInvalid()
    asGraphQLError(error)
  }
}

function toSharedReference(reference: SharedReference) {
  return {
    name: reference.name,
    position: reference.position,
    company: reference.company,
    text: reference.text,
    linkedin_url: reference.linkedin_url,
    photo_url: mediaUrl(reference.photo_key, { w: 200, h: 200 }),
    approved: reference.approved_at !== null,
    approved_at: isoOrNull(reference.approved_at),
    edited_since_approval: reference.edited_since_approval,
    photo_upload_available: isMediaStorageConfigured(),
  }
}

async function readSharedReference(token: string, context: Context) {
  const reference = await getSharedReference(context.drizzle, token)
  return reference ? toSharedReference(reference) : null
}

async function saveShared(token: string, input: SharedReferenceInput, approve: boolean, context: Context) {
  return toSharedReference(await throughShareLink(() => saveSharedReference(context.drizzle, token, input, { approve })))
}

async function createSharedUpload(token: string, contentType: string, context: Context) {
  await throughShareLink(() => assertEditableShareLink(context.drizzle, token))
  return createImageUpload(context, contentType)
}

// The upload must hold a file of at most MAX_SHARED_PHOTO_BYTES: a signed upload URL takes a file of any size, and anyone
// holding the link can use one. The photo it replaced goes once the reference no longer uses it
async function linkSharedPhoto(token: string, key: string, context: Context) {
  await throughShareLink(() => assertEditableShareLink(context.drizzle, token))
  const size = UUID.test(key) ? await context.dataSources.s3.getFileSize(key) : null
  if (size === null) throw new GraphQLError("This photo upload can't be used. Upload the photo again.", { extensions: { code: "BAD_USER_INPUT" } })
  if (size > MAX_SHARED_PHOTO_BYTES) {
    throw new GraphQLError(`The photo is larger than ${MAX_SHARED_PHOTO_BYTES / (1024 * 1024)} MB. Pick a smaller one.`, {
      extensions: { code: "BAD_USER_INPUT" },
    })
  }
  const { replaced } = await throughShareLink(() => linkSharedReferencePhoto(context.drizzle, token, key))
  if (replaced && replaced !== key) await deleteUploadedFile(context, replaced)
  return true
}

async function removeSharedPhoto(token: string, context: Context) {
  const removed = await throughShareLink(() => removeSharedReferencePhoto(context.drizzle, token))
  if (removed) await deleteUploadedFile(context, removed)
  return true
}

export const referenceResolvers: Resolvers = {
  Query: {
    references: async (_, { language, missingLanguage, includeUnpublished, featured }, context) =>
      getReferences(context, parseLanguage(language), parseOptionalLanguage(missingLanguage), includeUnpublished ?? false, featured ?? undefined),
    reference: async (_, { id, language, includeUnpublished }, context) =>
      getReference(id, context, parseLanguage(language), includeUnpublished ?? false),
    sharedReference: async (_, { token }, context) => readSharedReference(token, context),
  },
  Reference: {
    approval: async (reference, _, context) => getApproval(reference.id, context),
  },
  Project: {
    references: async (project, { includeUnpublished }, context) =>
      getProjectReferences(project.id, context, project.requested_language, includeUnpublished ?? false),
  },
  Mutation: {
    createReference: async (_, { input }, context) => {
      checkAdmin.reference(input)
      try {
        const result = await context.dataSources.db.createReference(input)
        return result.id
      } catch (error) {
        asGraphQLError(error)
      }
    },
    updateReference: async (_, { id, input, language, expectedUpdatedAt }, context) => {
      const inLanguage = parseLanguage(language)
      checkAdmin.reference(input, inLanguage)
      if (!(await findReference(id, context))) throw notFound()
      try {
        return await context.dataSources.db.updateReference(id, input, inLanguage, expectedUpdatedAt ?? undefined)
      } catch (error) {
        if (error instanceof ServiceError && error.code === "conflict") {
          throw new GraphQLError(error.message, { extensions: { code: "CONFLICT" } })
        }
        asGraphQLError(error)
      }
    },
    deleteReference: async (_, { id }, context) => deleteReference(id, context),
    linkUploadToReferencePhoto: async (_, { key, referenceId }, context) => linkUploadToReferencePhoto(referenceId, key, context),
    removeReferencePhoto: async (_, { referenceId }, context) => removeReferencePhoto(referenceId, context),
    createReferenceShareLink: async (_, { referenceId }, context) => createShareLink(referenceId, context),
    revokeReferenceShareLink: async (_, { referenceId }, context) => revokeShareLink(referenceId, context),
    saveSharedReference: async (_, { token, input }, context) => saveShared(token, input, false, context),
    approveSharedReference: async (_, { token, input }, context) => saveShared(token, input, true, context),
    createSharedReferenceUpload: async (_, { token, contentType }, context) => createSharedUpload(token, contentType, context),
    linkUploadToSharedReferencePhoto: async (_, { token, key }, context) => linkSharedPhoto(token, key, context),
    removeSharedReferencePhoto: async (_, { token }, context) => removeSharedPhoto(token, context),
  },
}
