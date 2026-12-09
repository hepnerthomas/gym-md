ALTER TABLE "gyms" ALTER COLUMN "lat" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gyms" ALTER COLUMN "lng" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gyms" ADD COLUMN "maps_url" text;