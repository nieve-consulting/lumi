import { ExternalLink, Quote, UserRound } from "lucide-react"
import { z } from "zod"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

const httpUrl = z.url({ protocol: /^https?$/ })

interface IProps {
  name: string
  position: string
  company: string
  text: string
  linkedinUrl: string
  // The photo shown: the picked one's preview or the saved one's URL
  photoSrc?: string | null
}

// The reference as a site could show it, from the values being edited. Empty fields show what goes there
export default function ReferencePreview({ name, position, company, text, linkedinUrl, photoSrc }: IProps) {
  const role = [position.trim(), company.trim()].filter(Boolean).join(", ")
  // Linked only once it's a full address, so a half-typed one isn't a broken link
  const linkedin = linkedinUrl.trim() && httpUrl.safeParse(linkedinUrl.trim()).success ? linkedinUrl.trim() : undefined

  return (
    <figure className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <Quote aria-hidden className="text-primary size-8 fill-current" />
      <blockquote className="mt-3 text-lg leading-relaxed break-words whitespace-pre-line">
        {text.trim() || <span className="text-slate-400">Your quote appears here.</span>}
      </blockquote>
      <figcaption className="mt-6 flex items-center gap-3">
        <Avatar className="size-14">
          {photoSrc && <AvatarImage src={photoSrc} alt="" className="object-cover" />}
          <AvatarFallback className="bg-slate-200 text-slate-500">
            <UserRound size={26} aria-hidden />
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="font-semibold break-words">{name.trim() || <span className="text-slate-400">Your name</span>}</p>
          <p className="text-sm break-words text-slate-600">{role || <span className="text-slate-400">Position, company</span>}</p>
          {linkedin && (
            <a href={linkedin} target="_blank" rel="noopener noreferrer" className="text-primary inline-flex items-center gap-1 text-sm underline">
              LinkedIn profile
              <ExternalLink aria-hidden className="size-3" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      </figcaption>
    </figure>
  )
}
