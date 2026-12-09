CREATE TABLE "code_baselines" (
	"frame_id" text PRIMARY KEY NOT NULL,
	"canvas_id" text NOT NULL,
	"html" text NOT NULL,
	"tokens" jsonb NOT NULL,
	"set_at" bigint NOT NULL,
	"set_by" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "code_baselines_canvas_idx" ON "code_baselines" USING btree ("canvas_id");