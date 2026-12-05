export const referencesTypeDefs = /* GraphQL */ `
  type Query {
    "References with their content in the language, English by default: one with no translation in it, or an outdated one (English changed after it was saved), is returned in English. missingLanguage keeps those with no translation in it, not even a draft. Only published references unless includeUnpublished. featured true keeps only featured references, false only those that are not; omitted, both. Newest first"
    references(language: String, missingLanguage: String, includeUnpublished: Boolean = false, featured: Boolean): [Reference]
    "The reference with its content in the language, English by default, as references returns it. An unpublished reference is not found unless includeUnpublished"
    reference(id: ID!, language: String, includeUnpublished: Boolean = false): Reference
    "The reference a share link opens; null for an unknown or revoked token, exposing nothing else"
    sharedReference(token: String!): SharedReference
  }

  "A quote from a client or someone the business worked with, to show as social proof"
  type Reference {
    id: ID!
    created_at: String!
    updated_at: String!
    "The person quoted. Shared by every language"
    name: String!
    "The person's position at their company"
    position: String!
    "The person's company, as free text. Shared by every language"
    company: String!
    "The quote"
    text: String!
    "The person's LinkedIn profile. Shared by every language"
    linkedin_url: String
    "Upload key of the person's photo, for the admin's /media/<key> preview"
    photo_key: ID
    "Display URL of the person's photo, sized for display, or null without one"
    photo_url: String
    "Approved for external disclosure, once the person agreed to be quoted"
    published: Boolean!
    "Picked by the team to showcase, such as on a website's home page. Shared by every language. Unpublished references are only returned with includeUnpublished, so the public never sees one as featured"
    featured: Boolean!
    "Projects whose page shows the reference: published ones; includeUnpublished adds unpublished ones. Read in the reference's requested language"
    projects(includeUnpublished: Boolean = false): [Project!]!
    "Language the content was returned in: the requested one, or English when the reference has no translation in it or an outdated one"
    language: String!
    "Content fields returned in English because the translation in language leaves them untranslated; empty when the whole record came back in language"
    fallback_fields: [String!]!
    "The reference's content in every language it has, English first"
    translations: [ReferenceTranslation!]!
    "Where the reference stands in getting the person's approval through a share link. Team only"
    approval: ReferenceApproval!
  }

  enum ReferenceApprovalStatus {
    DRAFT
    AWAITING_APPROVAL
    PUBLISHED
  }

  "Where the reference stands in getting the person's approval. Team only"
  type ReferenceApproval {
    "PUBLISHED when the reference is published, however it was; else AWAITING_APPROVAL when it has a share link neither revoked nor approved; else DRAFT"
    status: ReferenceApprovalStatus!
    "When the person approved the reference through a share link; null if they never did"
    approved_at: String
    "The team changed the person's name, position, company, quote, LinkedIn profile or photo since they approved"
    edited_after_approval: Boolean!
    "When the reference's current share link was created (active or approved, not revoked); null without one"
    link_created_at: String
    "The current link was approved, so it only shows the reference read-only"
    link_approved: Boolean!
    "The current share link's token, for the team to copy the link (/references/<token> on the web app) again until it is revoked; null without one"
    link_token: String
  }

  "A share link the team sends the person quoted"
  type ReferenceShareLink {
    token: String!
    created_at: String!
  }

  "A reference as the person quoted sees it through a share link: English only, without team-only settings"
  type SharedReference {
    name: String!
    position: String!
    company: String!
    text: String!
    linkedin_url: String
    "Display URL of the photo, sized for display, or null without one"
    photo_url: String
    "The person approved it through this link, so it is read-only"
    approved: Boolean!
    "When the person approved it through this link; null if they didn't"
    approved_at: String
    "Approved through this link, and the team changed the name, position, company, quote, LinkedIn profile or photo since, so the fields shown are no longer the ones approved"
    edited_since_approval: Boolean!
    "Whether this installation has media storage, so the page can offer photo upload"
    photo_upload_available: Boolean!
  }

  input SharedReferenceInput {
    name: String!
    position: String!
    company: String!
    text: String!
    "An absolute http(s) URL; empty or null for none"
    linkedin_url: String
  }

  "A reference's content in one language, as saved. A null field is not translated in it and reads in English"
  type ReferenceTranslation {
    position: String
    text: String
    language: String!
    "When the content was last saved in this language"
    updated_at: String!
    "English changed since this translation was saved, so it may need reviewing. Always false in English"
    outdated: Boolean!
    "An AI translation saved for review: reads skip it and return English until the team saves the translation. Always false in English"
    draft: Boolean!
  }

  input ReferenceInput {
    name: String!
    position: String!
    company: String!
    text: String!
    "An absolute http(s) URL; empty or null for none"
    linkedin_url: String
    "Approved for external disclosure. Omitted leaves it as it is; a new reference is unpublished. Saved only in English, as it is shared by every language"
    published: Boolean
    "Picked to showcase. Omitted leaves it as it is; a new reference is not featured. Saved only in English, as it is shared by every language"
    featured: Boolean
    "Projects whose page shows the reference; replaces the links. Omitted leaves them as they are. Saved only in English, as they are shared by every language"
    project_ids: [ID!]
  }

  type Project {
    "References to show on the project's page: published ones; includeUnpublished adds unpublished ones. Read in the project's requested language. Newest first"
    references(includeUnpublished: Boolean = false): [Reference!]!
  }

  type Mutation {
    "Creates the reference in English"
    createReference(input: ReferenceInput!): ID
    "Saves the reference's content in the language, English by default. English also saves its shared fields and project links; other languages leave English, the shared fields and the links as they are. With expectedUpdatedAt, the reference's updated_at as last read, the save fails with CONFLICT if the reference changed since, e.g. through a share link"
    updateReference(id: ID!, input: ReferenceInput!, language: String, expectedUpdatedAt: String): Boolean
    "Deletes the reference, its links to projects and its photo"
    deleteReference(id: ID!): Boolean
    "Sets the reference's photo to an upload, deleting the photo it replaces"
    linkUploadToReferencePhoto(key: ID!, referenceId: ID!): Boolean
    "Removes the reference's photo and deletes the uploaded file"
    removeReferencePhoto(referenceId: ID!): Boolean
    "Creates a share link for the reference, revoking its earlier links, and returns its token"
    createReferenceShareLink(referenceId: ID!): ReferenceShareLink!
    "Revokes the reference's share link so it stops working. True when there was one"
    revokeReferenceShareLink(referenceId: ID!): Boolean!
    "Saves the person's edits through a share link in English, without approving. Not on an approved or revoked link. An unknown or revoked token fails with SHARE_LINK_INVALID, an approved link with SHARE_LINK_APPROVED, as do the other share link mutations"
    saveSharedReference(token: String!, input: SharedReferenceInput!): SharedReference!
    "Saves the person's edits and approves: publishes the reference and records when. Not on an approved or revoked link"
    approveSharedReference(token: String!, input: SharedReferenceInput!): SharedReference!
    "An upload URL for the person's photo, with createUpload's content types and limits"
    createSharedReferenceUpload(token: String!, contentType: String!): CreateUploadResponse!
    "Sets the photo to an upload created through createSharedReferenceUpload, deleting the photo it replaces. Only an unused upload created in the last day"
    linkUploadToSharedReferencePhoto(token: String!, key: ID!): Boolean!
    "Removes the photo and deletes the file"
    removeSharedReferencePhoto(token: String!): Boolean!
  }
`
