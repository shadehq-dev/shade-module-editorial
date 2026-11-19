CREATE TABLE "editorial_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid,
	"mentions" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "editorial_comments_body_check" CHECK (char_length("editorial_comments"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "editorial_outdated_translations" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "editorial_outdated_translations_collection_entry_id_locale_path_pk" PRIMARY KEY("collection","entry_id","locale","path")
);
--> statement-breakpoint
CREATE TABLE "editorial_release_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"release_id" uuid NOT NULL,
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"action" text DEFAULT 'publish' NOT NULL,
	"version_id" text,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editorial_release_entries_action_check" CHECK ("editorial_release_entries"."action" in ('publish', 'unpublish'))
);
--> statement-breakpoint
CREATE TABLE "editorial_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	CONSTRAINT "editorial_releases_status_check" CHECK ("editorial_releases"."status" in ('open', 'published'))
);
--> statement-breakpoint
CREATE TABLE "editorial_review_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"version_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text,
	"comment" text,
	"submitted_by" uuid,
	"reviewed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "editorial_review_requests_status_check" CHECK ("editorial_review_requests"."status" in ('pending', 'approved', 'sent-back', 'withdrawn', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "editorial_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_type" text NOT NULL,
	"collection" text DEFAULT '' NOT NULL,
	"target_id" text NOT NULL,
	"action" text NOT NULL,
	"version_id" text,
	"run_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"member_run" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"ran_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "editorial_schedules_status_check" CHECK ("editorial_schedules"."status" in ('pending', 'running', 'done', 'failed', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "editorial_text_marks" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "editorial_text_marks_collection_entry_id_locale_path_pk" PRIMARY KEY("collection","entry_id","locale","path")
);
--> statement-breakpoint
CREATE TABLE "editorial_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"field_path" text,
	"kind" text DEFAULT 'comment' NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editorial_threads_kind_check" CHECK ("editorial_threads"."kind" in ('comment', 'review'))
);
--> statement-breakpoint
CREATE TABLE "editorial_trashed_entries" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"trashed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editorial_trashed_entries_collection_entry_id_pk" PRIMARY KEY("collection","entry_id")
);
--> statement-breakpoint
ALTER TABLE "editorial_comments" ADD CONSTRAINT "editorial_comments_thread_id_editorial_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."editorial_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_comments" ADD CONSTRAINT "editorial_comments_author_id_team_members_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_release_entries" ADD CONSTRAINT "editorial_release_entries_release_id_editorial_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."editorial_releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_release_entries" ADD CONSTRAINT "editorial_release_entries_added_by_team_members_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_releases" ADD CONSTRAINT "editorial_releases_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_releases" ADD CONSTRAINT "editorial_releases_published_by_team_members_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_review_requests" ADD CONSTRAINT "editorial_review_requests_submitted_by_team_members_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_review_requests" ADD CONSTRAINT "editorial_review_requests_reviewed_by_team_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_schedules" ADD CONSTRAINT "editorial_schedules_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_threads" ADD CONSTRAINT "editorial_threads_resolved_by_team_members_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_threads" ADD CONSTRAINT "editorial_threads_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "editorial_comments_thread_idx" ON "editorial_comments" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_release_entries_item_idx" ON "editorial_release_entries" USING btree ("release_id","collection","entry_id");--> statement-breakpoint
CREATE INDEX "editorial_release_entries_entry_idx" ON "editorial_release_entries" USING btree ("collection","entry_id");--> statement-breakpoint
CREATE INDEX "editorial_releases_status_idx" ON "editorial_releases" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_review_requests_pending_idx" ON "editorial_review_requests" USING btree ("collection","entry_id") WHERE "editorial_review_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "editorial_review_requests_entry_idx" ON "editorial_review_requests" USING btree ("collection","entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "editorial_schedules_pending_idx" ON "editorial_schedules" USING btree ("target_type","collection","target_id","action") WHERE "editorial_schedules"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "editorial_schedules_due_idx" ON "editorial_schedules" USING btree ("run_at") WHERE "editorial_schedules"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "editorial_threads_entry_idx" ON "editorial_threads" USING btree ("collection","entry_id","created_at");