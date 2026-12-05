import { projectReferences, projects, references } from "@db/schema"
import { DEFAULT_LANGUAGE } from "@lumi/shared-contracts/language"
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm"
import { z } from "zod"

import { requireTeam, type ServiceContext } from "./context"
import { concurrently, type Queryable, type Tx } from "./db"
import { mapDbError, notFound } from "./errors"
import { mediaUrl } from "./media"
import { idempotencyKeyField, runMutation } from "./mutations"
import { containsPattern, listInputShape, nested, nestedSchema, pageSchema, pageWindow, type DetailOptions, type TeamListOptions } from "./pagination"
import {
  allowDuplicateNameField,
  assertExists,
  assertNoSameName,
  assertTranslatablePatch,
  definedFields,
  expectedVersionField,
  idSchema,
  iso,
  isoOrNull,
  localizedAs,
  localizedShape,
  patchSchema,
  requiredContentPatchField,
  sameNameCondition,
  saveTranslation,
  timestampSchema,
  translationInput,
  translationStatus,
  translationStatusSchema,
  versionSchema,
  writeLanguageField,
  type RecordContent,
} from "./records"
import { loadReferenceApprovals, referenceApprovalStatuses, type ReferenceApproval } from "./referenceShareLinks"
import { assertUnique, MAX_LINKS_PER_CALL, MAX_REFERENCE_TEXT, nameField, urlField, uuidField } from "./rules"
import { contentSql, loadContentOf, missingTranslation, saveContent, splitContent, type ReadLanguage } from "./translations"
import { markUploadDeleted } from "./uploads"
import { assertVersion, versionOf } from "./versions"

// References are quotes from clients and people the business worked with, which sites reading the public GraphQL API show
// as social proof, such as on a home page or on the pages of the projects they are linked to. They are not a knowledge
// source: Lumi's chatbot and the public MCP reads never return them, so only the team reads and writes here exist. They are
// public once published (publish_record), when the person agreed to be quoted

// Schemas

const referenceProjectSchema = z.object({
  id: idSchema,
  name: z.string(),
  published: z.boolean().describe("Unpublished projects are not public, so sites never show the reference on them"),
  ...localizedShape,
})

export const teamReferenceSchema = z.object({
  id: idSchema,
  name: z.string().describe("The person quoted"),
  position: z.string().describe("The person's position at their company"),
  company: z.string().describe("The person's company, as free text"),
  text: z.string().describe("The quote"),
  linkedin_url: z.string().nullable(),
  photo_url: z.string().nullable().describe("Display URL of the person's photo, which only Lumi's admin interface uploads"),
  published: z
    .boolean()
    .describe("Approved for external disclosure, once the person agreed to be quoted; changed with publish_record and unpublish_record"),
  featured: z
    .boolean()
    .describe(
      "Picked by the team to showcase, such as on a website's home page. The public GraphQL API returns it only while the reference is published"
    ),
  projects: nestedSchema(referenceProjectSchema).describe("Projects whose page shows the reference, most recent first"),
  approval: z
    .object({
      status: z
        .enum(referenceApprovalStatuses)
        .describe(
          "PUBLISHED when published, however it was; AWAITING_APPROVAL when the team shared a link for the person to approve it and they haven't yet; DRAFT otherwise"
        ),
      approved_at: timestampSchema.nullable().describe("When the person approved the reference through a share link; null if they never did"),
      edited_after_approval: z
        .boolean()
        .describe("The person's name, position, company, quote, LinkedIn profile or photo changed since they approved them"),
    })
    .describe("Where the reference stands in getting the person's approval, through share links only Lumi's admin interface creates"),
  ...localizedShape,
  translations: translationStatusSchema,
  version: versionSchema.describe("Reference version, covering its fields, photo and project links"),
  created_at: timestampSchema,
  updated_at: timestampSchema,
})

export type TeamReference = z.infer<typeof teamReferenceSchema>

export const teamReferencePageSchema = pageSchema(teamReferenceSchema)

export const deletedReferenceSchema = z.object({
  id: idSchema,
  name: z.string(),
  company: z.string(),
  deleted: z.literal(true),
})

export const referenceListInput = z.object({
  ...listInputShape,
  featured: z.boolean().optional().describe("true keeps only featured references, false only those that are not; omit for both"),
  project_id: uuidField("Only references shown on this project's page, from admin_get_projects").optional(),
})

