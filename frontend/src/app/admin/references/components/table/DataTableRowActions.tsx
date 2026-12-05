import Link from "next/link"
import type { Reference } from "@/generated/graphql"
import { Row } from "@tanstack/react-table"
import { EllipsisIcon } from "lucide-react"

import type { DataTableFeatures } from "@/lib/dataTable"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

import { useReferenceStore } from "./storeProvider"

interface DataTableRowActionsProps {
  row: Row<DataTableFeatures, Reference>
}

export function DataTableRowActions({ row }: DataTableRowActionsProps) {
  const reference = row.original
  const { setItemToDelete } = useReferenceStore((state) => state)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="data-[state=open]:bg-muted flex h-8 w-8 p-0" onClick={(e) => e.stopPropagation()}>
          <EllipsisIcon className="h-4 w-4" />
          <span className="sr-only">Open menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[160px]">
        <DropdownMenuItem asChild>
          <Link href={`/admin/references/edit/${reference.id}`}>Edit</Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive"
          onClick={(e) => {
            e.stopPropagation()
            setItemToDelete(reference)
          }}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
