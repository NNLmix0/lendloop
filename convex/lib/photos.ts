import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";

/**
 * Raster formats a browser shows in <img> and nothing else: no SVG (it can
 * carry script) and no HEIC (most browsers can't show it). The client
 * re-encodes photos to WebP or JPEG before uploading anyway.
 */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Checks an uploaded file before a listing points at it: it must exist, be a
 * small raster image, and not already belong to another listing (deleting
 * that listing would otherwise delete someone else's photo). A refused file
 * stays unattached, so the hourly cleanup (photos.deleteUnused) removes it:
 * deleting it here would be rolled back with the rest of the failed mutation.
 */
export async function assertUsablePhoto(ctx: MutationCtx, photoId: Id<"_storage">) {
  const file = await ctx.db.system.get(photoId);
  if (!file) throw appError("INVALID_INPUT", "That photo upload has expired. Please choose it again.");
  const typeOk = (PHOTO_TYPES as readonly string[]).includes(file.contentType ?? "");
  if (!typeOk || file.size > PHOTO_MAX_BYTES) {
    throw appError("INVALID_INPUT", "Photos must be JPEG, PNG or WebP images of up to 5 MB.");
  }
  const owner = await ctx.db
    .query("tools")
    .withIndex("by_photo", (q) => q.eq("photoId", photoId))
    .first();
  if (owner) throw appError("INVALID_INPUT", "That photo is already used by a listing.");
}

/**
 * The URL of a listing's photo, served by Convex file storage. It is only handed
 * to signed-in users, but the URL itself needs no sign-in and lasts until the
 * file is deleted, so photos must not show anything private.
 */
export async function photoUrl(ctx: QueryCtx, photoId: Id<"_storage"> | undefined) {
  return photoId ? await ctx.storage.getUrl(photoId) : null;
}
