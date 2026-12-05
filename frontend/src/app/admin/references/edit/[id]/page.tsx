import type { Metadata } from "next"
import type { Query, QueryReferenceArgs, Reference } from "@/generated/graphql"
import { gql } from "@apollo/client"

import { getAdminClient } from "@/lib/adminApiClient"
import { LANGUAGE_PARAM, parseLanguage, type LanguageSearchParams } from "@/app/admin/components/translations/languages"

import CrumbsSetter from "../../../components/Breadcrumbs/CrumbsSetter"
import ReferenceForm from "../../components/form/ReferenceForm"
import { getProjectOptions } from "../../projectOptions"

interface IProps {
  params: Promise<{ id: string }>
  // ?language= opens the form in that language, English by default
  searchParams: LanguageSearchParams
}

export async function generateMetadata({ params }: IProps): Promise<Metadata> {
  const { id } = await params
  const reference = await getReference(id)

  return {
    title: `Edit reference from ${reference.name}`,
  }
}

async function getReference(id: string): Promise<Reference> {
  const client = await getAdminClient()

  const { data } = await client.query<Query, QueryReferenceArgs>({
    query: gql`
      query ($id: ID!) {
        reference(id: $id, includeUnpublished: true) {
          id
          name
          position
          company
          text
          linkedin_url
          photo_key
          published
          featured
          updated_at
          approval {
            status
            approved_at
            edited_after_approval
            link_created_at
            link_approved
            link_token
          }
          projects(includeUnpublished: true) {
            id
            name
            published
          }
          translations {
            language
            position
            text
            updated_at
            outdated
            draft
          }
        }
      }
    `,
    variables: { id },
  })

  return data?.reference as Reference
}

export default async function EditReferencePage({ params, searchParams }: IProps) {
  const { id } = await params
  const language = parseLanguage((await searchParams)[LANGUAGE_PARAM])
  const [reference, projects] = await Promise.all([getReference(id), getProjectOptions()])

  return (
    <>
      <CrumbsSetter
        crumbs={[{ label: "Dashboard", href: "/admin" }, { label: "References", href: "/admin/references" }, { label: reference.name }]}
      />
      <h1 className="mb-5 border-b border-slate-200 text-2xl font-semibold">Edit reference from {reference.name}</h1>

      <ReferenceForm reference={reference} projects={projects} language={language} />
    </>
  )
}
