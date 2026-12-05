export const referencesTypeDefs = /* GraphQL */ `
  type Query {
    "References with their content in the language, English by default: one with no translation in it, or an outdated one (English changed after it was saved), is returned in English. missingLanguage keeps those with no translation in it, not even a draft. Only published references unless includeUnpublished. featured true keeps only featured references, false only those that are not; omitted, both. Newest first"
    references(language: String, missingLanguage: String, includeUnpublished: Boolean = false, featured: Boolean): [Reference]
    "The reference with its content in the language, English by default, as references returns it. An unpublished reference is not found unless includeUnpublished"
    reference(id: ID!, language: String, includeUnpublished: Boolean = false): Reference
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
    "Saves the reference's content in the language, English by default. English also saves its shared fields and project links; other languages leave English, the shared fields and the links as they are"
    updateReference(id: ID!, input: ReferenceInput!, language: String): Boolean
    "Deletes the reference, its links to projects and its photo"
    deleteReference(id: ID!): Boolean
    "Sets the reference's photo to an upload, deleting the photo it replaces"
    linkUploadToReferencePhoto(key: ID!, referenceId: ID!): Boolean
    "Removes the reference's photo and deletes the uploaded file"
    removeReferencePhoto(referenceId: ID!): Boolean
  }
`
