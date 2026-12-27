import { createHash } from "node:crypto";
import { formError } from "./limits.js";
import type { RestResponse } from "./rest.js";

/**
 * How a PNG, a JPEG, a GIF and a WebP file start, in hex. docs.discord.food/reference#cdn-data names
 * the first three; WebP is inferred.
 */
const SIGNATURES = /^(?:89504e47|ffd8ff|47494638|52494646.{8}57454250)/;

/**
 * What a request's `field` does to a picture: its new hash, null to take it away, or undefined to
 * leave it alone. The test guild refused a data URI without an image in it on 2026-12-26, whatever
 * type it claimed, and ignored any other value. The same image giving the same hash is inferred.
 */
export function pictureFrom(
  field: string,
  value: unknown,
): { hash?: string | null; answer?: RestResponse } {
  if (value === null) return { hash: null };
  if (typeof value !== "string" || !value.startsWith("data:")) return {};
  const image = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (!SIGNATURES.test(image.subarray(0, 12).toString("hex")))
    return {
      answer: formError([
        { path: [field], code: "IMAGE_INVALID", message: "Invalid image data" },
      ]),
    };
  return { hash: createHash("md5").update(image).digest("hex") };
}
