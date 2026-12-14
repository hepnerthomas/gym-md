CREATE TYPE "public"."asset_kind" AS ENUM('photo', 'frame');--> statement-breakpoint
CREATE TYPE "public"."claim_status" AS ENUM('pending', 'verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."freshness" AS ENUM('fresh', 'aging', 'stale');--> statement-breakpoint
CREATE TYPE "public"."submission_item_source" AS ENUM('model', 'user_added', 'user_edited', 'user_removed');--> statement-breakpoint
CREATE TYPE "public"."submission_source" AS ENUM('maps_bootstrap', 'member', 'owner');--> statement-breakpoint
CREATE TYPE "public"."submission_status" AS ENUM('processing', 'draft', 'confirmed', 'discarded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."verification" AS ENUM('unverified', 'member_verified', 'owner_verified');--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"kind" "asset_kind" NOT NULL,
	"storage_key" text NOT NULL,
	"phash" text,
	"frame_index" integer,
	"width" integer,
	"height" integer,
	"extraction_failed" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gym_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token" text NOT NULL,
	"status" "claim_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extraction_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"frames_sent" integer DEFAULT 0 NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gym_equipment" (
	"gym_id" uuid NOT NULL,
	"equipment_id" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"count_unknown" boolean DEFAULT false NOT NULL,
	"attributes_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confidence" real NOT NULL,
	"disputed" boolean DEFAULT false NOT NULL,
	"last_verified" timestamp with time zone NOT NULL,
	"evidence_asset_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"verification" "verification" DEFAULT 'unverified' NOT NULL,
	CONSTRAINT "gym_equipment_pkey" PRIMARY KEY("gym_id","equipment_id"),
	CONSTRAINT "gym_equipment_count_min" CHECK ("gym_equipment"."count" >= 1),
	CONSTRAINT "gym_equipment_confidence_range" CHECK ("gym_equipment"."confidence" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "gyms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"place_id" text,
	"city" text NOT NULL,
	"hours_json" jsonb,
	"peak_times" text,
	"freshness" "freshness" DEFAULT 'fresh' NOT NULL,
	"verification" "verification" DEFAULT 'unverified' NOT NULL,
	"search_doc" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gyms_lat_range" CHECK ("gyms"."lat" between -90 and 90),
	CONSTRAINT "gyms_lng_range" CHECK ("gyms"."lng" between -180 and 180)
);
--> statement-breakpoint
CREATE TABLE "submission_items" (
	"submission_id" uuid NOT NULL,
	"equipment_id" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"count_unknown" boolean DEFAULT false NOT NULL,
	"attributes_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confidence" real NOT NULL,
	"source" "submission_item_source" DEFAULT 'model' NOT NULL,
	"evidence_asset_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	CONSTRAINT "submission_items_pkey" PRIMARY KEY("submission_id","equipment_id"),
	CONSTRAINT "submission_items_count_min" CHECK ("submission_items"."count" >= 1),
	CONSTRAINT "submission_items_confidence_range" CHECK ("submission_items"."confidence" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gym_id" uuid NOT NULL,
	"contributor_email" text,
	"status" "submission_status" DEFAULT 'processing' NOT NULL,
	"source" "submission_source" DEFAULT 'member' NOT NULL,
	"notes" text,
	"hours_json" jsonb,
	"peak_times" text,
	"frames_total" integer DEFAULT 0 NOT NULL,
	"frames_done" integer DEFAULT 0 NOT NULL,
	"error" text,
	"unknown_items" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gym_equipment" ADD CONSTRAINT "gym_equipment_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_items" ADD CONSTRAINT "submission_items_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_gym_id_gyms_id_fk" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assets_storage_key_key" ON "assets" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "assets_submission_id_frame_index_idx" ON "assets" USING btree ("submission_id","frame_index");--> statement-breakpoint
CREATE UNIQUE INDEX "claims_token_key" ON "claims" USING btree ("token");--> statement-breakpoint
CREATE INDEX "claims_gym_id_idx" ON "claims" USING btree ("gym_id");--> statement-breakpoint
CREATE INDEX "extraction_runs_submission_id_idx" ON "extraction_runs" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "gym_equipment_equipment_id_idx" ON "gym_equipment" USING btree ("equipment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gyms_slug_key" ON "gyms" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "gyms_place_id_key" ON "gyms" USING btree ("place_id");--> statement-breakpoint
CREATE INDEX "gyms_city_idx" ON "gyms" USING btree ("city");--> statement-breakpoint
CREATE INDEX "gyms_search_doc_idx" ON "gyms" USING gin ("search_doc");--> statement-breakpoint
CREATE INDEX "gyms_location_idx" ON "gyms" USING gist ((ST_SetSRID(ST_MakePoint("lng", "lat"), 4326)::geography));--> statement-breakpoint
CREATE INDEX "submissions_gym_id_status_idx" ON "submissions" USING btree ("gym_id","status");--> statement-breakpoint
CREATE INDEX "submissions_status_idx" ON "submissions" USING btree ("status");