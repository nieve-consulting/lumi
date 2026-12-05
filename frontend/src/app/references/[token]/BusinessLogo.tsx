"use client"

import { useState } from "react"
import Image from "next/image"

import { sizedImage } from "@/lib/mediaImage"

// The business's logo, or its name when it has none or the image doesn't load
export default function BusinessLogo({ businessName, logoUrl }: { businessName: string; logoUrl?: string | null }) {
  const [failed, setFailed] = useState(false)

  if (!logoUrl || failed) return <span className="text-xl font-bold">{businessName}</span>
  return (
    <Image
      src={sizedImage(logoUrl, 40)}
      alt={businessName}
      width={160}
      height={40}
      className="h-10 w-auto object-contain"
      onError={() => setFailed(true)}
    />
  )
}
