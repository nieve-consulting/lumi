import { randomBytes } from "node:crypto"
import type { DbType } from "@db/db"
import { references, referenceShareLinks, referenceTranslations, uploads } from "@db/schema"
import { DEFAULT_LANGUAGE } from "@lumi/shared-contracts/language"
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import type { Queryable, Tx } from "./db"
import { invalidInput, mapDbError, notFound } from "./errors"
import { adminRules, parseInput } from "./rules"
import { saveContent } from "./translations"
import { isInUse } from "./uploads"
import { versionOf } from "./versions"

// Share links let the person quoted in a reference review, edit and approve it without an account. The team creates a link in
// the admin interface and sends it themselves; Lumi sends nothing. The token is stored, so the team can copy the link again
// until it is revoked. A link authorizes only its own reference, and only the person's fields: name,
// position, company, quote, LinkedIn profile and photo, saved in English as the admin's English save does, so translations
// become outdated the same way. Featured, published (but for approving), project links and translations are never reachable
// through a link.
// - Creating a link revokes the reference's earlier ones, so at most one is not revoked (a partial unique index too).
// - A revoked link opens nothing: reads return nothing and writes fail as for an unknown token.
// - Approving saves the person's edits, publishes the reference and records when, and the hash of the person's fields as
//   approved, which tells whether the team edited them since (edited_after_approval). The link then opens read-only.
// - Links never expire on their own.
// Writes lock the reference before the link, as deleting a reference (which cascades to its links) does

// Schemas

export const referenceApprovalStatuses = ["DRAFT", "AWAITING_APPROVAL", "PUBLISHED"] as const
export type ReferenceApprovalStatus = (typeof referenceApprovalStatuses)[number]

export interface ReferenceApproval {
  // PUBLISHED when published, however it was; else AWAITING_APPROVAL with an active link (neither revoked nor approved); else DRAFT
  status: ReferenceApprovalStatus
  // When the person last approved the reference through a share link
  approved_at: Date | null
  // The person's fields changed since they approved them
  edited_after_approval: boolean
  // When the current link, active or approved but not revoked, was created
  link_created_at: Date | null
  // The current link's token, for the team to copy it again
  link_token: string | null
  // The current link was approved, so it only shows the reference read-only
  link_approved: boolean
}

// The fields the person approves, which edited_after_approval compares. Position and quote are English's
interface PersonFields {
  name: string
  company: string
  linkedin_url: string | null
  photo_key: string | null
  position: string
  text: string
}

// The person's fields a share link edits, with the admin form's rules
const sharedReferenceRules = adminRules.reference.pick({ name: true, position: true, company: true, text: true, linkedin_url: true })
export type SharedReferenceInput = z.input<typeof sharedReferenceRules>

// A reference as its share link shows it: English only, without team-only settings
export interface SharedReference extends PersonFields {
  // When the person approved it through this link, which then only shows it read-only
  approved_at: Date | null
  // Approved through this link, and the team changed the person's fields since, so they no longer read as approved
  edited_since_approval: boolean
}

// Why a share link can't be used: unknown or revoked (told apart from nothing, so a token reveals nothing), or approved
export class ShareLinkError extends Error {
  constructor(readonly reason: "invalid" | "approved") {
    super(reason === "invalid" ? "This link is no longer valid" : "This reference was approved through this link, so it can't be changed any more")
    this.name = "ShareLinkError"
  }
}

// Tokens and versions

// 32 random bytes in base64url: 43 characters
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

const newToken = () => randomBytes(32).toString("base64url")

const approvedVersionOf = (fields: PersonFields) =>
  versionOf({
    name: fields.name,
    company: fields.company,
    linkedin_url: fields.linkedin_url,
    photo_key: fields.photo_key,
    position: fields.position,
    text: fields.text,
  })

const englishTranslation = and(eq(referenceTranslations.reference_id, references.id), eq(referenceTranslations.language, DEFAULT_LANGUAGE))

// Team reads

