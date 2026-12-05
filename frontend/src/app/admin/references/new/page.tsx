import { Metadata } from "next"

import CrumbsSetter from "../../components/Breadcrumbs/CrumbsSetter"
import ReferenceForm from "../components/form/ReferenceForm"
import { getProjectOptions } from "../projectOptions"

export const metadata: Metadata = { title: "New reference" }

export default async function NewReferencePage() {
  const projects = await getProjectOptions()

  return (
    <>
      <CrumbsSetter
        crumbs={[{ label: "Dashboard", href: "/admin" }, { label: "References", href: "/admin/references" }, { label: "New reference" }]}
      />

      <h1 className="mb-5 border-b border-slate-200 text-2xl font-semibold">New reference</h1>
      <ReferenceForm projects={projects} />
    </>
  )
}
