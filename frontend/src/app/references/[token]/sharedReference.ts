import "server-only"

import type { Query, QuerySharedReferenceArgs, SharedReference } from "@/generated/graphql"
import { gql } from "@apollo/client"

import { getClient } from "@/lib/apiClient"

// A reference as the person quoted reviews it through a share link (/references/<token>). The token is the only thing that
// authorizes the page and its server actions, which call the API with the web app's own key

export const SHARED_REFERENCE_FIELDS = gql`
  fragment SharedReferenceFields on SharedReference {
    name
    position
    company
    text
    linkedin_url
    photo_url
    approved
    approved_at
    edited_since_approval
    photo_upload_available
  }
`

// Tokens are 32 random bytes in base64url (43 characters). Anything else can't be one, so it isn't sent to the API
export const isShareToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token)

// The reference the link opens, or null for a token that is unknown, revoked or malformed
export async function fetchSharedReference(token: string): Promise<SharedReference | null> {
  if (!isShareToken(token)) return null
  const { data } = await getClient().query<Query, QuerySharedReferenceArgs>({
    query: gql`
      ${SHARED_REFERENCE_FIELDS}
      query SharedReference($token: String!) {
        sharedReference(token: $token) {
          ...SharedReferenceFields
        }
      }
    `,
    variables: { token },
    fetchPolicy: "no-cache",
  })
  return data?.sharedReference ?? null
}