// The approval of each reference, by id. Never part of a reference's version: approving and links change it, not the reference
export async function loadReferenceApprovals(db: Queryable, ids: string[]): Promise<Map<string, ReferenceApproval>> {
  const approvals = new Map<string, ReferenceApproval>()
  if (ids.length === 0) return approvals

  const rows = await db
    .select({
      id: references.id,
      name: references.name,
      company: references.company,
      linkedin_url: references.linkedin_url,
      photo_key: references.photo_key,
      published: references.published,
      approved_at: references.approved_at,
      approved_version: references.approved_version,
      position: referenceTranslations.position,
      text: referenceTranslations.text,
      link_created_at: referenceShareLinks.created_at,
      link_token: referenceShareLinks.token,
      link_approved_at: referenceShareLinks.approved_at,
    })
    .from(references)
    .leftJoin(referenceTranslations, englishTranslation)
    .leftJoin(referenceShareLinks, and(eq(referenceShareLinks.reference_id, references.id), isNull(referenceShareLinks.revoked_at)))
    .where(inArray(references.id, ids))

  for (const row of rows) {
    const awaiting = row.link_created_at !== null && row.link_approved_at === null
    const current = approvedVersionOf({ ...row, position: row.position ?? "", text: row.text ?? "" })
    approvals.set(row.id, {
      status: row.published ? "PUBLISHED" : awaiting ? "AWAITING_APPROVAL" : "DRAFT",
      approved_at: row.approved_at,
      edited_after_approval: row.approved_version !== null && row.approved_version !== current,
      link_created_at: row.link_created_at,
      link_token: row.link_token,
      link_approved: row.link_approved_at !== null,
    })
  }
  return approvals
}

// Team writes

// Creates a share link for the reference, revoking its earlier ones, and returns its token
export async function createReferenceShareLink(db: DbType, referenceId: string) {
  return db.transaction(async (tx) => {
    const [reference] = await tx.select({ id: references.id }).from(references).where(eq(references.id, referenceId)).for("update")
    if (!reference) throw notFound("reference", referenceId)

    await tx
      .update(referenceShareLinks)
      .set({ revoked_at: new Date() })
      .where(and(eq(referenceShareLinks.reference_id, referenceId), isNull(referenceShareLinks.revoked_at)))
    const token = newToken()
    const [link] = await tx
      .insert(referenceShareLinks)
      .values({ reference_id: referenceId, token })
      .returning({ created_at: referenceShareLinks.created_at })
    return { token, created_at: link.created_at }
  })
}

// Revokes the reference's share link, active or approved. Whether it had one. Locks the reference first, so an approval
// under way finishes before: the team then reads the reference as approved, rather than take the link for revoked in time
export async function revokeReferenceShareLink(db: DbType, referenceId: string) {
  return db.transaction(async (tx) => {
    const [reference] = await tx.select({ id: references.id }).from(references).where(eq(references.id, referenceId)).for("update")
    if (!reference) throw notFound("reference", referenceId)

    const revoked = await tx
      .update(referenceShareLinks)
      .set({ revoked_at: new Date() })
      .where(and(eq(referenceShareLinks.reference_id, referenceId), isNull(referenceShareLinks.revoked_at)))
      .returning({ id: referenceShareLinks.id })
    return revoked.length > 0
  })
}

// Reads and writes through a link

// The link the token opens, if it is known and not revoked. A token that can't be one is never looked up
async function findLink(db: Queryable, token: string, { lock = false } = {}) {
  if (!TOKEN_PATTERN.test(token)) return undefined
  const query = db
    .select()
    .from(referenceShareLinks)
    .where(and(eq(referenceShareLinks.token, token), isNull(referenceShareLinks.revoked_at)))
  const [link] = lock ? await query.for("update") : await query
  return link
}

// The reference as the link shows it. An approved link's approval is the reference's latest, as approving again takes a new
// link, which revokes this one; so the reference's approved version tells whether the team edited it since
async function readShared(db: Queryable, referenceId: string, approved_at: Date | null): Promise<SharedReference | undefined> {
  const [row] = await db
    .select({
      name: references.name,
      company: references.company,
      linkedin_url: references.linkedin_url,
      photo_key: references.photo_key,
      approved_version: references.approved_version,
      position: referenceTranslations.position,
      text: referenceTranslations.text,
    })
    .from(references)
    .leftJoin(referenceTranslations, englishTranslation)
    .where(eq(references.id, referenceId))
  if (!row) return undefined
  const { approved_version, ...fields } = { ...row, position: row.position ?? "", text: row.text ?? "" }
  const edited_since_approval = approved_at !== null && approved_version !== null && approved_version !== approvedVersionOf(fields)
  return { ...fields, approved_at, edited_since_approval }
}

