CREATE TABLE "actor_cleanups" (
	"canvas_id" text PRIMARY KEY NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feature_flags" (
	"flag" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "feature_flags_flag_user_id_pk" PRIMARY KEY("flag","user_id")
);
--> statement-breakpoint
CREATE TABLE "property_edits" (
	"canvas_id" text NOT NULL,
	"request_id" text NOT NULL,
	"digest" text NOT NULL,
	"version" bigint NOT NULL,
	"changed" boolean NOT NULL,
	"inverse" text,
	"expires_at" bigint NOT NULL,
	CONSTRAINT "property_edits_canvas_id_request_id_pk" PRIMARY KEY("canvas_id","request_id")
);
--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "print_colors" jsonb;--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "decision_capture_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "frame_store" text;--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "pending_actor_revoke" text;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "author_kind" text;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "edited_at" bigint;--> statement-breakpoint
ALTER TABLE "components" ADD COLUMN "community_origin" jsonb;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "ran_on" text;--> statement-breakpoint
ALTER TABLE "frames" ADD COLUMN "asset_refs_pending" boolean;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "ran_on" text;--> statement-breakpoint
CREATE INDEX "property_edits_expiry_idx" ON "property_edits" USING btree ("canvas_id","expires_at");--> statement-breakpoint
CREATE INDEX "canvases_owner_idx" ON "canvases" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "canvases_workspace_idx" ON "canvases" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "canvases_pending_actor_revoke_idx" ON "canvases" USING btree ("id") WHERE "canvases"."pending_actor_revoke" is not null;--> statement-breakpoint
CREATE INDEX "canvases_link_access_idx" ON "canvases" USING btree ("link_access");