const projectIdsField = z
  .array(uuidField("Project id"))
  .max(MAX_LINKS_PER_CALL)
  .describe("Existing projects whose page shows the reference, from admin_get_projects")

const referenceFields = {
  name: nameField("Name of the person quoted"),
  position: nameField("The person's position at their company, e.g. CTO"),
  company: nameField("The person's company, as free text"),
  text: z
    .string()
    .trim()
    .min(1, "Must not be empty")
    .max(MAX_REFERENCE_TEXT)
    .describe("The quote, in the person's words; never invent or embellish it"),
  linkedin_url: urlField("The person's LinkedIn profile"),
  featured: z
    .boolean()
    .describe(
      "Showcase the reference, such as on a website's home page that lists featured references; a new reference is not featured. Only set it when the user asks; it only has an effect while the reference is published"
    ),
}

export const createReferenceInput = z.object({
  name: referenceFields.name,
  position: referenceFields.position,
  company: referenceFields.company,
  text: referenceFields.text,
  linkedin_url: referenceFields.linkedin_url.optional(),
  featured: referenceFields.featured.optional(),
  project_ids: projectIdsField.optional(),
  translation: translationInput({ position: referenceFields.position, text: referenceFields.text }),
  allow_duplicate_name: allowDuplicateNameField.describe(
    "Set to true only after the user confirmed that this is a new quote, not one of the existing references from the same person and company"
  ),
  idempotency_key: idempotencyKeyField,
})

// The fields an update_reference patch can change, which the MCP server's tool leaves the projects out of while projects are off
export const referencePatchFields = {
  name: referenceFields.name.optional(),
  position: requiredContentPatchField(referenceFields.position),
  company: referenceFields.company.optional(),
  text: requiredContentPatchField(referenceFields.text),
  linkedin_url: referenceFields.linkedin_url.nullable().optional(),
  featured: referenceFields.featured.optional(),
  project_ids: projectIdsField.optional().describe("Replaces the projects whose page shows the reference; [] removes them all"),
}

export const updateReferenceInput = z.object({
  id: uuidField("Reference id from admin_get_references"),
  expected_version: expectedVersionField,
  language: writeLanguageField,
  patch: patchSchema(referencePatchFields).describe("Fields to change"),
  idempotency_key: idempotencyKeyField,
})

export const deleteReferenceInput = z.object({
  id: uuidField("Reference id from admin_get_references"),
  expected_version: expectedVersionField.describe(
    "version from the admin_ read the user reviewed. The deletion is rejected with a conflict if the reference changed since"
  ),
  idempotency_key: idempotencyKeyField,
})

// Queries

// A reference's content is read from its translations with referenceContent
type ReferenceRow = typeof references.$inferSelect

type ReferenceContent = RecordContent<"reference">

type ReferenceProject = z.infer<typeof referenceProjectSchema>

const referenceContent = (db: Queryable, ids: string[], language?: ReadLanguage) => loadContentOf(db, "reference", ids, language)

// Covers the reference's content in every language, its photo and its project links, so saving any language, or the admin
// changing the photo, changes it
const referenceVersion = (reference: ReferenceRow, content: string, projectIds: string[]) =>
  versionOf({
    name: reference.name,
    company: reference.company,
    linkedin_url: reference.linkedin_url,
    photo_key: reference.photo_key,
    published: reference.published,
    featured: reference.featured,
    content,
    project_ids: [...projectIds].sort(),
  })

// The projects of each reference, most recent first, with their names in the language
async function referenceProjects(db: Queryable, referenceIds: string[], language?: ReadLanguage) {
  const byReference = new Map<string, ReferenceProject[]>()
  if (referenceIds.length === 0) return byReference

  const rows = await db
    .select({ reference_id: projectReferences.reference_id, id: projects.id, published: projects.published })
    .from(projectReferences)
    .innerJoin(projects, eq(projects.id, projectReferences.project_id))
    .where(inArray(projectReferences.reference_id, referenceIds))
    .orderBy(desc(projects.start_date), asc(projects.id))
  const content = await loadContentOf(db, "project", [...new Set(rows.map(({ id }) => id))], language)

  for (const { reference_id, ...project } of rows) {
    const localized = content.localize(project, { project_id: project.id })
    byReference.set(reference_id, [
      ...(byReference.get(reference_id) ?? []),
      { id: project.id, name: localized.name, published: project.published, ...localizedAs(localized, ["name"]) },
    ])
  }
  return byReference
}

