import "server-only"

import type { Query } from "@/generated/graphql"
import { gql } from "@apollo/client"

import { getAdminClient } from "@/lib/adminApiClient"

import type { ProjectOption } from "./components/form/ProjectsSelect"

// The projects a reference can be shown on, unpublished ones included, as the team may link a reference before publishing
// the project. Sorted by name, for the form's list
export async function getProjectOptions(): Promise<ProjectOption[]> {
  const client = await getAdminClient()

  const { data } = await client.query<Query>({
    query: gql`
      query {
        projects(includeUnpublished: true) {
          id
          name
          published
        }
      }
    `,
  })

  return (data?.projects ?? [])
    .flatMap((project) => (project ? [{ id: project.id, name: project.name, published: project.published }] : []))
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
}
