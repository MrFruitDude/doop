CREATE TABLE "actor_ticket_holders" (
	"user_id" text NOT NULL,
	"canvas_id" text NOT NULL,
	CONSTRAINT "actor_ticket_holders_user_id_canvas_id_pk" PRIMARY KEY("user_id","canvas_id")
);
--> statement-breakpoint
ALTER TABLE "actor_ticket_holders" ADD CONSTRAINT "actor_ticket_holders_canvas_id_canvases_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actor_ticket_canvas_idx" ON "actor_ticket_holders" USING btree ("canvas_id");