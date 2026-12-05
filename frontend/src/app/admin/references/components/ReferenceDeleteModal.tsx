import { useState } from "react"
import { useRouter } from "next/navigation"
import { inSentence } from "@lumi/shared-contracts/knowledge"

import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { LoadingButton, LoadingButtonState } from "@/components/ui/loading-button"
import { useToast } from "@/components/ui/use-toast"
import { useShowsSource, useSourceLabels } from "@/app/admin/components/SourceLabelsProvider"

import { deleteReference } from "../actions"
import { useReferenceStore } from "./table/storeProvider"

export default function ReferenceDeleteModal() {
  const { itemToDelete, setItemToDelete } = useReferenceStore((state) => state)
  const [loading, setLoading] = useState<LoadingButtonState>(LoadingButtonState.Idle)
  const { toast } = useToast()
  const showsProjects = useShowsSource("projects")
  const projectLabel = inSentence(useSourceLabels().projects.singular)

  const router = useRouter()

  const isOpen = itemToDelete != null

  function handleOpenChange(open: boolean) {
    if (!open) setItemToDelete()
  }

  async function handleDelete() {
    if (!itemToDelete) return
    setLoading(LoadingButtonState.Loading)
    try {
      if (!(await deleteReference(itemToDelete.id))) throw new Error()
      setItemToDelete()
      router.refresh()
    } catch {
      toast({ variant: "destructive", title: "Error", description: `The reference from ${itemToDelete.name} couldn't be deleted. Try again.` })
    } finally {
      setLoading(LoadingButtonState.Idle)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this reference?</DialogTitle>
          <DialogDescription>
            This permanently deletes the reference from {itemToDelete?.name} and its photo
            {showsProjects ? `, and removes it from every ${projectLabel} it's shown on` : ""}. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <LoadingButton state={loading} variant="destructive" text="Delete" loadingText="Deleting..." onClick={handleDelete} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
