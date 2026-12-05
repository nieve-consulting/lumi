import { ReferenceApprovalStatus } from "@/generated/graphql"
import { DateTime } from "luxon"

// Where a reference stands in getting the person's approval, as the admin list and form show it

export const approvalStatusLabels: Record<ReferenceApprovalStatus, string> = {
  [ReferenceApprovalStatus.Draft]: "Draft",
  [ReferenceApprovalStatus.AwaitingApproval]: "Awaiting approval",
  [ReferenceApprovalStatus.Published]: "Published",
}

// The list sorts by how far along a reference is
export const approvalStatusOrder: Record<ReferenceApprovalStatus, number> = {
  [ReferenceApprovalStatus.Draft]: 0,
  [ReferenceApprovalStatus.AwaitingApproval]: 1,
  [ReferenceApprovalStatus.Published]: 2,
}

// In UTC, so the server's render and the browser's agree
export const formatApprovalDate = (iso: string) => DateTime.fromISO(iso, { zone: "utc" }).setLocale("en").toFormat("d LLL yyyy")
