CREATE TABLE "editorial_probe_menu" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "editorial_probe_menu_singleton" CHECK ("editorial_probe_menu"."id" = 1),
	CONSTRAINT "editorial_probe_menu_published_version" CHECK ("editorial_probe_menu"."status" <> 'published' or "editorial_probe_menu"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_menu_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"label" text,
	"url" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_menu_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_menu_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_menu_versions_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"url" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_menu_versions_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_notes_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "editorial_probe_pages_slug_unique" UNIQUE("slug"),
	CONSTRAINT "editorial_probe_pages_published_version" CHECK ("editorial_probe_pages"."status" <> 'published' or "editorial_probe_pages"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_pages_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_pages_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_noindex" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_pages_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "editorial_probe_posts_slug_unique" UNIQUE("slug"),
	CONSTRAINT "editorial_probe_posts_published_version" CHECK ("editorial_probe_posts"."status" <> 'published' or "editorial_probe_posts"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_posts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_posts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"date" date
);
--> statement-breakpoint
CREATE TABLE "editorial_probe_posts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text
);
--> statement-breakpoint
ALTER TABLE "editorial_probe_menu" ADD CONSTRAINT "editorial_probe_menu_latest_version_id_editorial_probe_menu_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."editorial_probe_menu_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu" ADD CONSTRAINT "editorial_probe_menu_published_version_id_editorial_probe_menu_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."editorial_probe_menu_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu" ADD CONSTRAINT "editorial_probe_menu_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu" ADD CONSTRAINT "editorial_probe_menu_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_items" ADD CONSTRAINT "editorial_probe_menu_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_items_locales" ADD CONSTRAINT "editorial_probe_menu_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_menu_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_versions" ADD CONSTRAINT "editorial_probe_menu_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_versions" ADD CONSTRAINT "editorial_probe_menu_versions_parent_id_editorial_probe_menu_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_versions_items" ADD CONSTRAINT "editorial_probe_menu_versions_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_menu_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_menu_versions_items_locales" ADD CONSTRAINT "editorial_probe_menu_versions_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_menu_versions_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_notes" ADD CONSTRAINT "editorial_probe_notes_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_notes" ADD CONSTRAINT "editorial_probe_notes_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_notes_locales" ADD CONSTRAINT "editorial_probe_notes_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages" ADD CONSTRAINT "editorial_probe_pages_latest_version_id_editorial_probe_pages_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."editorial_probe_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages" ADD CONSTRAINT "editorial_probe_pages_published_version_id_editorial_probe_pages_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."editorial_probe_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages" ADD CONSTRAINT "editorial_probe_pages_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages" ADD CONSTRAINT "editorial_probe_pages_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages_locales" ADD CONSTRAINT "editorial_probe_pages_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages_versions" ADD CONSTRAINT "editorial_probe_pages_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages_versions" ADD CONSTRAINT "editorial_probe_pages_versions_parent_id_editorial_probe_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_pages_versions_locales" ADD CONSTRAINT "editorial_probe_pages_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_pages_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts" ADD CONSTRAINT "editorial_probe_posts_latest_version_id_editorial_probe_posts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."editorial_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts" ADD CONSTRAINT "editorial_probe_posts_published_version_id_editorial_probe_posts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."editorial_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts" ADD CONSTRAINT "editorial_probe_posts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts" ADD CONSTRAINT "editorial_probe_posts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts_locales" ADD CONSTRAINT "editorial_probe_posts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts_versions" ADD CONSTRAINT "editorial_probe_posts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts_versions" ADD CONSTRAINT "editorial_probe_posts_versions_parent_id_editorial_probe_posts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_probe_posts_versions_locales" ADD CONSTRAINT "editorial_probe_posts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."editorial_probe_posts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_menu_published_version_unique" ON "editorial_probe_menu" USING btree ("published_version_id") WHERE "editorial_probe_menu"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "editorial_probe_menu_items_parent_idx" ON "editorial_probe_menu_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_menu_items_locales_parent_locale_unique" ON "editorial_probe_menu_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "editorial_probe_menu_versions_parent_idx" ON "editorial_probe_menu_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "editorial_probe_menu_versions_items_parent_idx" ON "editorial_probe_menu_versions_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_menu_versions_items_locales_parent_loc_acb65e58" ON "editorial_probe_menu_versions_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "editorial_probe_notes_updated_at_idx" ON "editorial_probe_notes" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_notes_locales_parent_locale_unique" ON "editorial_probe_notes_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "editorial_probe_pages_status_idx" ON "editorial_probe_pages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "editorial_probe_pages_updated_at_idx" ON "editorial_probe_pages" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_pages_published_version_unique" ON "editorial_probe_pages" USING btree ("published_version_id") WHERE "editorial_probe_pages"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_pages_locales_parent_locale_unique" ON "editorial_probe_pages_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_pages_locales_locale_slug_unique" ON "editorial_probe_pages_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "editorial_probe_pages_versions_slug_idx" ON "editorial_probe_pages_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "editorial_probe_pages_versions_parent_idx" ON "editorial_probe_pages_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_pages_versions_locales_parent_locale_unique" ON "editorial_probe_pages_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "editorial_probe_pages_versions_locales_locale_slug_idx" ON "editorial_probe_pages_versions_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "editorial_probe_posts_status_idx" ON "editorial_probe_posts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "editorial_probe_posts_updated_at_idx" ON "editorial_probe_posts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_posts_published_version_unique" ON "editorial_probe_posts" USING btree ("published_version_id") WHERE "editorial_probe_posts"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_posts_locales_parent_locale_unique" ON "editorial_probe_posts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_posts_locales_locale_slug_unique" ON "editorial_probe_posts_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "editorial_probe_posts_versions_slug_idx" ON "editorial_probe_posts_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "editorial_probe_posts_versions_parent_idx" ON "editorial_probe_posts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_probe_posts_versions_locales_parent_locale_unique" ON "editorial_probe_posts_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "editorial_probe_posts_versions_locales_locale_slug_idx" ON "editorial_probe_posts_versions_locales" USING btree ("locale","slug");