function toTeamReference(
  reference: ReferenceRow,
  content: ReferenceContent,
  linked: ReferenceProject[],
  approval: ReferenceApproval | undefined
): TeamReference {
  const key = { reference_id: reference.id }
  const localized = content.localize(reference, key)

  return {
    id: reference.id,
    name: reference.name,
    position: localized.position,
    company: reference.company,
    text: localized.text,
    linkedin_url: reference.linkedin_url,
    photo_url: mediaUrl(reference.photo_key, { w: 200, h: 200 }),
    published: reference.published,
    featured: reference.featured,
    projects: nested(linked),
    // Without the share link's details, which only the admin interface shows. A reference deleted between its reads has none
    approval: {
      status: approval?.status ?? (reference.published ? "PUBLISHED" : "DRAFT"),
      approved_at: isoOrNull(approval?.approved_at ?? reference.approved_at),
      edited_after_approval: approval?.edited_after_approval ?? false,
    },
    ...localizedAs(localized),
    translations: translationStatus(content.translations(key)),
    version: referenceVersion(
      reference,
      content.version(key),
      linked.map(({ id }) => id)
    ),
    created_at: iso(reference.created_at),
    updated_at: iso(reference.updated_at),
  }
}

// Matches the name and company, and the position and quote in the language, or in English where they are not translated
function searchCondition(query: string | undefined, language?: ReadLanguage) {
  if (!query) return undefined
  const pattern = containsPattern(query)
  return or(
    ilike(references.name, pattern),
    ilike(references.company, pattern),
    ilike(contentSql("reference", "position", language), pattern),
    ilike(contentSql("reference", "text", language), pattern)
  )
}

export async function loadTeamReference(db: Queryable, id: string, language?: ReadLanguage): Promise<TeamReference> {
  const [reference] = await db.select().from(references).where(eq(references.id, id))
  if (!reference) throw notFound("reference", id)

  const [content, linked, approvals] = await concurrently(db, [
    () => referenceContent(db, [id], language),
    () => referenceProjects(db, [id], language),
    () => loadReferenceApprovals(db, [id]),
  ])
  return toTeamReference(reference, content, linked.get(id) ?? [], approvals.get(id))
}

// Team reads

export async function listTeamReferences(
  ctx: ServiceContext,
  input: z.infer<typeof referenceListInput>,
  { language, missingLanguage }: TeamListOptions = {}
) {
  requireTeam(ctx, "read")
  const window = pageWindow(input, {
    query: input.query,
    featured: input.featured,
    project_id: input.project_id,
    language,
    missing_language: missingLanguage,
  })
  const rows = await ctx.db
    .select()
    .from(references)
    .where(
      and(
        searchCondition(input.query, language),
        input.featured === undefined ? undefined : eq(references.featured, input.featured),
        input.project_id
          ? inArray(
              references.id,
              ctx.db.select({ id: projectReferences.reference_id }).from(projectReferences).where(eq(projectReferences.project_id, input.project_id))
            )
          : undefined,
        missingLanguage ? missingTranslation("reference", missingLanguage) : undefined
      )
    )
    .orderBy(desc(references.created_at), asc(references.id))
    .limit(window.fetch)
    .offset(window.offset)
  const ids = rows.map(({ id }) => id)
  const [content, linked, approvals] = await concurrently(ctx.db, [
    () => referenceContent(ctx.db, ids, language),
    () => referenceProjects(ctx.db, ids, language),
    () => loadReferenceApprovals(ctx.db, ids),
  ])

  return window.toPage(rows.map((reference) => toTeamReference(reference, content, linked.get(reference.id) ?? [], approvals.get(reference.id))))
}

export async function getTeamReference(ctx: ServiceContext, id: string, { language }: DetailOptions = {}) {
  requireTeam(ctx, "read")
  return loadTeamReference(ctx.db, id, language)
}

// Team writes

async function lockReference(tx: Tx, id: string) {
  const [reference] = await tx.select().from(references).where(eq(references.id, id)).for("update")
  if (!reference) throw notFound("reference", id)
  return reference
}

