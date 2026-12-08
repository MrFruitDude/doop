CREATE TABLE "image_generations" (
	"asset_id" text PRIMARY KEY NOT NULL,
	"parent_asset_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"kind" text NOT NULL,
	"model" text NOT NULL,
	"prompt" text,
	"interaction_id" text,
	"payer_id" text,
	"billed_to" text NOT NULL,
	"usage" jsonb,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "image_generations_payer_idx" ON "image_generations" USING btree ("payer_id");--> statement-breakpoint
CREATE INDEX "image_generations_billed_idx" ON "image_generations" USING btree ("billed_to","created_at");