import { Metadata } from "next"
import Link from "next/link"
import type { Query, Reference } from "@/generated/graphql"
import { gql } from "@apollo/client"
import { CirclePlus } from "lucide-react"

import { getAdminClient } from "@/lib/adminApiClient"
import { Button } from "@/components/ui/button"

import CrumbsSetter from "../components/Breadcrumbs/CrumbsSetter"
import { DataTable } from "./components/table/DataTable"

export const metadata: Metadata = { title: "References" }

async function getReferences() {
  const client = await getAdminClient()

  const { data } = await client.query<Query>({
    query: gql`
      query {
        references(includeUnpublished: true) {
          id
          name
          company
          position
          text
          photo_key
          published
          featured
          approval {
            status
            approved_at
            edited_after_approval
          }
          projects(includeUnpublished: true) {
            id
            name
            published
          }
          translations {
            language
            outdated
            draft
          }
        }
      }
    `,
  })

  return (data?.references || []) as Reference[]
}

export default async function ReferencesPage() {
  const references = await getReferences()

  return (
    <>
      <CrumbsSetter crumbs={[{ label: "Dashboard", href: "/admin" }, { label: "References" }]} />

      <div className="mb-10 flex justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">References</h1>
          <p className="mt-1 text-sm text-slate-500">
            Quotes from clients and people you&apos;ve worked with, for sites reading Lumi to show. The chatbot doesn&apos;t use them.
          </p>
        </div>
        <Button asChild>
          <Link href="/admin/references/new">
            <CirclePlus className="mr-2" />
            New reference
          </Link>
        </Button>
      </div>

      <DataTable data={references} />
    </>
  )
}
