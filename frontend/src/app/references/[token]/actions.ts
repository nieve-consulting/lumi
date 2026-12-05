"use server"

import { headers } from "next/headers"
import type {
  Mutation,
  MutationApproveSharedReferenceArgs,
  MutationCreateSharedReferenceUploadArgs,
  MutationLinkUploadToSharedReferencePhotoArgs,
  MutationRemoveSharedReferencePhotoArgs,
  MutationSaveSharedReferenceArgs,
  SharedReference,
  SharedReferenceInput,
} from "@/generated/graphql"
import { gql } from "@apollo/client"
import { CombinedGraphQLErrors } from "@apollo/client/errors"
import { isUploadImageType } from "@lumi/shared-contracts/media"

import { clientAddress, createAddressRateLimit } from "@/lib/addressRateLimit"
import { getClient } from "@/lib/apiClient"
import { isMediaStorageNotConfigured } from "@/lib/mediaStorage"

import { sharedReferenceInputSchema, type SharedReferenceFormInput } from "./schema"
import { fetchSharedReference, isShareToken, SHARED_REFERENCE_FIELDS } from "./sharedReference"

// The share link page's saves, for anyone holding the link: no admin session, only the token, which the API checks on every
// call. A thrown message doesn't reach the browser in production, so each refusal is an answer the page can explain

export type SharedReferenceFailure =
  // The link is unknown or was revoked: the page says so and shows nothing else
  | { ok: false; reason: "invalid" }
  // The link was already approved, so it only shows the reference, as it is now
  | { ok: false; reason: "approved"; reference?: SharedReference }
  // photoSaved: the photo was saved, but the reference couldn't be read afterwards
  | { ok: false; reason: "input" | "rateLimited" | "failed"; message: string; photoSaved?: boolean }

export type SharedReferenceResult = { ok: true; reference: SharedReference } | SharedReferenceFailure

export type SharedUploadResult =
  { ok: true; key: string; signedUrl: string } | { ok: false; reason: "mediaStorageNotConfigured"; message: string } | SharedReferenceFailure

// Per client address. Saving a new photo takes an upload URL and two edits (linking it, then saving the fields)
const editLimit = createAddressRateLimit(20, 60)
const uploadLimit = createAddressRateLimit(10, 60)

const INVALID: SharedReferenceFailure = { ok: false, reason: "invalid" }

// Refuses the call when the client's address has made too many, or undefined to go ahead. Without an address, e.g. in local
// development without the proxy, nothing is counted
async function rateLimited(limit: ReturnType<typeof createAddressRateLimit>): Promise<SharedReferenceFailure | undefined> {
  const address = clientAddress(await headers())
  if (!address) return undefined
  const { allowed, retryAfterSeconds } = limit(address)
  if (allowed) return undefined
  return {
    ok: false,
    reason: "rateLimited",
    message: `Too many attempts. Try again in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"}.`,
  }
}

// The API's refusal as an answer. An approved link answers with the reference as it is now, so the page can show it
async function refusalOf(error: unknown, token: string, action: string): Promise<SharedReferenceFailure> {
  const first = CombinedGraphQLErrors.is(error) ? error.errors[0] : undefined
  const code = first?.extensions?.code
  if (code === "SHARE_LINK_INVALID") return INVALID
  if (code === "SHARE_LINK_APPROVED") {
    const reference = await fetchSharedReference(token).catch(() => null)
    return reference ? { ok: false, reason: "approved", reference } : INVALID
  }
  if (code === "BAD_USER_INPUT" && first?.message) return { ok: false, reason: "input", message: inputMessage(first.message) }
  console.error(`${action} through a share link failed`, typeof code === "string" ? code : (error as Error).message)
  return { ok: false, reason: "failed", message: "Something went wrong and nothing was saved. Try again in a moment." }
}

// The API's validation message without its prefix and field paths ("Invalid input: ✖ Name is required\n  → at name"): the
// first problem, as the form would word it
function inputMessage(message: string) {
  const problem = message
    .replace(/^Invalid input:\s*/, "")
    .split("\n")
    .find((line) => line.trim() && !line.trim().startsWith("→"))
  return problem?.replace(/^\s*✖\s*/, "").trim() || "Check the fields and try again."
}

// The fields as the API takes them, checked with the form's rules: without a LinkedIn profile, the reference has none
function toInput(values: SharedReferenceFormInput): SharedReferenceInput | SharedReferenceFailure {
  const parsed = sharedReferenceInputSchema.safeParse(values)
  if (!parsed.success) return { ok: false, reason: "input", message: parsed.error.issues[0]?.message ?? "Check the fields and try again." }
  const { name, position, company, text, linkedin_url } = parsed.data
  return { name, position, company, text, linkedin_url: linkedin_url || null }
}

const isFailure = (value: object): value is SharedReferenceFailure => "ok" in value && value.ok === false

