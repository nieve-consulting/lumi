import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { getBusiness } from "@/lib/business"
import { toBusiness, UNSET_BUSINESS } from "@/lib/businessSettings"

import PageShell from "./PageShell"
import { fetchSharedReference } from "./sharedReference"
import SharedReferenceView from "./SharedReferenceView"

// A share link the team sends the person quoted to review, edit and approve their reference, without signing in. English
// only. Read on every request, as the token decides what it shows. next.config.mjs sends it with Referrer-Policy: no-referrer,
// so the token in its URL doesn't leak through the page's links
export const dynamic = "force-dynamic"

type Props = { params: Promise<{ token: string }> }

export async function generateMetadata(): Promise<Metadata> {
  const business = await getBusiness().catch(() => null)
  return {
    // Neutral, as it's also the title when the link is no longer valid (not-found.tsx)
    title: business?.businessName ? `Reference review | ${business.businessName}` : "Reference review",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  }
}

export default async function SharedReferencePage({ params }: Props) {
  const { token } = await params
  const [reference, settings] = await Promise.all([fetchSharedReference(token), getBusiness().catch(() => null)])
  // Unknown, revoked or malformed: not-found.tsx says the link is no longer valid
  if (!reference) notFound()
  const business = toBusiness(settings ?? UNSET_BUSINESS)

  return (
    <PageShell business={business}>
      <SharedReferenceView token={token} initialReference={reference} businessName={business.businessName} contact={business.contact} />
    </PageShell>
  )
}
