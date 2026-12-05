"use client"

import { useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import type { Reference } from "@/generated/graphql"
import { inSentence } from "@lumi/shared-contracts/knowledge"
import { DEFAULT_LANGUAGE, type Language } from "@lumi/shared-contracts/language"

import { assertSaved } from "@/lib/utils"
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { LoadingButton, LoadingButtonState } from "@/components/ui/loading-button"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/components/ui/use-toast"
import { useShowsSource, useSourceLabels } from "@/app/admin/components/SourceLabelsProvider"
import AiTranslateButton from "@/app/admin/components/translations/AiTranslateButton"
import EnglishFirstNote from "@/app/admin/components/translations/EnglishFirstNote"
import EnglishReference from "@/app/admin/components/translations/EnglishReference"
import EnglishText from "@/app/admin/components/translations/EnglishText"
import {
  assertTranslationSaved,
  contentValues,
  findTranslation,
  languageLabel,
  untranslatedPlaceholder,
} from "@/app/admin/components/translations/languages"
import LanguageSwitcher from "@/app/admin/components/translations/LanguageSwitcher"
import TranslationNotice from "@/app/admin/components/translations/TranslationNotice"
import { translatableFields, useAiTranslation } from "@/app/admin/components/translations/useAiTranslation"
import { useTranslatableForm } from "@/app/admin/components/translations/useTranslatableForm"
import { assertImageUploads, MediaStorageNotConfiguredError, settleAfterCreate, uploadImage } from "@/app/admin/uploads"

import {
  createReference,
  linkUploadToReferencePhoto,
  removeReferencePhoto,
  updateReference,
  updateReferenceUnlessChanged,
  type ReferenceSaveInput,
} from "../../actions"
import PhotoField from "./PhotoField"
import ProjectsSelect, { type ProjectOption } from "./ProjectsSelect"
import ReferenceApproval from "./ReferenceApproval"
import {
  MAX_TEXT_LENGTH,
  referenceContentFields,
  referenceContentSchema,
  referenceFieldDescriptions,
  referenceRecordKind,
  referenceSchema,
  type ReferenceFormSchema,
} from "./schema"

async function addPhotoToReference(referenceId: string, file: File) {
  return linkUploadToReferencePhoto(await uploadImage(file, "photo"), referenceId)
}

// The reference's linked projects, as the form edits them
const linkedProjectIds = (reference: Reference | undefined) => reference?.projects?.map((project) => project.id) ?? []

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

interface IProps {
  reference?: Reference
  // Projects the reference can be shown on, unpublished ones included
  projects: ProjectOption[]
  // Language the form opens in. New references are created in English
  language?: Language
}

// The form's values in a language: the shared fields, plus the reference's content in that language. The reference is read
// in English, so English takes its own fields
function referenceFormValues(reference: Reference | undefined, language: Language): ReferenceFormSchema {
  const content =
    language === DEFAULT_LANGUAGE
      ? { position: reference?.position || "", text: reference?.text || "" }
      : contentValues(findTranslation(reference?.translations, language), referenceContentFields)

  return {
    ...content,
    name: reference?.name || "",
    company: reference?.company || "",
    linkedin_url: reference?.linkedin_url || "",
    photo: undefined,
    remove_photo: false,
    published: reference?.published ?? false,
    featured: reference?.featured ?? false,
    project_ids: linkedProjectIds(reference),
  }
}

// The values a save sends, without the photo, which is saved on its own
const saveInput = ({ photo: _photo, remove_photo: _removePhoto, ...values }: ReferenceFormSchema): ReferenceSaveInput => values

export default function ReferenceForm({ reference, projects, language: initialLanguage = DEFAULT_LANGUAGE }: IProps) {
  const { toast } = useToast()
  const router = useRouter()
  const projectLabels = useSourceLabels().projects
  // While projects are off, the links are kept but not shown, as the projects list isn't either
  const showsProjects = useShowsSource("projects")

  const startLanguage = reference ? initialLanguage : DEFAULT_LANGUAGE
  // The reference as the form loaded it, so saving fails rather than overwrite changes made since, e.g. by the person quoted
  // through a share link. Kept from the first render: the page's props refresh when the share link changes, the form doesn't
  const loadedUpdatedAt = useRef(reference?.updated_at)
  const valuesFor = useCallback((language: Language) => referenceFormValues(reference, language), [reference])
  const { form, contentLanguage, language, translating } = useTranslatableForm({
    schema: referenceSchema,
    contentSchema: referenceContentSchema,
    initialLanguage: startLanguage,
    valuesFor,
  })
  const aiTranslation = useAiTranslation({
    form,
    language,
    record: referenceRecordKind,
    translations: reference?.translations,
    fieldsIn: (from) => translatableFields<ReferenceFormSchema>(valuesFor(from), referenceFieldDescriptions),
  })

  const photo = form.watch("photo")
  const removePhoto = form.watch("remove_photo")
  const textLength = form.watch("text").length

  async function onSubmit(data: ReferenceFormSchema) {
    try {
      if (reference && translating) {
        // Saves the content in the language being edited, and only that language. Shared fields are sent as the API
        // requires them, which it ignores; featured and the project links are left out
        const input = { ...saveInput(data), featured: undefined, project_ids: undefined }
        assertTranslationSaved(await updateReference(reference.id, input, language), language)
        toast({ title: `${languageLabel(language)} translation of the reference from ${reference.name} saved` })
      } else if (reference) {
        await assertImageUploads([data.photo])
        const fields = {
          ...saveInput(data),
          // Sent only when changed here, so saving other edits doesn't undo a change made elsewhere since the form loaded,
          // e.g. approving through a share link, which publishes it
          published: data.published !== reference.published ? data.published : undefined,
          featured: data.featured !== (reference.featured ?? false) ? data.featured : undefined,
          project_ids: sameIds(data.project_ids, linkedProjectIds(reference)) ? undefined : data.project_ids,
        }
        let saved: boolean | null | undefined
        if (loadedUpdatedAt.current) {
          const result = await updateReferenceUnlessChanged(reference.id, fields, loadedUpdatedAt.current)
          if (result.status === "conflict") {
            throw new Error(
              `The reference from ${reference.name} changed since you opened it, e.g. through its share link, so nothing was saved. Reload the page to see the changes, then make your edits again.`
            )
          }
          saved = result.status === "saved"
          // So retrying after the photo fails doesn't take this save for a change made by someone else
          if (result.status === "saved" && result.updatedAt) loadedUpdatedAt.current = result.updatedAt
        } else {
          saved = await updateReference(reference.id, fields)
        }
        // After the fields, as changing the photo changes the reference too, which would otherwise read as a change made
        // since the form loaded
        const photoSaved = data.photo
          ? await addPhotoToReference(reference.id, data.photo)
          : data.remove_photo && reference.photo_key
            ? await removeReferencePhoto(reference.id)
            : undefined

        assertSaved([saved, photoSaved], `The reference from ${reference.name} couldn't be updated. Check the fields and try again.`)
        toast({ title: `Reference from ${data.name} updated` })
      } else {
        await assertImageUploads([data.photo])
        const referenceId = await createReference(saveInput(data))

        if (referenceId) {
          const photoSaved = await settleAfterCreate(data.photo ? [addPhotoToReference(referenceId, data.photo)] : [])
          toast(
            photoSaved
              ? { title: `Reference from ${data.name} created` }
              : {
                  variant: "destructive",
                  title: `Reference from ${data.name} created`,
                  description: "Its photo couldn't be uploaded. Open it from the list to add the photo again.",
                }
          )
        } else {
          throw new Error("Error creating reference")
        }
      }

      router.replace("/admin/references")
    } catch (e) {
      const err = e as Error
      if (err instanceof MediaStorageNotConfiguredError) {
        form.setValue("photo", undefined)
      }
      toast({
        variant: "destructive",
        title: "Error",
        description: err.message,
      })
    }
  }

  return (
    <Form {...form}>
      {/* The form's own messages explain the problems, rather than the browser's for the URL field */}
      <form noValidate onSubmit={(event) => form.handleSubmit(onSubmit)(event)} className="space-y-8">
        {reference ? (
          <div className="space-y-3">
            <LanguageSwitcher control={contentLanguage} translations={reference.translations}>
              <AiTranslateButton control={aiTranslation} />
            </LanguageSwitcher>
            <TranslationNotice
              language={language}
              translations={reference.translations}
              required={["Position", "Text"]}
              allRequired
              sharedNote={`The photo, name, company, LinkedIn profile, Published, Featured${showsProjects ? ` and linked ${inSentence(projectLabels.plural)}` : ""} are the same in every language; switch to English to change them.`}
            />
          </div>
        ) : (
          <EnglishFirstNote />
        )}
        <PhotoField
          savedKey={reference?.photo_key}
          picked={photo}
          removed={removePhoto}
          disabled={translating}
          // Dirty, so switching language asks before discarding the change
          onPick={(file) => form.setValue("photo", file, { shouldDirty: true })}
          onClearPicked={() => form.setValue("photo", undefined, { shouldDirty: true })}
          onRemovedChange={(removed) => form.setValue("remove_photo", removed, { shouldDirty: true })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="e.g. Jane Doe" disabled={translating} />
                </FormControl>
                <FormDescription>The person quoted</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="position"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Position</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder={untranslatedPlaceholder(language, reference?.position, { required: true, placeholder: "e.g. CTO" })}
                  />
                </FormControl>
                <EnglishText language={language} text={reference?.position} />
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="company"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Company</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="e.g. Acme" disabled={translating} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="linkedin_url"
            render={({ field }) => (
              <FormItem>
                <FormLabel>LinkedIn profile (optional)</FormLabel>
                <FormControl>
                  <Input {...field} type="url" placeholder="https://www.linkedin.com/in/" disabled={translating} />
                </FormControl>
                <FormDescription>Sites can link the person&apos;s name to it</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <FormField
          control={form.control}
          name="text"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Text</FormLabel>
              <FormControl>
                <Textarea {...field} rows={6} placeholder={untranslatedPlaceholder(language, reference?.text, { required: true })} />
              </FormControl>
              <FormDescription>
                The quote, in the person&apos;s words.{" "}
                <span className={textLength > MAX_TEXT_LENGTH ? "text-destructive font-medium" : undefined}>
                  {textLength.toLocaleString("en")} / {MAX_TEXT_LENGTH.toLocaleString("en")} characters
                </span>
              </FormDescription>
              <EnglishReference language={language} text={reference?.text} />
              <FormMessage />
            </FormItem>
          )}
        />
        {reference && (
          <ReferenceApproval referenceId={reference.id} name={reference.name} published={reference.published} approval={reference.approval} />
        )}
        <FormField
          control={form.control}
          name="published"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center space-x-2">
                <FormLabel>Published</FormLabel>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} disabled={translating} />
                </FormControl>
              </div>
              <FormDescription>
                Let sites reading Lumi show this reference. Publish it once the person has agreed to be quoted; approving it through a share link
                publishes it too.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="featured"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center space-x-2">
                <FormLabel>Featured</FormLabel>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} disabled={translating} />
                </FormControl>
              </div>
              <FormDescription>
                Highlight this reference on sites that show a hand-picked few, such as a home page. Only applies while it&apos;s published.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        {showsProjects && (
          <FormField
            control={form.control}
            name="project_ids"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Show in {inSentence(projectLabels.plural)} (optional)</FormLabel>
                <FormControl>
                  <ProjectsSelect value={field.value} onChange={field.onChange} onBlur={field.onBlur} projects={projects} disabled={translating} />
                </FormControl>
                <FormDescription>
                  Sites show this reference on these {inSentence(projectLabels.plural)}&apos; pages, once both are published. Private{" "}
                  {inSentence(projectLabels.plural)} can be linked ahead of publishing them.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        <div className="w-full text-right">
          <LoadingButton
            state={form.formState.isSubmitting ? LoadingButtonState.Loading : LoadingButtonState.Idle}
            type="submit"
            // Saving while the AI translation runs would save the text from before it and drop the translation
            disabled={aiTranslation.pending !== null}
            text={translating ? `Save ${languageLabel(language)} translation` : `${reference ? "Update" : "Create"} reference`}
            loadingText={translating ? "Saving..." : `${reference ? "Updating" : "Creating"}...`}
          />
        </div>
      </form>
    </Form>
  )
}
