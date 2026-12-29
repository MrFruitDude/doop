-- The fork's own tables that name an account get the keys 0096 gave upstream's: what was theirs goes with the account.
-- The server before this one still runs: until the keys are there, nothing is added to an account in these tables.
LOCK TABLE "user", "launches", "linked_accounts", "touch_id_devices" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
-- What an account deleted earlier left behind goes first: the keys below would refuse it.
DELETE FROM "launches" WHERE NOT EXISTS (SELECT 1 FROM "user" WHERE "user"."id" = "launches"."owner_id");--> statement-breakpoint
DELETE FROM "linked_accounts" WHERE NOT EXISTS (SELECT 1 FROM "user" WHERE "user"."id" = "linked_accounts"."user_id");--> statement-breakpoint
DELETE FROM "touch_id_devices" WHERE NOT EXISTS (SELECT 1 FROM "user" WHERE "user"."id" = "touch_id_devices"."user_id");--> statement-breakpoint
ALTER TABLE "launches" ADD CONSTRAINT "launches_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linked_accounts" ADD CONSTRAINT "linked_accounts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch_id_devices" ADD CONSTRAINT "touch_id_devices_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;