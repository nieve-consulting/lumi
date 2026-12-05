CREATE TABLE "project_references" (
	"created_at" timestamp DEFAULT now() NOT NULL,
	"project_id" uuid NOT NULL,
	"reference_id" uuid NOT NULL,
	CONSTRAINT "project_references_project_id_reference_id_pk" PRIMARY KEY("project_id","reference_id")
);
--> statement-breakpoint
CREATE TABLE "reference_share_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference_id" uuid NOT NULL,
	"token" varchar(43) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"revoked_at" timestamp,
	"approved_at" timestamp,
	CONSTRAINT "reference_share_links_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "reference_translations" (
	"reference_id" uuid NOT NULL,
	"language" varchar(16) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"source_version" varchar(32),
	"draft" boolean DEFAULT false NOT NULL,
	"position" varchar(256),
	"text" text,
	CONSTRAINT "reference_translations_reference_id_language_pk" PRIMARY KEY("reference_id","language"),
	CONSTRAINT "reference_translations_language_check" CHECK ("reference_translations"."language" ~ '^[a-z]{2,3}$'),
	CONSTRAINT "reference_translations_english_required" CHECK ("reference_translations"."language" <> 'en' or "reference_translations"."position" is not null)
);
--> statement-breakpoint
CREATE TABLE "references" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" varchar(256) NOT NULL,
	"company" varchar(256) NOT NULL,
	"linkedin_url" varchar(256),
	"photo_key" uuid,
	"published" boolean DEFAULT false NOT NULL,
	"featured" boolean DEFAULT false NOT NULL,
	"approved_at" timestamp,
	"approved_version" varchar(64)
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "featured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "uploads" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "project_references" ADD CONSTRAINT "project_references_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_references" ADD CONSTRAINT "project_references_reference_id_references_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."references"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_share_links" ADD CONSTRAINT "reference_share_links_reference_id_references_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."references"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_translations" ADD CONSTRAINT "reference_translations_reference_id_references_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."references"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "references" ADD CONSTRAINT "references_photo_key_uploads_key_fk" FOREIGN KEY ("photo_key") REFERENCES "public"."uploads"("key") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_references_reference_id_idx" ON "project_references" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "reference_share_links_reference_id_idx" ON "reference_share_links" USING btree ("reference_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reference_share_links_current_idx" ON "reference_share_links" USING btree ("reference_id") WHERE "reference_share_links"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "uploads_deleted_at_idx" ON "uploads" USING btree ("deleted_at") WHERE "uploads"."deleted_at" is not null;