-- The fork's skill toolkits go with their workspace like its skills (0094_workspace_foreign_keys). The server
-- before this one still runs: until the key is there, nothing is added to a workspace or deleted.
LOCK TABLE "workspaces" IN EXCLUSIVE MODE;--> statement-breakpoint
LOCK TABLE "skill_toolkits" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "skill_toolkits" ADD COLUMN "workspace_id" text GENERATED ALWAYS AS (case when scope like 'ws:%' then substr(scope, 4) end) STORED;--> statement-breakpoint
-- What a workspace deleted earlier left behind goes first: the key below would refuse it.
DELETE FROM "skill_toolkits" WHERE "workspace_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "workspaces" WHERE "workspaces"."id" = "skill_toolkits"."workspace_id");--> statement-breakpoint
ALTER TABLE "skill_toolkits" ADD CONSTRAINT "skill_toolkits_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_toolkits_workspace_idx" ON "skill_toolkits" USING btree ("workspace_id");
