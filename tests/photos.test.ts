import { describe, expect, it } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { advanceClock, errorCode, firstPage, freezeClock, hammer, newTest, signUp, type T } from "./setup";

// Listing photos live in Convex file storage. The server checks every upload
// before a listing points at it, and deletes files nothing points at.

freezeClock();

const upload = (t: T, type = "image/webp", bytes = 1024) =>
  t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(bytes)], { type })));
const exists = (t: T, id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);

describe("listing photos", () => {
  it("needs a sign-in to get an upload URL", async () => {
    const t = newTest();
    expect(await errorCode(t.mutation(api.tools.generateUploadUrl, {}))).toBe("UNAUTHENTICATED");
    const alice = await signUp(t, "Alice");
    expect(await errorCode(alice.as.mutation(api.tools.generateUploadUrl, {}))).toBe("NO_ERROR");
  });

  it("shows an attached photo in the catalogue and on My listings", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const photoId = await upload(t);
    await alice.as.mutation(api.tools.create, { ...hammer, photoId });
    const [tool] = (await alice.as.query(api.tools.list, firstPage)).page;
    expect(tool.photoUrl).toEqual(expect.any(String));
    const [mine] = await alice.as.query(api.tools.myListings, {});
    expect(mine.photoUrl).toBe(tool.photoUrl);
  });

  it("refuses files that aren't small raster images; cleanup deletes them", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const svg = await upload(t, "image/svg+xml");
    const html = await upload(t, "text/html");
    const huge = await upload(t, "image/jpeg", 5 * 1024 * 1024 + 1);
    for (const photoId of [svg, html, huge]) {
      expect(await errorCode(alice.as.mutation(api.tools.create, { ...hammer, photoId }))).toBe("INVALID_INPUT");
    }
    advanceClock(2 * 60 * 60_000);
    await t.mutation(internal.photos.deleteUnused, {});
    for (const photoId of [svg, html, huge]) expect(await exists(t, photoId)).toBe(false);
  });

  it("won't let a second listing point at someone else's photo", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const mallory = await signUp(t, "Mallory");
    const photoId = await upload(t);
    await alice.as.mutation(api.tools.create, { ...hammer, photoId });
    expect(await errorCode(mallory.as.mutation(api.tools.create, { ...hammer, photoId }))).toBe("INVALID_INPUT");
  });

  it("deletes the old file when a photo is replaced or removed, and with the listing", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const first = await upload(t);
    const toolId = await alice.as.mutation(api.tools.create, { ...hammer, photoId: first });

    const second = await upload(t);
    await alice.as.mutation(api.tools.update, { ...hammer, toolId, photoId: second });
    expect(await exists(t, first)).toBe(false);

    await alice.as.mutation(api.tools.update, { ...hammer, toolId }); // no photo argument: keep it
    expect(await exists(t, second)).toBe(true);

    await alice.as.mutation(api.tools.update, { ...hammer, toolId, removePhoto: true });
    expect(await exists(t, second)).toBe(false);

    const third = await upload(t);
    await alice.as.mutation(api.tools.update, { ...hammer, toolId, photoId: third });
    await alice.as.mutation(api.tools.remove, { toolId });
    expect(await exists(t, third)).toBe(false);
  });

  it("cleans up uploads that never got attached, after an hour", async () => {
    const t = newTest();
    const alice = await signUp(t, "Alice");
    const attached = await upload(t);
    await alice.as.mutation(api.tools.create, { ...hammer, photoId: attached });
    const abandoned = await upload(t);
    const fresh = async () => {
      advanceClock(2 * 60 * 60_000);
      return upload(t);
    };
    const justUploaded = await fresh();

    expect(await t.mutation(internal.photos.deleteUnused, {})).toEqual({ checked: 2, deleted: 1 });
    expect(await exists(t, abandoned)).toBe(false);
    expect(await exists(t, attached)).toBe(true);
    expect(await exists(t, justUploaded)).toBe(true); // still within the grace hour
  });
});
