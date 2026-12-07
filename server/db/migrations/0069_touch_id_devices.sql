CREATE TABLE "touch_id_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"secret_hash" text NOT NULL,
	"created_at" bigint NOT NULL,
	"last_used_at" bigint
);
--> statement-breakpoint
CREATE INDEX "touch_id_devices_user_idx" ON "touch_id_devices" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "touch_id_devices_hash_idx" ON "touch_id_devices" USING btree ("secret_hash");