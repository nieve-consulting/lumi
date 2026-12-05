"use client"

import { useRef, useState, useSyncExternalStore, type Ref } from "react"
import { ReferenceApprovalStatus, type ReferenceApproval as Approval } from "@/generated/graphql"
import { Check, Copy, ExternalLink, Link2, Link2Off, TriangleAlert } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { LoadingButton, LoadingButtonState } from "@/components/ui/loading-button"
import { useToast } from "@/components/ui/use-toast"

import { createReferenceShareLink, revokeReferenceShareLink } from "../../actions"
import { approvalStatusLabels, formatApprovalDate } from "../../approval"

interface IProps {
  referenceId: string
  // The person quoted
  name: string
  // Whether the saved reference is published, which decides its status once the link changes. Read again with the approval
  // whenever the link changes, as approving through it publishes the reference
  published: boolean
  approval: Approval
}

type DialogState = { kind: "replace" } | { kind: "revoke" }

// The team's side of getting the person quoted to approve their reference: its status, when they approved, and the share link
// to send them, which the team creates, copies (as often as needed, until it is revoked) and revokes here. Lumi sends nothing
// itself
export default function ReferenceApproval({ referenceId, name, published: savedPublished, approval: savedApproval }: IProps) {
  const { toast } = useToast()
  // Kept here as the link changes, so the form around it keeps its unsaved edits rather than reloading
  const [approval, setApproval] = useState(savedApproval)
  const [published, setPublished] = useState(savedPublished)
  const [dialog, setDialog] = useState<DialogState>()
  const [pending, setPending] = useState(false)
  // Set as soon as an action starts, so a second click before the buttons disable starts nothing
  const acting = useRef(false)
  const linkField = useRef<HTMLInputElement>(null)
  const origin = useOrigin()
  const { status, approved_at, edited_after_approval, link_created_at, link_approved, link_token } = approval
  const hasLink = Boolean(link_created_at)

  async function create() {
    if (acting.current) return
    acting.current = true
    setPending(true)
    try {
      const result = await createReferenceShareLink(referenceId)
      if (!result.ok) throw new Error(result.error)
      if (result.state) {
        setApproval(result.state.approval)
        setPublished(result.state.published)
      } else {
        setApproval({
          ...approval,
          status: published ? ReferenceApprovalStatus.Published : ReferenceApprovalStatus.AwaitingApproval,
          link_created_at: result.createdAt,
          link_approved: false,
          link_token: result.token,
        })
      }
      setDialog(undefined)
      toast({ title: "Share link created", description: `Copy it and send it to ${name}.` })
      // Once rendered, so the team can copy it right away
      setTimeout(() => linkField.current?.focus())
    } catch (error) {
      setDialog(undefined)
      toast({ variant: "destructive", title: "Couldn't create the link", description: (error as Error).message || "Try again in a moment." })
    } finally {
      acting.current = false
      setPending(false)
    }
  }

  async function revoke() {
    if (acting.current) return
    acting.current = true
    setPending(true)
    try {
      const result = await revokeReferenceShareLink(referenceId)
      if (!result.ok) throw new Error(result.error)
      if (result.state) {
        setApproval(result.state.approval)
        setPublished(result.state.published)
      } else {
        setApproval({
          ...approval,
          status: published ? ReferenceApprovalStatus.Published : ReferenceApprovalStatus.Draft,
          link_created_at: null,
          link_approved: false,
          link_token: null,
        })
      }
      setDialog(undefined)
      // The person may have approved just before the link stopped working
      const approvedMeanwhile = result.state?.approval.approved_at && result.state.approval.approved_at !== approval.approved_at
      toast(
        approvedMeanwhile
          ? {
              title: "Share link revoked",
              description: `${name} approved the reference before the link stopped working, so it's published. Reload the page to see their changes before editing it.`,
            }
          : { title: "Share link revoked", description: "Opening it now says the link is no longer valid." }
      )
    } catch (error) {
      toast({ variant: "destructive", title: "Couldn't revoke the link", description: (error as Error).message || "Try again in a moment." })
    } finally {
      acting.current = false
      setPending(false)
    }
  }

  return (
    <section aria-labelledby="reference-approval-heading" className="space-y-3 rounded-md border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="reference-approval-heading" className="text-sm leading-none font-medium">
          Approval
        </h2>
        <Badge variant={status === ReferenceApprovalStatus.Published ? "default" : "secondary"}>{approvalStatusLabels[status]}</Badge>
      </div>
      <p className="text-muted-foreground text-sm">Send {name} a link to review and approve their reference. Approving publishes it.</p>
      {(approved_at || link_approved) && (
        <p className="text-sm">
          {approved_at && `Approved on ${formatApprovalDate(approved_at)}. `}
          {link_approved && "The link now only shows the reference: create a new one to allow changes."}
        </p>
      )}
      {edited_after_approval && (
        <p className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>Edited since {name} approved it. Create a new link if they should approve the changes.</span>
        </p>
      )}
      {link_token && <ShareLinkField ref={linkField} token={link_token} name={name} />}
      {/* Saving through the link doesn't unpublish, so a published reference shows the person's changes before they approve */}
      {published && link_token && !link_approved && (
        <p className="text-muted-foreground text-sm">Already published: changes saved through the link go live straight away.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <LoadingButton
          type="button"
          variant="outline"
          size="sm"
          state={pending && dialog === undefined ? LoadingButtonState.Loading : LoadingButtonState.Idle}
          disabled={pending}
          loadingText="Creating..."
          onClick={() => (hasLink ? setDialog({ kind: "replace" }) : create())}
        >
          <Link2 aria-hidden className="mr-1 size-4" />
          {hasLink ? "Create new link" : "Create share link"}
        </LoadingButton>
        {/* The page the person sees, which has no admin mode */}
        {link_token && origin && (
          <Button asChild variant="outline" size="sm">
            <a href={shareLinkUrl(origin, link_token)} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden className="mr-1 size-4" />
              Preview approval page
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
        )}
        {hasLink && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setDialog({ kind: "revoke" })}>
            <Link2Off aria-hidden className="mr-1 size-4" />
            Revoke link
          </Button>
        )}
      </div>

      <Dialog open={dialog !== undefined} onOpenChange={(open) => !open && !pending && setDialog(undefined)}>
        <DialogContent>
          {dialog?.kind === "replace" ? (
            <>
              <DialogHeader>
                <DialogTitle>Create a new share link?</DialogTitle>
                <DialogDescription>The current link stops working, so {name} will need the new one.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="secondary" disabled={pending} onClick={() => setDialog(undefined)}>
                  Cancel
                </Button>
                <LoadingButton
                  type="button"
                  state={pending ? LoadingButtonState.Loading : LoadingButtonState.Idle}
                  text="Create new link"
                  loadingText="Creating..."
                  onClick={create}
                />
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Revoke the share link?</DialogTitle>
                <DialogDescription>
                  It stops working right away: opening it says the link is no longer valid. The reference stays as it is, and you can create a new
                  link later.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="secondary" disabled={pending} onClick={() => setDialog(undefined)}>
                  Cancel
                </Button>
                <LoadingButton
                  type="button"
                  variant="destructive"
                  state={pending ? LoadingButtonState.Loading : LoadingButtonState.Idle}
                  text="Revoke link"
                  loadingText="Revoking..."
                  onClick={revoke}
                />
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

// The web app's address, known only in the browser: empty while rendering on the server
const noSubscription = () => () => {}
const useOrigin = () =>
  useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => ""
  )

const shareLinkUrl = (origin: string, token: string) => `${origin}/references/${token}`

// The current share link, with a button to copy it
function ShareLinkField({ token, name, ref }: { token: string; name: string; ref: Ref<HTMLInputElement> }) {
  const origin = useOrigin()
  const url = shareLinkUrl(origin, token)
  const [copied, setCopied] = useState<{ token: string; ok: boolean }>()
  // A new link resets the copy status
  const copyStatus = copied?.token === token ? copied.ok : undefined

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied({ token, ok: true })
    } catch {
      setCopied({ token, ok: false })
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor="reference-share-link" className="text-sm font-medium">
        Share link
      </label>
      <div className="flex gap-2">
        <Input
          ref={ref}
          id="reference-share-link"
          readOnly
          value={origin ? url : ""}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          aria-describedby="reference-share-link-hint"
          onFocus={(event) => event.currentTarget.select()}
          // Inside the reference form, where Enter would submit it
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
        <Button type="button" variant="outline" disabled={!origin} onClick={copy}>
          {copyStatus ? <Check aria-hidden /> : <Copy aria-hidden />} {copyStatus ? "Copied" : "Copy"}
        </Button>
      </div>
      <p id="reference-share-link-hint" className="text-muted-foreground text-sm">
        Only send it to {name}: anyone with it can open the reference without signing in.
      </p>
      <p role="status" className="text-sm text-slate-600">
        {copyStatus === true ? "Copied to the clipboard." : copyStatus === false ? "Couldn't copy it: select the link and copy it yourself." : ""}
      </p>
    </div>
  )
}
