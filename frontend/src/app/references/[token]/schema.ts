import { z } from "zod"

import { referencePersonFields } from "@/app/admin/references/components/form/schema"

// What the person quoted edits through a share link, with the admin form's rules. Their photo is saved on its own
export const sharedReferenceInputSchema = z.object(referencePersonFields("Quote"))

export type SharedReferenceFormInput = z.infer<typeof sharedReferenceInputSchema>

export const sharedReferenceFormSchema = sharedReferenceInputSchema.extend({
  // A newly picked photo, uploaded when saving or approving
  photo: z.instanceof(File).optional(),
  // The saved photo is to be removed when saving or approving
  remove_photo: z.boolean(),
})

export type SharedReferenceFormSchema = z.infer<typeof sharedReferenceFormSchema>
