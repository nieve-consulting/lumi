import type { Metadata } from "next"

import { getBusiness } from "@/lib/business"
import { UNSET_BUSINESS } from "@/lib/businessSettings"

import InvalidLink from "./InvalidLink"
import PageShell from "./PageShell"

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

// An unknown, revoked or malformed share link: says so, exposing nothing about any reference
export default async function InvalidReferenceLink() {
  const business = (await getBusiness().catch(() => null)) ?? UNSET_BUSINESS

  return (
    <PageShell business={business}>
      <InvalidLink businessName={business.businessName} />
    </PageShell>
  )
}
