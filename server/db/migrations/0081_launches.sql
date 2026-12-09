CREATE TABLE "launches" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"team_name" text NOT NULL,
	"slug" text NOT NULL,
	"admin_email" text NOT NULL,
	"join_domain" text,
	"target" text,
	"region" text,
	"target_account" text,
	"target_token" text,
	"target_state" jsonb,
	"address" jsonb NOT NULL,
	"sign_in" jsonb NOT NULL,
	"invites" text NOT NULL,
	"status" text NOT NULL,
	"steps" jsonb NOT NULL,
	"code_hash" text,
	"pending_code" text,
	"claimed_at" bigint,
	"tunnel_id" text,
	"custom_hostname_id" text,
	"relay_client_id" text,
	"notify" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"ready_at" bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX "launches_slug_idx" ON "launches" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "launches_code_idx" ON "launches" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "launches_relay_client_idx" ON "launches" USING btree ("relay_client_id");--> statement-breakpoint
CREATE INDEX "launches_owner_idx" ON "launches" USING btree ("owner_id");