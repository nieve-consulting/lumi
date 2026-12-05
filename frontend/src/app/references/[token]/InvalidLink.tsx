import { LinkIcon } from "lucide-react"

// Shown for an unknown or revoked link, saying nothing about any reference
export default function InvalidLink({ businessName }: { businessName: string }) {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <LinkIcon aria-hidden className="mx-auto mb-4 size-10 text-slate-400" />
      <h1 className="mb-2 text-2xl font-semibold">This link is no longer valid</h1>
      <p className="text-slate-600">
        It may have been replaced by a newer link or turned off. If you were asked to review a reference, ask{" "}
        {businessName || "the person who sent it"} for a new link.
      </p>
    </div>
  )
}