async function currentReferenceVersion(tx: Tx, reference: ReferenceRow) {
  const content = await referenceContent(tx, [reference.id])
  const links = await tx.select({ id: projectReferences.project_id }).from(projectReferences).where(eq(projectReferences.reference_id, reference.id))
  return referenceVersion(
    reference,
    content.version({ reference_id: reference.id }),
    links.map(({ id }) => id)
  )
}

// Replaces the reference's project links, once every project is known to exist
async function linkProjects(tx: Tx, referenceId: string, projectIds: string[]) {
  assertUnique(projectIds, "project_ids")
  if (projectIds.length) {
    assertExists("project", projectIds, await tx.select({ id: projects.id }).from(projects).where(inArray(projects.id, projectIds)))
  }

  await tx.delete(projectReferences).where(eq(projectReferences.reference_id, referenceId))
  if (projectIds.length) await tx.insert(projectReferences).values(projectIds.map((project_id) => ({ project_id, reference_id: referenceId })))
}

export async function createReference(ctx: ServiceContext, { idempotency_key, ...payload }: z.infer<typeof createReferenceInput>) {
  return runMutation(ctx, { operation: "create_reference", idempotencyKey: idempotency_key, payload, recordType: "reference" }, async (tx) => {
    // The same person may be quoted more than once, but never by accident
    const sameName = await tx
      .select({ id: references.id, name: references.name })
      .from(references)
      .where(and(sameNameCondition(references.name, payload.name), sameNameCondition(references.company, payload.company)))
    assertNoSameName("reference", sameName, payload.allow_duplicate_name)

    const [{ id }] = await tx
      .insert(references)
      .values({ name: payload.name, company: payload.company, linkedin_url: payload.linkedin_url, featured: payload.featured })
      .returning({ id: references.id })
      .catch((error) => mapDbError(error, "reference"))
    await saveContent(tx, "reference", { reference_id: id }, DEFAULT_LANGUAGE, { position: payload.position, text: payload.text })
    await saveTranslation(tx, "reference", { reference_id: id }, payload.translation)
    if (payload.project_ids?.length) await linkProjects(tx, id, payload.project_ids)

    return loadTeamReference(tx, id)
  })
}

export async function updateReference(ctx: ServiceContext, { idempotency_key, ...payload }: z.infer<typeof updateReferenceInput>) {
  return runMutation(
    ctx,
    { operation: "update_reference", idempotencyKey: idempotency_key, payload, recordType: "reference", recordId: payload.id },
    async (tx) => {
      assertTranslatablePatch("reference", payload.language, payload.patch)
      const current = await lockReference(tx, payload.id)
      assertVersion(payload.expected_version, await currentReferenceVersion(tx, current), "reference")

      const { project_ids, ...patch } = definedFields(payload.patch)
      const { shared, content } = splitContent("reference", patch)
      const language = payload.language ?? DEFAULT_LANGUAGE
      // Also moves updated_at when only the content or the links change
      await tx
        .update(references)
        .set({ ...shared, updated_at: new Date() })
        .where(eq(references.id, payload.id))
        .catch((error) => mapDbError(error, "reference"))
      await saveContent(tx, "reference", { reference_id: payload.id }, language, content, { replaceDraft: true })
      if (project_ids) await linkProjects(tx, payload.id, project_ids)

      return loadTeamReference(tx, payload.id, language)
    }
  )
}

// Deletes the reference with its translations and project links. Its photo is marked deleted in the same transaction, and the
// scheduled cleanup deletes the file from media storage, which the MCP server has no access to (src/services/uploads.ts)
export async function deleteReference(ctx: ServiceContext, { idempotency_key, ...payload }: z.infer<typeof deleteReferenceInput>) {
  return runMutation(
    ctx,
    { operation: "delete_reference", idempotencyKey: idempotency_key, payload, recordType: "reference", recordId: payload.id },
    async (tx) => {
      const current = await lockReference(tx, payload.id)
      assertVersion(payload.expected_version, await currentReferenceVersion(tx, current), "reference")

      await tx.delete(references).where(eq(references.id, payload.id))
      if (current.photo_key) await markUploadDeleted(tx, current.photo_key)

      return { id: current.id, name: current.name, company: current.company, deleted: true as const }
    }
  )
}
