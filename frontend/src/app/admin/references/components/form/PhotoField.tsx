"use client"

import { useRef, useState } from "react"
import { isUploadImageType, UPLOAD_IMAGE_TYPES } from "@lumi/shared-contracts/media"
import { ImageUp, Trash2, Undo2, UserRound } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"

interface IProps {
  // Upload key of the saved photo, if any
  savedKey?: string | null
  // Display URL of the saved photo, for callers that have one rather than its key, e.g. the share link page
  savedUrl?: string | null
  // The hint while no photo is picked or removed
  defaultHint?: string
  // The largest file that can be picked, if limited, e.g. on the share link page
  maxBytes?: number
  // A newly picked photo, uploaded when saving
  picked?: File
  // The saved photo is to be removed when saving
  removed: boolean
  onPick: (file: File) => void
  // Drops the picked photo, leaving the saved one as it is
  onClearPicked: () => void
  // Sets whether the saved photo is removed when saving
  onRemovedChange: (removed: boolean) => void
  // Shows the photo without letting it change, e.g. outside English as it is shared by every language
  disabled?: boolean
}

// The photo of the person quoted: its preview, with buttons to upload or replace it, to go back to the saved one, and to remove
// it. Nothing is saved until the form is
export default function PhotoField({
  savedKey,
  savedUrl,
  defaultHint = "A square photo of the person quoted works best.",
  maxBytes,
  picked,
  removed,
  onPick,
  onClearPicked,
  onRemovedChange,
  disabled = false,
}: IProps) {
  const input = useRef<HTMLInputElement>(null)
  // Takes the focus when the button clicked goes away, so keyboard users aren't sent back to the top of the page
  const uploadButton = useRef<HTMLButtonElement>(null)
  // The picked file's preview, read when it was picked. It shows only while that file is still the picked one, so it goes when
  // the form drops it, e.g. when switching language or removing it
  const [preview, setPreview] = useState<{ file: File; src: string }>()
  const [error, setError] = useState<string>()
  const pickedSrc = picked && preview?.file === picked ? preview.src : undefined

  const hasSaved = Boolean(savedKey || savedUrl)
  const saved = hasSaved && !removed
  const savedSrc = saved ? (savedKey ? `/media/${savedKey}?w=160&h=160` : (savedUrl ?? undefined)) : undefined
  const src = pickedSrc ?? savedSrc

  function pick(file: File) {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === "string") setPreview({ file, src: reader.result })
    }
    reader.readAsDataURL(file)
    onPick(file)
  }

  function act(action: () => void) {
    setError(undefined)
    action()
    requestAnimationFrame(() => uploadButton.current?.focus())
  }

  const hint = error
    ? undefined
    : picked
      ? saved
        ? "The new photo replaces the current one when you save."
        : "The photo is uploaded when you save."
      : removed && hasSaved
        ? "The photo will be removed when you save."
        : defaultHint

  return (
    <div className="flex items-center gap-4">
      <Avatar className="size-20">
        {src && <AvatarImage src={src} alt="" />}
        <AvatarFallback className="bg-slate-200 text-slate-500">
          <UserRound size={30} aria-hidden />
        </AvatarFallback>
      </Avatar>
      <div className="space-y-2">
        <p className="text-sm leading-none font-medium">Photo (optional)</p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept={UPLOAD_IMAGE_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              // So the same file can be picked again, e.g. after removing it
              event.target.value = ""
              if (!file) return
              if (!isUploadImageType(file.type)) {
                setError("Pick a JPEG, PNG, WebP, GIF or AVIF image.")
                return
              }
              if (maxBytes !== undefined && file.size > maxBytes) {
                setError(`Pick an image of at most ${Math.floor(maxBytes / (1024 * 1024))} MB.`)
                return
              }
              setError(undefined)
              pick(file)
            }}
          />
          <Button ref={uploadButton} type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
            <ImageUp aria-hidden className="mr-1 size-4" />
            {picked || saved ? "Replace photo" : "Upload photo"}
          </Button>
          {picked && saved && (
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => act(onClearPicked)}>
              <Undo2 aria-hidden className="mr-1 size-4" />
              Keep current photo
            </Button>
          )}
          {(picked ? !saved : saved) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => act(picked ? onClearPicked : () => onRemovedChange(true))}
            >
              <Trash2 aria-hidden className="mr-1 size-4" />
              Remove photo
            </Button>
          )}
          {!picked && removed && hasSaved && (
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => act(() => onRemovedChange(false))}>
              <Undo2 aria-hidden className="mr-1 size-4" />
              Undo remove
            </Button>
          )}
        </div>
        <p aria-live="polite" className="text-muted-foreground text-sm">
          {hint}
        </p>
        {error && (
          <p role="alert" className="text-destructive text-sm font-medium">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
