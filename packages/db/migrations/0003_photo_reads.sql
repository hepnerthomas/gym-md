ALTER TABLE "extraction_runs" ALTER COLUMN "submission_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "extraction_runs_started_at_idx" ON "extraction_runs" USING btree ("started_at");