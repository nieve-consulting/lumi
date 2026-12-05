"use client"

import Image from "next/image"
import type { Reference } from "@/generated/graphql"
import { Column, ColumnDef } from "@tanstack/react-table"
import { Star, UserRound } from "lucide-react"

import type { DataTableFeatures } from "@/lib/dataTable"
import { cn } from "@/lib/utils"
import { selectionColumn } from "@/app/admin/components/selectionColumn"
import { useSourceLabels } from "@/app/admin/components/SourceLabelsProvider"
import { DataTableColumnHeader } from "@/app/admin/components/table/DataTableColumnHeader"
import { withLanguageParam } from "@/app/admin/components/translations/languages"
import { translationColumns } from "@/app/admin/components/translations/translationColumns"

import { approvalStatusLabels, approvalStatusOrder, formatApprovalDate } from "../../approval"
import { DataTableRowActions } from "./DataTableRowActions"

// The linked projects column, named by the installation's label
function ProjectsHeader({ column }: { column: Column<DataTableFeatures, Reference, unknown> }) {
  return <DataTableColumnHeader column={column} title={useSourceLabels().projects.plural} />
}

export const columns: ColumnDef<DataTableFeatures, Reference>[] = [
  selectionColumn<Reference>((reference) => reference.name),
  {
    accessorKey: "photo_key",
    header: () => <span className="sr-only">Photo</span>,
    enableSorting: false,
    cell: ({ row }) => {
      const key = row.original.photo_key

      return key ? (
        <Image src={`/media/${key}?w=60&h=60`} alt="" width={30} height={30} className="size-[30px] max-w-none rounded-full object-cover" />
      ) : (
        <div className="inline-block rounded-full bg-slate-200 p-1">
          <UserRound size={22} aria-hidden />
        </div>
      )
    },
  },
  {
    accessorKey: "name",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Name" />,
    cell: ({ row }) => <span className="block max-w-[300px] truncate font-medium">{row.original.name}</span>,
  },
  {
    accessorKey: "company",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Company" />,
    cell: ({ row }) => <span className="block max-w-[300px] truncate">{row.original.company}</span>,
  },
  {
    id: "status",
    accessorFn: (reference) => approvalStatusOrder[reference.approval.status],
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: ({ row }) => {
      const { status, approved_at, edited_after_approval } = row.original.approval
      return (
        <span className="block whitespace-nowrap">
          <span className="font-medium">{approvalStatusLabels[status]}</span>
          {approved_at && (
            <span className="text-muted-foreground block text-xs">
              Approved {formatApprovalDate(approved_at)}
              {edited_after_approval && ", edited since"}
            </span>
          )}
        </span>
      )
    },
  },
  {
    accessorKey: "featured",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Featured" />,
    // Muted while unpublished, as the public doesn't see it yet
    cell: ({ row }) =>
      row.original.featured ? (
        <span className={cn("flex items-center gap-1 font-medium", !row.original.published && "text-muted-foreground")}>
          <Star size={16} className="fill-current" aria-hidden />
          Featured
        </span>
      ) : null,
  },
  {
    id: "projects",
    // Sorted by how many projects show the reference
    accessorFn: (reference) => reference.projects?.length ?? 0,
    header: ({ column }) => <ProjectsHeader column={column} />,
    cell: ({ row }) => {
      // Private projects marked, as sites don't show the reference on them until they're published
      const names = (row.original.projects ?? []).map((project) => (project.published ? project.name : `${project.name} (private)`))
      return names.length ? (
        <span className="block max-w-[300px] truncate" title={names.join(", ")}>
          {names.join(", ")}
        </span>
      ) : (
        <span className="text-muted-foreground">None</span>
      )
    },
  },
  ...translationColumns<Reference>({ getHref: (reference, language) => withLanguageParam(`/admin/references/edit/${reference.id}`, language) }),
  {
    id: "actions",
    cell: ({ row }) => <DataTableRowActions row={row} />,
  },
]
