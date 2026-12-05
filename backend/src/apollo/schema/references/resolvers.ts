import type { Context } from "@/apollo/types"
import { Resolvers } from "@/generated/graphql"
import { mediaUrl } from "@/services/media"
import { currentContent, type LocalizedContent, type RecordTranslation } from "@/services/translations"
import type { references } from "@db/schema"
import type { Language } from "@lumi/shared-contracts/language"
import { GraphQLError } from "graphql"

import { translationsForGraphQL } from "../translations"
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

export const referenceResolvers: Resolvers = {
  Query: {
    references: async (_, { language, missingLanguage, includeUnpublished, featured }, context) =>
      getReferences(context, parseLanguage(language), parseOptionalLanguage(missingLanguage), includeUnpublished ?? false, featured ?? undefined),
    reference: async (_, { id, language, includeUnpublished }, context) =>
      getReference(id, context, parseLanguage(language), includeUnpublished ?? false),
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
    updateReference: async (_, { id, input, language }, context) => {
      const inLanguage = parseLanguage(language)
      checkAdmin.reference(input, inLanguage)
      if (!(await findReference(id, context))) throw notFound()
      try {
        return await context.dataSources.db.updateReference(id, input, inLanguage)
      } catch (error) {
        asGraphQLError(error)
      }
    },
    deleteReference: async (_, { id }, context) => deleteReference(id, context),
    linkUploadToReferencePhoto: async (_, { key, referenceId }, context) => linkUploadToReferencePhoto(referenceId, key, context),
    removeReferencePhoto: async (_, { referenceId }, context) => removeReferencePhoto(referenceId, context),
  },
}
