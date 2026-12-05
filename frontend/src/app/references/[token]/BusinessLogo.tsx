"use client"

import { useState } from "react"
import Image from "next/image"

import { sizedImage } from "@/lib/mediaImage"

// The business's logo beside its name; the name alone when it has no logo or the image doesn't load. The name is the text, so
// the logo is decorative
export default function BusinessLogo({ businessName, logoUrl }: { businessName: string; logoUrl?: string | null }) {
  const [failed, setFailed] = useState(false)

  return (
    <div className="flex min-w-0 items-center gap-3">
      {logoUrl && !failed && (
        <Image
          src={sizedImage(logoUrl, 40)}
          alt=""
          width={160}
          height={40}
          className="h-10 w-auto shrink-0 object-contain"
          onError={() => setFailed(true)}
        />
      )}
      <span className="truncate text-xl font-bold">{businessName}</span>
    </div>
  )
}
