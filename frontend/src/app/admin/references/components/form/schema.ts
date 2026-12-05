import { z } from "zod"

import type { FieldDescription } from "@/app/admin/components/translations/languages"

// The API's limits: names and the LinkedIn address up to 256 characters, the quote up to 2,000 and up to 50 linked projects
const MAX_NAME_LENGTH = 256
export const MAX_TEXT_LENGTH = 2000
export const MAX_PROJECTS = 50

// A LinkedIn address as the API takes it: an http(s) address, or empty for none. A refinement rather than a union, so the
// message names the problem instead of zod's "Invalid input"
const httpUrl = z.url({ protocol: /^https?$/ })

const requiredName = (label: string) =>
  z
    .string()
    .trim()
    .min(1, { message: `${label} is required` })
    .max(MAX_NAME_LENGTH, { message: `Use at most ${MAX_NAME_LENGTH} characters` })

// The fields about the person quoted and their quote, which the admin form and the share link page (/references/[token])
// both edit with the same rules. textLabel names the quote in the messages
export const referencePersonFields = (textLabel = "Text") => ({
  name: requiredName("Name"),
  position: requiredName("Position"),
  company: requiredName("Company"),
  text: z
    .string()
    .trim()
    .min(1, { message: `${textLabel} is required` })
    .max(MAX_TEXT_LENGTH, { message: `Use at most ${MAX_TEXT_LENGTH.toLocaleString("en")} characters` }),
  linkedin_url: z
    .string()
    .trim()
    .max(MAX_NAME_LENGTH, { message: `Use at most ${MAX_NAME_LENGTH} characters` })
    .refine((value) => value === "" || httpUrl.safeParse(value).success, {
      message: "Enter a full web address, e.g. https://www.linkedin.com/in/name",
    }),
})

export const referenceSchema = z.object({
  ...referencePersonFields(),
  // A newly picked photo, uploaded when saving
  photo: z.instanceof(File).optional(),
  // The saved photo is to be removed when saving
  remove_photo: z.boolean(),
  published: z.boolean(),
  featured: z.boolean(),
  project_ids: z.array(z.string()).max(MAX_PROJECTS, { message: `Link at most ${MAX_PROJECTS} projects` }),
})

export type ReferenceFormSchema = z.infer<typeof referenceSchema>

// Fields with content per language (ReferenceTranslation); the others are shared by every language and edited in English.
// Both are required in every language, as the API requires them, so none can be left untranslated
export const referenceContentFields = ["position", "text"] as const

// The kind of record, and its content fields, as the AI translation describes them to the model
export const referenceRecordKind = "client reference"
export const referenceFieldDescriptions = {
  position: { label: "Position of the person quoted" },
  text: { label: "Quote, in the person's words" },
} satisfies Record<(typeof referenceContentFields)[number], FieldDescription>

// What a translation validates: the content, as the shared fields are read-only outside English (useTranslationResolver)
export const referenceContentSchema = referenceSchema.pick({ position: true, text: true })
