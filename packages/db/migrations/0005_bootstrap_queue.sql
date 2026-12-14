CREATE TABLE "bootstrap_queue" (
	"place_id" text PRIMARY KEY NOT NULL,
	"city" text NOT NULL,
	"rank" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"slug" text,
	"items" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD COLUMN "origin" text;--> statement-breakpoint
CREATE INDEX "bootstrap_queue_city_status_idx" ON "bootstrap_queue" USING btree ("city","status","rank");