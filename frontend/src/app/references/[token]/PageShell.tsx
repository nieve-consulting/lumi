import type { PublicBusinessConfig } from "@lumi/shared-contracts/business"

import BrandTheme from "@/components/Chat/BrandTheme"

import BusinessLogo from "./BusinessLogo"

interface IProps {
  business: PublicBusinessConfig
  children: React.ReactNode
}

// The share link page's frame, branded like the public chat: the business's logo (or name) and primary colour
export default function PageShell({ business, children }: IProps) {
  const { businessName, logoUrl, websiteUrl, primaryColor } = business

  return (
    <div className="flex min-h-screen flex-col">
      <BrandTheme primaryColor={primaryColor} />
      <header className="border-b border-slate-300 bg-white shadow-sm">
        <div className="mx-auto flex h-16 max-w-5xl items-center px-5">
          <BusinessLogo businessName={businessName} logoUrl={logoUrl} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-8">{children}</main>
      {businessName && (
        <footer className="py-4 text-center text-xs text-slate-500">
          &copy; {new Date().getFullYear()}{" "}
          {websiteUrl ? (
            <a className="underline" href={websiteUrl}>
              {businessName}
            </a>
          ) : (
            businessName
          )}
        </footer>
      )}
    </div>
  )
}
