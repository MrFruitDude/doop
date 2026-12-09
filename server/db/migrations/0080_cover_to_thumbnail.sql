-- The fork's "Set as canvas thumbnail" (0076_canvas_cover) is upstream's "Set as thumbnail" (0072_canvas_previews):
-- carry each picked cover over, unless a thumbnail was already picked, then drop the fork's column.
UPDATE "canvases" SET "thumbnail_frame_id" = "cover_frame_id" WHERE "thumbnail_frame_id" IS NULL AND "cover_frame_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "canvases" DROP COLUMN "cover_frame_id";