// The reference the token's link opens, approved or not, or undefined for an unknown or revoked token
export async function getSharedReference(db: Queryable, token: string) {
  const link = await findLink(db, token)
  if (!link) return undefined
  return readShared(db, link.reference_id, link.approved_at)
}

// Throws a ShareLinkError unless the token's link accepts edits: known, neither revoked nor approved
export async function assertEditableShareLink(db: Queryable, token: string) {
  const link = await findLink(db, token)
  if (!link) throw new ShareLinkError("invalid")
  if (link.approved_at) throw new ShareLinkError("approved")
}

// Locks the reference, then the link, which must accept edits, and returns both
async function lockEditable(tx: Tx, token: string) {
  const found = await findLink(tx, token)
  if (!found) throw new ShareLinkError("invalid")
  const [reference] = await tx.select().from(references).where(eq(references.id, found.reference_id)).for("update")
  // Read again under the lock, as it may have been revoked or approved meanwhile
  const link = await findLink(tx, token, { lock: true })
  if (!reference || !link) throw new ShareLinkError("invalid")
  if (link.approved_at) throw new ShareLinkError("approved")
  return { link, reference }
}

// Saves the person's fields in English, as the admin's English save does, so translations become outdated, and returns the
// reference as the link shows it. Approving also publishes it and records when, on the reference and the link, in the same
// transaction. Published, featured, project links and translations are left as they are
export async function saveSharedReference(db: DbType, token: string, input: SharedReferenceInput, { approve }: { approve: boolean }) {
  return db.transaction(async (tx) => {
    const { link, reference } = await lockEditable(tx, token)
    const { name, company, position, text, ...values } = parseInput(sharedReferenceRules, input)
    const linkedin_url = values.linkedin_url || null
    const now = new Date()
    const approval = approve
      ? {
          published: true,
          approved_at: now,
          approved_version: approvedVersionOf({ name, company, linkedin_url, photo_key: reference.photo_key, position, text }),
        }
      : {}

    await tx
      .update(references)
      .set({ name, company, linkedin_url, ...approval })
      .where(eq(references.id, reference.id))
      .catch((error) => mapDbError(error, "reference"))
    await saveContent(tx, "reference", { reference_id: reference.id }, DEFAULT_LANGUAGE, { position, text })
    if (approve) await tx.update(referenceShareLinks).set({ approved_at: now }).where(eq(referenceShareLinks.id, link.id))

    const saved = await readShared(tx, reference.id, approve ? now : null)
    if (!saved) throw new ShareLinkError("invalid")
    return saved
  })
}

// An upload a link may set as the photo: not marked deleted, created in the last day, and used by no record, so a link can
// never take, and later delete, another record's file
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const unusableUpload = () => invalidInput("This photo upload can't be used. Upload the photo again.")

// Sets the photo to the upload and returns the key it replaced (null without a photo), for the caller to delete once committed
export async function linkSharedReferencePhoto(db: DbType, token: string, key: string) {
  return db.transaction(async (tx) => {
    const { reference } = await lockEditable(tx, token)
    if (!UUID.test(key)) throw unusableUpload()

    // Locked, so a record linking it meanwhile waits and is seen as using it
    const [upload] = await tx
      .select({ key: uploads.key })
      .from(uploads)
      .where(and(eq(uploads.key, key), isNull(uploads.deleted_at), gt(uploads.created_at, sql`now() - interval '24 hours'`)))
      .for("update")
    if (!upload || (await isInUse(tx, key))) throw unusableUpload()

    await tx.update(uploads).set({ state: "UPLOADED" }).where(eq(uploads.key, key))
    await tx.update(references).set({ photo_key: key }).where(eq(references.id, reference.id))
    return { replaced: reference.photo_key }
  })
}

// Clears the photo and returns its key (null without one), for the caller to delete once committed
export async function removeSharedReferencePhoto(db: DbType, token: string) {
  return db.transaction(async (tx) => {
    const { reference } = await lockEditable(tx, token)
    if (!reference.photo_key) return null

    await tx.update(references).set({ photo_key: null }).where(eq(references.id, reference.id))
    return reference.photo_key
  })
}