// Saves the person's edits without approving: the reference stays as published or unpublished as it was
export async function saveSharedReference(token: string, values: SharedReferenceFormInput): Promise<SharedReferenceResult> {
  if (!isShareToken(token)) return INVALID
  const input = toInput(values)
  if (isFailure(input)) return input
  const refused = await rateLimited(editLimit)
  if (refused) return refused

  try {
    const { data } = await getClient().mutate<Mutation, MutationSaveSharedReferenceArgs>({
      mutation: gql`
        ${SHARED_REFERENCE_FIELDS}
        mutation SaveSharedReference($token: String!, $input: SharedReferenceInput!) {
          saveSharedReference(token: $token, input: $input) {
            ...SharedReferenceFields
          }
        }
      `,
      variables: { token, input },
      fetchPolicy: "no-cache",
    })
    if (!data?.saveSharedReference) throw new Error("The API answered without data")
    return { ok: true, reference: data.saveSharedReference }
  } catch (error) {
    return refusalOf(error, token, "Saving a reference")
  }
}

// Saves the person's edits and approves them, which publishes the reference. The link only shows it from then on
export async function approveSharedReference(token: string, values: SharedReferenceFormInput): Promise<SharedReferenceResult> {
  if (!isShareToken(token)) return INVALID
  const input = toInput(values)
  if (isFailure(input)) return input
  const refused = await rateLimited(editLimit)
  if (refused) return refused

  try {
    const { data } = await getClient().mutate<Mutation, MutationApproveSharedReferenceArgs>({
      mutation: gql`
        ${SHARED_REFERENCE_FIELDS}
        mutation ApproveSharedReference($token: String!, $input: SharedReferenceInput!) {
          approveSharedReference(token: $token, input: $input) {
            ...SharedReferenceFields
          }
        }
      `,
      variables: { token, input },
      fetchPolicy: "no-cache",
    })
    if (!data?.approveSharedReference) throw new Error("The API answered without data")
    return { ok: true, reference: data.approveSharedReference }
  } catch (error) {
    return refusalOf(error, token, "Approving a reference")
  }
}

// Where the browser uploads the person's new photo, with the admin uploads' content types and limits
export async function createSharedReferenceUpload(token: string, contentType: string): Promise<SharedUploadResult> {
  if (!isShareToken(token)) return INVALID
  if (typeof contentType !== "string" || !isUploadImageType(contentType)) {
    return { ok: false, reason: "input", message: "Pick a JPEG, PNG, WebP, GIF or AVIF image." }
  }
  const refused = await rateLimited(uploadLimit)
  if (refused) return refused

  try {
    const { data } = await getClient().mutate<Mutation, MutationCreateSharedReferenceUploadArgs>({
      mutation: gql`
        mutation CreateSharedReferenceUpload($token: String!, $contentType: String!) {
          createSharedReferenceUpload(token: $token, contentType: $contentType) {
            key
            signedUrl
          }
        }
      `,
      variables: { token, contentType },
      fetchPolicy: "no-cache",
    })
    const upload = data?.createSharedReferenceUpload
    if (!upload) throw new Error("The API answered without data")
    return { ok: true, key: upload.key, signedUrl: upload.signedUrl }
  } catch (error) {
    if (isMediaStorageNotConfigured(error)) {
      return { ok: false, reason: "mediaStorageNotConfigured", message: "Photos can't be uploaded at the moment, so the new photo was left out." }
    }
    return refusalOf(error, token, "Creating a photo upload for a reference")
  }
}

// Sets the photo to the uploaded file, replacing the earlier one, and answers with the reference as it is now
export async function linkSharedReferencePhoto(token: string, key: string): Promise<SharedReferenceResult> {
  if (!isShareToken(token)) return INVALID
  if (typeof key !== "string" || !key || key.length > 512) return { ok: false, reason: "input", message: "Upload the photo again." }
  const refused = await rateLimited(editLimit)
  if (refused) return refused

  try {
    await getClient().mutate<Mutation, MutationLinkUploadToSharedReferencePhotoArgs>({
      mutation: gql`
        mutation LinkUploadToSharedReferencePhoto($token: String!, $key: ID!) {
          linkUploadToSharedReferencePhoto(token: $token, key: $key)
        }
      `,
      variables: { token, key },
      fetchPolicy: "no-cache",
    })
  } catch (error) {
    return refusalOf(error, token, "Linking a reference photo")
  }
  return currentReference(token, { afterPhotoSave: true })
}

// Removes the photo and answers with the reference as it is now
export async function removeSharedReferencePhoto(token: string): Promise<SharedReferenceResult> {
  if (!isShareToken(token)) return INVALID
  const refused = await rateLimited(editLimit)
  if (refused) return refused

  try {
    await getClient().mutate<Mutation, MutationRemoveSharedReferencePhotoArgs>({
      mutation: gql`
        mutation RemoveSharedReferencePhoto($token: String!) {
          removeSharedReferencePhoto(token: $token)
        }
      `,
      variables: { token },
      fetchPolicy: "no-cache",
    })
  } catch (error) {
    return refusalOf(error, token, "Removing a reference photo")
  }
  return currentReference(token, { afterPhotoSave: true })
}

// The reference as it is now. afterPhotoSave: read once the photo was saved, so a failed read says the photo was
async function currentReference(token: string, { afterPhotoSave = false } = {}): Promise<SharedReferenceResult> {
  try {
    const reference = await fetchSharedReference(token)
    return reference ? { ok: true, reference } : INVALID
  } catch (error) {
    const refusal = await refusalOf(error, token, "Reading a reference")
    return afterPhotoSave && refusal.reason === "failed" ? { ...refusal, photoSaved: true } : refusal
  }
}
