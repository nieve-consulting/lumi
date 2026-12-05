"use client"

import { useRef, useState } from "react"
import { inSentence } from "@lumi/shared-contracts/knowledge"
import { Check, ChevronsUpDown, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useSourceLabels } from "@/app/admin/components/SourceLabelsProvider"

import { MAX_PROJECTS } from "./schema"

// A project the reference can be shown on, unpublished ones included: the team may link a reference before publishing the
// project, and sites only show it once the project is published
export interface ProjectOption {
  id: string
  name: string
  published: boolean
}

interface IProps {
  id?: string
  value: string[]
  onChange: (value: string[]) => void
  onBlur?: () => void
  projects: ProjectOption[]
  // Shows the linked projects without letting them change, e.g. outside English as they are shared by every language
  disabled?: boolean
  "aria-describedby"?: string
  "aria-invalid"?: boolean
}

// Matches the project names (the items' keywords), ignoring case and accents, rather than their ids
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
function searchByName(_value: string, search: string, keywords?: string[]) {
  return normalize(keywords?.join(" ") ?? "").includes(normalize(search.trim())) ? 1 : 0
}

function PrivateMark() {
  return <span className="text-muted-foreground text-xs font-normal">Private</span>
}

// Picks the projects whose page shows the reference: a searchable list to tick them in, and the picked ones as chips to
// remove them
export default function ProjectsSelect({ id, value, onChange, onBlur, projects, disabled = false, ...aria }: IProps) {
  const labels = useSourceLabels().projects
  const plural = inSentence(labels.plural)
  const [open, setOpen] = useState(false)
  // Removing a chip takes its button away, so the focus moves to the next chip's, or to the list's button without any left
  const trigger = useRef<HTMLButtonElement>(null)
  const chips = useRef<HTMLUListElement>(null)
  const byId = new Map(projects.map((project) => [project.id, project]))
  // Only linked projects among the options count: one missing from them, e.g. deleted before the page loaded, isn't shown,
  // and the first change drops it, so it neither fills the list nor fails the save. A project deleted after the page loaded is
  // still an option, and a save that changes the links then fails, naming it
  const selectedIds = value.filter((projectId) => byId.has(projectId))
  const selected = selectedIds.map((projectId) => byId.get(projectId)!)
  const full = selectedIds.length >= MAX_PROJECTS

  function toggle(projectId: string) {
    onChange(selectedIds.includes(projectId) ? selectedIds.filter((v) => v !== projectId) : [...selectedIds, projectId])
  }

  function removeChip(index: number) {
    toggle(selected[index].id)
    requestAnimationFrame(() => {
      const buttons = chips.current?.querySelectorAll("button")
      const next = buttons?.[Math.min(index, buttons.length - 1)]
      ;(next ?? trigger.current)?.focus()
    })
  }

  return (
    <div className="space-y-2">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) onBlur?.()
        }}
      >
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="w-full justify-between font-normal sm:w-96"
            {...aria}
          >
            Choose {plural}
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-72 p-0" align="start">
          <Command filter={searchByName}>
            <CommandInput placeholder={`Search ${plural}...`} />
            <CommandList>
              <CommandEmpty>{projects.length ? `No ${plural} found.` : `No ${plural} yet.`}</CommandEmpty>
              <CommandGroup>
                {projects.map((project) => {
                  const checked = selectedIds.includes(project.id)
                  return (
                    <CommandItem
                      key={project.id}
                      // Unique, so projects with the same name are told apart; the search matches the name (searchByName)
                      value={project.id}
                      keywords={[project.name]}
                      disabled={!checked && full}
                      onSelect={() => toggle(project.id)}
                    >
                      <Check className={cn("mr-2 size-4 shrink-0", checked ? "opacity-100" : "opacity-0")} aria-hidden />
                      <span className="truncate">{project.name}</span>
                      {checked && <span className="sr-only">, linked</span>}
                      {!project.published && (
                        <span className="ml-auto pl-2">
                          <PrivateMark />
                        </span>
                      )}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            </CommandList>
            {full && (
              <p className="border-t px-3 py-2 text-xs text-slate-500">
                You can link up to {MAX_PROJECTS} {plural}.
              </p>
            )}
          </Command>
        </PopoverContent>
      </Popover>
      {selected.length > 0 && (
        <ul ref={chips} className="flex flex-wrap gap-2" aria-label={`Linked ${plural}`}>
          {selected.map((project, index) => (
            <li key={project.id} className="flex items-center gap-1 rounded-full border border-slate-200 bg-white py-0.5 pr-1 pl-3 text-sm">
              <span className="max-w-60 truncate">{project.name}</span>
              {!project.published && <PrivateMark />}
              {!disabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6 rounded-full"
                  onClick={() => removeChip(index)}
                  aria-label={`Remove ${project.name}`}
                >
                  <X className="size-3.5" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
