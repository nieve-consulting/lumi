"use server"

import { revalidatePath } from "next/cache"
import type {
  Mutation,
  MutationCreateReferenceArgs,
  MutationCreateReferenceShareLinkArgs,
  MutationDeleteReferenceArgs,
  MutationLinkUploadToReferencePhotoArgs,
  MutationRemoveReferencePhotoArgs,
  MutationRevokeReferenceShareLinkArgs,
  MutationUpdateReferenceArgs,
  Query,
  QueryReferenceArgs,
  ReferenceApproval,
  ReferenceInput,
} from "@/generated/graphql"
import { gql } from "@apollo/client"
import { CombinedGraphQLErrors } from "@apollo/client/errors"
import type { Language } from "@lumi/shared-contracts/language"

import { getAdminClient } from "@/lib/adminApiClient"

import type { ReferenceFormSchema } from "./components/form/schema"

// A reference as a save sends it. Featured and the project links are left out to keep the saved values, e.g. outside
// English, where the API ignores the shared fields
export type ReferenceSaveInput = Omit<ReferenceFormSchema, "photo" | "remove_photo" | "published" | "featured" | "project_ids"> & {
  published?: boolean
  featured?: boolean
  project_ids?: string[]
}

// The API's input: without a LinkedIn profile, the reference has none
const toInput = ({ name, position, company, text, linkedin_url, published, featured, project_ids }: ReferenceSaveInput): ReferenceInput => ({
  name,
  position,
  company,
  text,
  linkedin_url: linkedin_url.trim() || null,
  published,
  featured,
  project_ids,
})

export async function createReference(reference: ReferenceSaveInput) {
  const client = await getAdminClient()

  const { data } = await client.mutate<Mutation, MutationCreateReferenceArgs>({
    mutation: gql`
      mutation ($input: ReferenceInput!) {
        createReference(input: $input)
      }
    `,
    variables: {
      input: toInput(reference),
    },
  })

  revalidatePath("/admin/references", "layout")
  return data?.createReference
}

// Saves the reference's content in the language (English by default), leaving other languages as they are. Only English
// saves the shared fields and project links; the API requires the shared fields in every language but ignores them outside
// English
export async function updateReference(id: string, reference: ReferenceSaveInput, language?: Language) {
  const client = await getAdminClient()

  const { data } = await client.mutate<Mutation, MutationUpdateReferenceArgs>({
    mutation: gql`
      mutation ($id: ID!, $input: ReferenceInput!, $language: String) {
        updateReference(id: $id, input: $input, language: $language)
      }
    `,
    variables: {
      id,
      language,
      input: toInput(reference),
    },
  })

  revalidatePath("/admin/references", "layout")
  return data?.updateReference
}

export type UpdateReferenceUnlessChangedResult = { status: "saved"; updatedAt?: string } | { status: "failed" | "conflict" }

// Saves the reference in English, as updateReference does, unless it changed since its updated_at was expectedUpdatedAt,
// e.g. the person quoted saved or approved it through a share link: "conflict", and nothing is saved. Once saved, answers
// with the new updated_at, for a retry of the rest of the form's save (the photo) to expect. A server action's thrown
// message doesn't reach the browser in production, so the conflict is an answer
export async function updateReferenceUnlessChanged(
  id: string,
  reference: ReferenceSaveInput,
  expectedUpdatedAt: string
): Promise<UpdateReferenceUnlessChangedResult> {
  const client = await getAdminClient()

  let saved
  try {
    const { data } = await client.mutate<Mutation, MutationUpdateReferenceArgs>({
      mutation: gql`
        mutation ($id: ID!, $input: ReferenceInput!, $expectedUpdatedAt: String) {
          updateReference(id: $id, input: $input, expectedUpdatedAt: $expectedUpdatedAt)
        }
      `,
      variables: { id, input: toInput(reference), expectedUpdatedAt },
    })
    saved = data?.updateReference
  } catch (error) {
    if (CombinedGraphQLErrors.is(error) && error.errors.some(({ extensions }) => extensions?.code === "CONFLICT")) return { status: "conflict" }
    throw error
  }
  revalidatePath("/admin/references", "layout")
  if (!saved) return { status: "failed" }

  const updatedAt = await client
    .query<Query, QueryReferenceArgs>({
      query: gql`
        query ($id: ID!) {
          reference(id: $id, includeUnpublished: true) {
            id
            updated_at
          }
        }
      `,
      variables: { id },
      fetchPolicy: "no-cache",
    })
    .then(({ data }) => data?.reference?.updated_at ?? undefined)
    .catch(() => undefined)
  return { status: "saved", updatedAt }
}

