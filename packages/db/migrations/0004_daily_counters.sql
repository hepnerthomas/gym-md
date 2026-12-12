CREATE TABLE "daily_counters" (
	"name" text NOT NULL,
	"day" date NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "daily_counters_name_day_pk" PRIMARY KEY("name","day")
);
