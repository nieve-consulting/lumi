import { Reference } from "@/generated/graphql"
import type { Language } from "@lumi/shared-contracts/language"

// Without its projects, which the projects module resolves (Reference.projects)
export type ReferenceMapper = Omit<Reference, "projects"> & {
  // Language the query requested, which the reference's projects are read in (see ProjectMapper)
  requested_language: Language
}