export async function deleteReference(id: string) {
  const client = await getAdminClient()

  const { data } = await client.mutate<Mutation, MutationDeleteReferenceArgs>({
    mutation: gql`
      mutation ($id: ID!) {
        deleteReference(id: $id)
      }
    `,
    variables: {
      id,
    },
  })

  revalidatePath("/admin/references", "layout")
  return data?.deleteReference
}

export async function linkUploadToReferencePhoto(key: string, referenceId: string) {
  const client = await getAdminClient()

  const { data } = await client.mutate<Mutation, MutationLinkUploadToReferencePhotoArgs>({
    mutation: gql`
      mutation ($key: ID!, $referenceId: ID!) {
        linkUploadToReferencePhoto(key: $key, referenceId: $referenceId)
      }
    `,
    variables: {
      key,
      referenceId,
    },
  })

  revalidatePath("/admin/references", "layout")
  return data?.linkUploadToReferencePhoto
}

// Removes the reference's photo and deletes the uploaded file
export async function removeReferencePhoto(referenceId: string) {
  const client = await getAdminClient()

  const { data } = await client.mutate<Mutation, MutationRemoveReferencePhotoArgs>({
    mutation: gql`
      mutation ($referenceId: ID!) {
        removeReferencePhoto(referenceId: $referenceId)
      }
    `,
    variables: {
      referenceId,
    },
  })

  revalidatePath("/admin/references", "layout")
  return data?.removeReferencePhoto
}

// Share links let the person quoted review, edit and approve their reference (/references/<token>). A server action's thrown
// message doesn't reach the browser in production, so failures are answers

// Where the reference stands now, read after changing its link so the admin form shows what the person may have done
// meanwhile, e.g. approved it just before the link was revoked. Undefined if it can't be read
export type ReferenceApprovalState = { published: boolean; approval: ReferenceApproval }

async function readApprovalState(client: Awaited<ReturnType<typeof getAdminClient>>, referenceId: string) {
  return client
    .query<Query, QueryReferenceArgs>({
      query: gql`
        query ($id: ID!) {
          reference(id: $id, includeUnpublished: true) {
            id
            published
            approval {
              status
              approved_at
              edited_after_approval
              link_created_at
              link_approved
              link_token
            }
          }
        }
      `,
      variables: { id: referenceId },
      fetchPolicy: "no-cache",
    })
    .then(({ data }): ReferenceApprovalState | undefined =>
      data?.reference ? { published: data.reference.published, approval: data.reference.approval } : undefined
    )
    .catch((error: Error) => {
      console.error("Reading a reference's approval failed", error.message)
      return undefined
    })
}

export type CreateReferenceShareLinkResult =
  { ok: true; token: string; createdAt: string; state?: ReferenceApprovalState } | { ok: false; error: string }

// Creates a share link, which stops the reference's earlier link working
export async function createReferenceShareLink(referenceId: string): Promise<CreateReferenceShareLinkResult> {
  const client = await getAdminClient()

  let link
  try {
    const { data } = await client.mutate<Mutation, MutationCreateReferenceShareLinkArgs>({
      mutation: gql`
        mutation ($referenceId: ID!) {
          createReferenceShareLink(referenceId: $referenceId) {
            token
            created_at
          }
        }
      `,
      variables: { referenceId },
      fetchPolicy: "no-cache",
    })
    link = data?.createReferenceShareLink
    if (!link) throw new Error("The API answered without data")
  } catch (error) {
    console.error("Creating a reference share link failed", (error as Error).message)
    return { ok: false, error: "The link couldn't be created. Try again in a moment." }
  }

  revalidatePath("/admin/references", "layout")
  return { ok: true, token: link.token, createdAt: link.created_at, state: await readApprovalState(client, referenceId) }
}

export type RevokeReferenceShareLinkResult = { ok: true; state?: ReferenceApprovalState } | { ok: false; error: string }

// Revokes the reference's share link, so opening it says it's no longer valid
export async function revokeReferenceShareLink(referenceId: string): Promise<RevokeReferenceShareLinkResult> {
  const client = await getAdminClient()

  try {
    // False when there was no link, e.g. another admin revoked it: either way there is none now
    await client.mutate<Mutation, MutationRevokeReferenceShareLinkArgs>({
      mutation: gql`
        mutation ($referenceId: ID!) {
          revokeReferenceShareLink(referenceId: $referenceId)
        }
      `,
      variables: { referenceId },
      fetchPolicy: "no-cache",
    })
  } catch (error) {
    console.error("Revoking a reference share link failed", (error as Error).message)
    return { ok: false, error: "The link couldn't be revoked. Try again in a moment." }
  }

  revalidatePath("/admin/references", "layout")
  return { ok: true, state: await readApprovalState(client, referenceId) }
}
