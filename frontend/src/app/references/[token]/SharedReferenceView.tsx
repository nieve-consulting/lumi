"use client"

import { useEffect, useRef, useState } from "react"
import type { SharedReference } from "@/generated/graphql"
import { zodResolver } from "@hookform/resolvers/zod"
import { MAX_SHARED_PHOTO_BYTES } from "@lumi/shared-contracts/media"
import { CircleCheck } from "lucide-react"
import { DateTime } from "luxon"
import { useForm, useWatch } from "react-hook-form"

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { LoadingButton, LoadingButtonState } from "@/components/ui/loading-button"
import { Textarea } from "@/components/ui/textarea"
import PhotoField from "@/app/admin/references/components/form/PhotoField"
import { MAX_TEXT_LENGTH } from "@/app/admin/references/components/form/schema"
import { useLeaveWarning } from "@/app/admin/settings/components/useLeaveWarning"

import {
  approveSharedReference,
  createSharedReferenceUpload,
  linkSharedReferencePhoto,
  removeSharedReferencePhoto,
  saveSharedReference,
  type SharedReferenceFailure,
  type SharedReferenceResult,
} from "./actions"
import InvalidLink from "./InvalidLink"
import ReferencePreview from "./ReferencePreview"
import { sharedReferenceFormSchema, type SharedReferenceFormSchema } from "./schema"

// In UTC, so the server's render and the browser's agree
const formatDate = (iso: string) => DateTime.fromISO(iso, { zone: "utc" }).setLocale("en").toFormat("d LLLL yyyy")

const formValues = (reference: SharedReference): SharedReferenceFormSchema => ({
  name: reference.name,
  position: reference.position,
  company: reference.company,
  text: reference.text,
  linkedin_url: reference.linkedin_url ?? "",
  photo: undefined,
  remove_photo: false,
})

const UNREACHABLE: SharedReferenceFailure = {
  ok: false,
  reason: "failed",
  message: "Your changes couldn't be sent. Check your connection and try again.",
}

interface IProps {
  token: string
  initialReference: SharedReference
  businessName: string
  // Where to reach the business, e.g. to change an approved reference
  contact?: string
}

// The person quoted reviews their reference through a share link: they edit it with a live preview, save without approving,
// and approve it, which publishes it. An approved link only shows the reference
export default function SharedReferenceView({ token, initialReference, businessName, contact }: IProps) {
  const [reference, setReference] = useState(initialReference)
  const [invalid, setInvalid] = useState(false)
  // How the page came to show the approved reference: approved just now, or already approved elsewhere, e.g. in another tab
  const [approvedHere, setApprovedHere] = useState<"now" | "earlier">()

  if (invalid) return <InvalidLink businessName={businessName} />
  if (reference.approved) return <ApprovedReference reference={reference} businessName={businessName} contact={contact} approvedHere={approvedHere} />

  return (
    <ReviewForm
      token={token}
      reference={reference}
      businessName={businessName}
      onReference={setReference}
      onInvalid={() => setInvalid(true)}
      onApproved={(approved, how) => {
        setApprovedHere(how)
        setReference(approved)
      }}
    />
  )
}

interface ReviewFormProps {
  token: string
  reference: SharedReference
  businessName: string
  onReference: (reference: SharedReference) => void
  onInvalid: () => void
  onApproved: (reference: SharedReference, how: "now" | "earlier") => void
}

