"use client"

import type { Reference } from "@/generated/graphql"

import { createDeleteStore } from "@/app/admin/components/table/deleteStore"

export const { Provider: ReferenceStoreProvider, useDeleteStore: useReferenceStore } = createDeleteStore<Reference>("Reference")
