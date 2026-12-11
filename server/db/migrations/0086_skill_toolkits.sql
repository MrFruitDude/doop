CREATE TABLE "skill_toolkits" (
	"scope" text NOT NULL,
	"toolkit" text NOT NULL,
	"added_by" text NOT NULL,
	"added_at" bigint NOT NULL,
	CONSTRAINT "skill_toolkits_scope_toolkit_pk" PRIMARY KEY("scope","toolkit")
);
