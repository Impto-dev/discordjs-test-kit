import { ChannelType, Locale } from "discord-api-types/v10";
import { pictureFrom } from "./images.js";
import {
  badLength,
  formError,
  notInEnum,
  REQUIRED,
  tooLong,
  type Problem,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { featuresOf } from "./payloads.js";
import { respond, type RestResponse } from "./rest.js";
import type { GuildRecord, GuildSettings } from "./state.js";

// What a bot changes with Modify Guild (resources/guild#modify-guild), as the test guild answered
// each field on 2026-12-29. Null puts a setting back; a channel the guild doesn't have clears it.

/** The numbers each setting takes. */
const LEVELS = {
  verification_level: [0, 1, 2, 3, 4],
  default_message_notifications: [0, 1],
  explicit_content_filter: [0, 1, 2],
  afk_timeout: [60, 300, 900, 1800, 3600],
} as const;
/** The channels a setting names, and their type. */
const CHANNELS = {
  afk_channel_id: ChannelType.GuildVoice,
  system_channel_id: ChannelType.GuildText,
  rules_channel_id: ChannelType.GuildText,
  safety_alerts_channel_id: ChannelType.GuildText,
  public_updates_channel_id: ChannelType.GuildText,
} as const;
/** The system channel flags Discord has: it keeps those bits of what's sent. */
const SYSTEM_FLAGS = 5759;

export function guildEdit(
  mock: DiscordMock,
  guild: GuildRecord,
  body: Record<string, unknown>,
  isAdmin: boolean,
):
  | { answer: RestResponse; changes?: undefined }
  | { answer?: undefined; changes: { name?: string } & GuildSettings } {
  const { rest, state } = mock;
  const problems: Problem[] = [];
  const changes: { name?: string } & GuildSettings = {};

  if ("name" in body) {
    const name = String(body.name ?? "").trim();
    problems.push(
      ...(body.name === null
        ? [{ path: ["name"], ...REQUIRED }]
        : badLength(["name"], name, 2, 100)),
    );
    changes.name = name;
  }
  for (const [field, levels] of Object.entries(LEVELS)) {
    if (!(field in body)) continue;
    const key = field as keyof typeof LEVELS;
    const level = Number(body[field] ?? (key === "afk_timeout" ? 300 : 0));
    if (!(levels as readonly number[]).includes(level))
      problems.push(notInEnum(field, body[field]));
    changes[key] = level;
  }
  for (const [field, type] of Object.entries(CHANNELS)) {
    if (!(field in body)) continue;
    const id = String(body[field] ?? "");
    const channel = guild.channelIds.includes(id)
      ? state.requireChannel(id)
      : undefined;
    if (channel && channel.type !== type)
      problems.push({
        path: [field],
        code: "INVALID_CHANNEL",
        message: "Channel is invalid.",
      });
    changes[field as keyof typeof CHANNELS] = channel ? id : null;
  }
  if ("system_channel_flags" in body)
    changes.system_channel_flags =
      Number(body.system_channel_flags ?? 0) & SYSTEM_FLAGS;
  if ("preferred_locale" in body) {
    const locale = body.preferred_locale ?? Locale.EnglishUS;
    if (!Object.values<unknown>(Locale).includes(locale))
      problems.push(notInEnum("preferred_locale", locale));
    changes.preferred_locale = String(locale);
  }
  if ("description" in body) {
    problems.push(...tooLong(["description"], body.description, 300));
    changes.description = (body.description as string | null) || null;
  }
  if ("premium_progress_bar_enabled" in body)
    changes.premium_progress_bar_enabled = !!body.premium_progress_bar_enabled;
  if ("icon" in body) {
    const { hash, broken } = pictureFrom(body.icon);
    if (broken)
      return { answer: rest.gap("a server icon without a picture in it") };
    if (hash !== undefined) changes.icon = hash;
  }

  const answer = formError(problems);
  if (answer) return { answer };
  // Refused to a bot with Manage Server; that Administrator is what it lacked is inferred.
  if ("public_updates_channel_id" in body && !isAdmin)
    return { answer: respond.missingPermissions() };
  // Other settings: a feature turned on or off, and who owns the server. The images only a boosted
  // server shows are taken and dropped, like any field Discord doesn't have.
  const features = (body.features ?? featuresOf(guild)) as string[];
  const known = new Set<string>(["COMMUNITY", "INVITES_DISABLED"]);
  if (
    [...known].some(
      (feature) =>
        features.includes(feature) !==
        featuresOf(guild).includes(feature as never),
    )
  )
    return { answer: rest.gap("turning a server feature on or off") };
  if (body.owner_id && body.owner_id !== guild.ownerId)
    return { answer: rest.gap("giving the server to another owner") };
  return { changes };
}
