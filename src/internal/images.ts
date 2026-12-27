import { createHash } from "node:crypto";

/**
 * A PNG, a JPEG, a GIF or a WebP, up to where the picture itself begins. As an app's icon, the test
 * guild refused a file cut before that and took a PNG cut after it (2026-12-26).
 */
const PICTURE =
  /^(?:\x89PNG.*IDAT|\xff\xd8\xff.*\xff\xda|GIF8.*,|RIFF.{4}WEBPVP8)/s;

/**
 * What a picture in a request changes: its new hash, null to take the picture away, or undefined to
 * leave it alone. `broken` is a data URI without a picture in it, whatever type it claims. Checked
 * on the test guild on 2026-12-26, where the same image gave the same hash too.
 */
export function pictureFrom(value: unknown): {
  hash?: string | null;
  broken?: true;
} {
  if (value === null || value === "") return { hash: null };
  if (typeof value !== "string" || !value.startsWith("data:")) return {};
  const image = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (!PICTURE.test(image.toString("latin1")))
    return { hash: null, broken: true };
  return { hash: createHash("md5").update(image).digest("hex") };
}