function ReviewForm({ token, reference, businessName, onReference, onInvalid, onApproved }: ReviewFormProps) {
  const form = useForm<SharedReferenceFormSchema>({ resolver: zodResolver(sharedReferenceFormSchema), defaultValues: formValues(reference) })
  const [pending, setPending] = useState<"save" | "approve">()
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState<{ kind: "saved" | "error"; text: string }>()
  // The picked photo's preview, for the reference preview. It shows only while that file is still the picked one
  const [pickedPreview, setPickedPreview] = useState<{ file: File; src: string }>()
  // Set as soon as a save starts, so a second click before the buttons disable saves nothing twice
  const saving = useRef(false)

  const [name, position, company, text, linkedinUrl, photo, removePhoto] = useWatch({
    control: form.control,
    name: ["name", "position", "company", "text", "linkedin_url", "photo", "remove_photo"],
  })
  const values = { name, position, company, text, linkedin_url: linkedinUrl, photo, remove_photo: removePhoto }
  const pickedSrc = values.photo && pickedPreview?.file === values.photo ? pickedPreview.src : undefined
  const photoSrc = pickedSrc ?? (values.remove_photo ? undefined : reference.photo_url)
  const owner = businessName || "The team"

  useLeaveWarning(form.formState.isDirty && !pending, "Leave this page? Your unsaved changes will be lost.")

  function pickPhoto(file: File) {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === "string") setPickedPreview({ file, src: reader.result })
    }
    reader.readAsDataURL(file)
    form.setValue("photo", file, { shouldDirty: true })
  }

  // Saves a picked photo, or removes the saved one, before the other fields, so approving includes it. Undefined when the
  // photo didn't change
  async function savePhoto(data: SharedReferenceFormSchema): Promise<SharedReferenceResult | undefined> {
    if (data.photo) {
      const upload = await createSharedReferenceUpload(token, data.photo.type)
      if (!upload.ok) {
        if (upload.reason !== "mediaStorageNotConfigured") return upload
        form.setValue("photo", undefined)
        return { ok: false, reason: "failed", message: `${upload.message} Try again to save your other changes.` }
      }
      // A storage the browser can't reach, or that refuses the request, fails the fetch itself
      const response = await fetch(upload.signedUrl, { method: "PUT", body: data.photo }).catch(() => undefined)
      if (!response?.ok) return { ok: false, reason: "failed", message: "Your photo couldn't be uploaded, so nothing was saved. Try again." }
      return linkSharedReferencePhoto(token, upload.key)
    }
    if (data.remove_photo && reference.photo_url) return removeSharedReferencePhoto(token)
    return undefined
  }

  // Answers a refusal: an invalid link shows only that, an approved one the reference as it is now. photoSaved: the photo was
  // saved before the other fields failed, so the message mustn't say nothing was
  function refused(failure: SharedReferenceFailure, photoSaved = false) {
    if (failure.reason === "invalid") onInvalid()
    else if (failure.reason === "approved") {
      if (failure.reference) onApproved(failure.reference, "earlier")
      else onInvalid()
    } else if (photoSaved && failure.reason === "failed") {
      setMessage({ kind: "error", text: "Your photo was saved, but your other changes weren't. Try again in a moment." })
    } else setMessage({ kind: "error", text: failure.message })
  }

  async function persist(data: SharedReferenceFormSchema, approve: boolean) {
    if (saving.current) return
    saving.current = true
    setPending(approve ? "approve" : "save")
    setMessage(undefined)
    let photoSaved = false
    try {
      const photo = await savePhoto(data)
      if (photo && !photo.ok) {
        if (!("photoSaved" in photo && photo.photoSaved)) return refused(photo)
        // Saved, though the reference couldn't be read again: not picked or removed any more, so trying again doesn't
        // save it twice
        if (data.remove_photo && !data.photo) onReference({ ...reference, photo_url: null })
        form.setValue("photo", undefined)
        form.setValue("remove_photo", false)
        return refused(photo, true)
      }
      if (photo) {
        // Saved: the form keeps the other edits until they are
        onReference(photo.reference)
        form.setValue("photo", undefined)
        form.setValue("remove_photo", false)
        photoSaved = true
      }

      const { photo: _photo, remove_photo: _removePhoto, ...input } = data
      const result = await (approve ? approveSharedReference(token, input) : saveSharedReference(token, input))
      if (!result.ok) return refused(result, photoSaved)

      if (approve) {
        onApproved(result.reference, "now")
        return
      }
      onReference(result.reference)
      form.reset(formValues(result.reference))
      setMessage({ kind: "saved", text: "Changes saved. Come back to this link any time to approve." })
    } catch (error) {
      console.error("Saving the reference failed", error)
      refused(UNREACHABLE, photoSaved)
    } finally {
      saving.current = false
      setPending(undefined)
      setConfirming(false)
    }
  }

  const busy = pending !== undefined

  return (
    <div className="space-y-8">
      <div className="max-w-2xl space-y-2">
        <h1 className="text-3xl font-semibold">Review your reference</h1>
        <p className="text-slate-600">
          {owner} would like to quote you. Check the preview, correct anything you like and approve it when you&apos;re happy. You can save your
          changes and come back to this link later.
        </p>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-2">
        <section aria-labelledby="preview-heading" className="space-y-3 lg:sticky lg:top-6 lg:order-2">
          <div>
            <h2 id="preview-heading" className="text-lg font-semibold">
              Preview
            </h2>
            <p className="text-sm text-slate-600">How your reference reads. Websites show it in their own design.</p>
          </div>
          <ReferencePreview
            name={values.name}
            position={values.position}
            company={values.company}
            text={values.text}
            linkedinUrl={values.linkedin_url}
            photoSrc={photoSrc}
          />
        </section>

        <Form {...form}>
          {/* The form's own messages explain the problems, rather than the browser's for the URL field */}
          <form
            noValidate
            onSubmit={(event) => form.handleSubmit((data) => persist(data, false))(event)}
            className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            aria-label="Your reference"
          >
            {reference.photo_upload_available && (
              <PhotoField
                savedUrl={reference.photo_url}
                defaultHint="A square photo of you works best."
                maxBytes={MAX_SHARED_PHOTO_BYTES}
                picked={values.photo}
                removed={values.remove_photo}
                disabled={busy}
                onPick={pickPhoto}
                onClearPicked={() => form.setValue("photo", undefined, { shouldDirty: true })}
                onRemovedChange={(removed) => form.setValue("remove_photo", removed, { shouldDirty: true })}
              />
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name</FormLabel>
                    <FormControl>
                      <Input {...field} autoComplete="name" disabled={busy} />
                    </FormControl>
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
                      <Input {...field} autoComplete="organization-title" placeholder="e.g. CTO" disabled={busy} />
                    </FormControl>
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
                      <Input {...field} autoComplete="organization" disabled={busy} />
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
                      <Input {...field} type="url" placeholder="https://www.linkedin.com/in/" disabled={busy} />
                    </FormControl>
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
                  <FormLabel>Quote</FormLabel>
                  <FormControl>
                    <Textarea {...field} rows={7} disabled={busy} />
                  </FormControl>
                  <FormDescription>
                    In your own words.{" "}
                    <span className={values.text.length > MAX_TEXT_LENGTH ? "text-destructive font-medium" : undefined}>
                      {values.text.length.toLocaleString("en")} / {MAX_TEXT_LENGTH.toLocaleString("en")} characters
                    </span>
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="space-y-3 border-t border-slate-200 pt-6">
              <div className="flex flex-wrap justify-end gap-3">
                <LoadingButton
                  type="submit"
                  variant="outline"
                  state={pending === "save" ? LoadingButtonState.Loading : LoadingButtonState.Idle}
                  disabled={busy}
                  text="Save changes"
                  loadingText="Saving..."
                />
                <Button
                  type="button"
                  disabled={busy}
                  // Checks the fields first, so the confirmation only opens for a reference that can be approved
                  onClick={form.handleSubmit(() => setConfirming(true))}
                >
                  Approve and publish…
                </Button>
              </div>
              <div aria-live="polite">
                {/* Until the next edit, so it doesn't vouch for unsaved changes */}
                {message?.kind === "saved" && !form.formState.isDirty && (
                  <p className="flex items-center justify-end gap-2 text-sm font-medium text-green-700">
                    <CircleCheck aria-hidden className="size-4" />
                    {message.text}
                  </p>
                )}
              </div>
              {message?.kind === "error" && (
                <p role="alert" className="text-destructive text-right text-sm font-medium">
                  {message.text}
                </p>
              )}
            </div>
          </form>
        </Form>
      </div>

      <AlertDialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve and publish your reference?</AlertDialogTitle>
            <AlertDialogDescription>
              {owner} will be able to show it publicly, exactly as previewed, with your current changes. You can&apos;t change it through this link
              afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <LoadingButton
              type="button"
              state={pending === "approve" ? LoadingButtonState.Loading : LoadingButtonState.Idle}
              text="Approve and publish"
              loadingText="Approving..."
              onClick={(event) => form.handleSubmit((data) => persist(data, true))(event)}
            />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

interface ApprovedProps {
  reference: SharedReference
  businessName: string
  contact?: string
  approvedHere?: "now" | "earlier"
}

// The approved reference, read-only: the link accepts no more changes
function ApprovedReference({ reference, businessName, contact, approvedHere }: ApprovedProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  const owner = businessName || "the team"

  // Approving replaces the form, so the focus moves to the confirmation rather than the top of the page
  useEffect(() => {
    if (approvedHere) heading.current?.focus()
  }, [approvedHere])

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div className="rounded-xl border border-green-200 bg-green-50 p-6">
        <h1 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-2xl font-semibold text-green-900 outline-none">
          <CircleCheck aria-hidden className="size-7 shrink-0" />
          {approvedHere === "now" ? "Thank you, your reference is approved" : "Your reference is approved"}
        </h1>
        <p className="mt-2 text-green-900">
          {approvedHere === "earlier" && "It was already approved, so this link no longer accepts changes. "}
          {reference.approved_at && `Approved on ${formatDate(reference.approved_at)}. `}
          {reference.edited_since_approval
            ? `${businessName || "The team"} has changed it since you approved it, so it now reads as below rather than as you approved it. To ask about the changes or change it,`
            : `${businessName || "The team"} can now show it publicly as below. To change it,`}{" "}
          {contact ? (
            <a href={contact} className="underline">
              contact {owner}
            </a>
          ) : (
            `contact ${owner}`
          )}
          .
        </p>
      </div>
      <ReferencePreview
        name={reference.name}
        position={reference.position}
        company={reference.company}
        text={reference.text}
        linkedinUrl={reference.linkedin_url ?? ""}
        photoSrc={reference.photo_url}
      />
    </div>
  )
}
