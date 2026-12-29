import { ChannelType } from "discord-api-types/v10";
import type { RestResponse } from "./rest.js";
import { isVoiceRegion } from "./voice-regions.js";

// The form error Discord answers for a request's bad fields (400 + 50035), and what's wrong with a
// value on its own: too long, out of range, not an id. The codes and messages are the test guild's
// answers of 2026-12-29, unless marked inferred.

/** What's wrong with one field of a request. */
export type Problem = {
  path: (string | number)[];
  message: string;
  /** Discord's name for it. Left out, it's the one for a value that's too long. */
  code?: string;
};

export const REQUIRED = {
  code: "BASE_TYPE_REQUIRED",
  message: "This field is required",
};

/**
 * How long Discord finds a text, without the spaces around it: an emoji counts for one, not for the
 * two or more JavaScript gives it (test guild, 2026-12-29).
 */
export const lengthOf = (text: unknown): number =>
  [...String(text ?? "").trim()].length;

export const tooLong = (
  path: Problem["path"],
  value: unknown,
  max: number,
): Problem[] =>
  (Array.isArray(value) ? value.length : lengthOf(value)) > max
    ? [{ path, message: `Must be ${max} or fewer in length.` }]
    : [];

/** A text, without the spaces around it, or a list whose length isn't between `min` and `max`. */
export function badLength(
  path: Problem["path"],
  value: unknown,
  min: number,
  max: number,
): Problem[] {
  const length = Array.isArray(value) ? value.length : lengthOf(value);
  return length >= min && length <= max
    ? []
    : [
        {
          path,
          code: "BASE_TYPE_BAD_LENGTH",
          message: `Must be between ${min} and ${max} in length.`,
        },
      ];
}

export type Fields = Record<string, unknown>;
export const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const NOT_A_MODEL = {
  code: "MODEL_TYPE_CONVERT",
  message: "Expected an object/dictionary.",
};

/**
 * `value` as a list of `min` to `max` objects. Discord reads an object as the list of its keys, and
 * checks no item of a list that's too long or too short.
 */
export function listOf(
  path: Problem["path"],
  value: unknown,
  problems: Problem[],
  { min = 0, max = Infinity } = {},
): Fields[] {
  if (value == null) return [];
  const items = Array.isArray(value)
    ? value
    : isObject(value)
      ? Object.keys(value)
      : undefined;
  if (!items) {
    problems.push({
      path,
      code: "LIST_TYPE_CONVERT",
      message: "Only iterables may be used in a ListType",
    });
    return [];
  }
  const length = min
    ? badLength(path, items, min, max)
    : tooLong(path, items, max);
  if (length.length) {
    problems.push(...length);
    return [];
  }
  const wrong = items.flatMap((item, i) =>
    isObject(item) ? [] : [{ path: [...path, i], ...NOT_A_MODEL }],
  );
  problems.push(...wrong);
  return wrong.length ? [] : items;
}

/** A number that isn't one, or isn't between `min` and `max`. `type` is what Discord calls it. */
export function outOfRange(
  path: Problem["path"],
  value: unknown,
  min: number,
  max: number,
  type = "int",
): Problem[] {
  if (value == null) return [];
  const n = typeof value === "string" && !value.trim() ? NaN : Number(value);
  if (!Number.isInteger(n))
    return [
      {
        path,
        code: "NUMBER_TYPE_COERCE",
        message: `Value "${value}" is not ${type}.`,
      },
    ];
  if (n < min)
    return [
      {
        path,
        code: "NUMBER_TYPE_MIN",
        message: `${type} value should be greater than or equal to ${min}.`,
      },
    ];
  return n > max
    ? [
        {
          path,
          code: "NUMBER_TYPE_MAX",
          message: `${type} value should be less than or equal to ${max}.`,
        },
      ]
    : [];
}

/**
 * An id that isn't a snowflake, such as `undefined` or a name. The test guild answered this for a
 * channel, message, member, role, emoji, sticker, webhook and overwrite in the path, and for
 * `after`, `recipient_id` and a reply's `message_id` (2026-12-29); for other ids it's inferred.
 */
export const idProblems = (path: Problem["path"], id: unknown): Problem[] => {
  if (id == null) return [{ path, ...REQUIRED }];
  if (!/^-?\d+$/.test(String(id)))
    return [
      {
        path,
        code: "NUMBER_TYPE_COERCE",
        message: `Value "${id}" is not snowflake.`,
      },
    ];
  const n = BigInt(String(id));
  const over = n > 2n ** 63n - 1n;
  if (n >= 0n && !over) return [];
  return [
    {
      path,
      code: over ? "NUMBER_TYPE_MAX" : "NUMBER_TYPE_MIN",
      message: `snowflake value should be ${over ? `less than or equal to ${2n ** 63n - 1n}` : "greater than or equal to 0"}.`,
    },
  ];
};

// interactions/receiving-and-responding#interaction-response-object-modal: title max 45 characters,
// custom_id 1-100, "Between 1 and 5 (inclusive) components". discord.js's ModalBuilder doesn't check
// the 5, so a bot can send 6. The field codes are inferred, as above.
export function modalLimitError(body: unknown): RestResponse | undefined {
  const modal = (body ?? {}) as {
    title?: unknown;
    custom_id?: unknown;
    components?: unknown[];
  };
  const problems: Problem[] = [];
  if (typeof modal.title === "string" && lengthOf(modal.title) > 45)
    problems.push({
      path: ["title"],
      message: "Must be 45 or fewer in length.",
    });
  if (typeof modal.custom_id === "string" && [...modal.custom_id].length > 100)
    problems.push({
      path: ["custom_id"],
      message: "Must be 100 or fewer in length.",
    });
  if ((modal.components?.length ?? 0) > 5)
    problems.push({
      path: ["components"],
      message: "Must be 5 or fewer in length.",
    });
  return formError(problems);
}

// receiving-and-responding#interaction-response-object-autocomplete: "max of 25 choices". A choice's
// name and value are 1-100 characters (application-commands#application-command-option-choice-structure).
export function choicesLimitError(body: unknown): RestResponse | undefined {
  const choices =
    ((body ?? {}) as { choices?: { name?: unknown; value?: unknown }[] })
      .choices ?? [];
  const problems: Problem[] = [];
  if (choices.length > 25)
    problems.push({
      path: ["choices"],
      message: "Must be 25 or fewer in length.",
    });
  choices.forEach((choice, i) => {
    if (typeof choice.name === "string" && lengthOf(choice.name) > 100)
      problems.push({
        path: ["choices", i, "name"],
        message: "Must be 100 or fewer in length.",
      });
    if (typeof choice.value === "string" && lengthOf(choice.value) > 100)
      problems.push({
        path: ["choices", i, "value"],
        message: "Must be 100 or fewer in length.",
      });
  });
  return formError(problems);
}

// resources/channel#start-thread-from-message and #modify-channel-json-params-thread: a thread's
// name is 1-100 characters, without the spaces around it (test guild, 2026-12-29).
export function threadNameError(
  name: unknown,
  field = "name",
): RestResponse | undefined {
  if (typeof name !== "string") return undefined;
  return formError(badLength([field], name, 1, 100));
}

/**
 * resources/channel#thread-metadata-object: `auto_archive_duration` "can be set to: 60, 1440, 4320,
 * 10080". The test guild answered 5 with this code and message, in a new thread and in an edit (2026-12-27).
 */
export function threadDurationError(
  value: unknown,
  field = "auto_archive_duration",
): RestResponse | undefined {
  if (value == null || [60, 1440, 4320, 10_080].includes(Number(value)))
    return undefined;
  return formError([notInEnum(field, value)]);
}

export const notInEnum = (
  field: string | Problem["path"],
  value: unknown,
): Problem => ({
  path: [field].flat(),
  code: "ENUM_TYPE_COERCE",
  message: `Value "${value}" is not a valid enum value.`,
});

// resources/channel#modify-channel-json-params-guild-channel: name 1-100 characters, topic 0-1024
// (4096 in a forum), rate_limit_per_user 0-21600. Field codes as the test guild answered (2026-12-29).
export function channelEditError(
  body: {
    name?: unknown;
    topic?: unknown;
    rate_limit_per_user?: unknown;
    position?: unknown;
    user_limit?: unknown;
    bitrate?: unknown;
    rtc_region?: unknown;
    video_quality_mode?: unknown;
    type?: unknown;
  },
  /** Where the channel is in the request, when it holds several. */
  at: number[] = [],
): RestResponse | undefined {
  const problems: Problem[] = [];
  const { name, topic, rate_limit_per_user: slowmode } = body;
  if (typeof name === "string") {
    problems.push(...badLength(["name"], name, 1, 100));
    if (!name.trim())
      problems.push({
        path: ["name"],
        code: "CHANNEL_NAME_INVALID",
        message: 'Channel name cannot be ""',
      });
  }
  const longest = body.type === ChannelType.GuildForum ? 4096 : 1024;
  if (typeof topic === "string" && topic.length > longest)
    problems.push({
      path: ["topic"],
      message: `Must be ${longest} or fewer in length.`,
    });
  problems.push(...outOfRange(["rate_limit_per_user"], slowmode, 0, 21600));
  // Create Guild Channel and Modify Channel: "the user limit of the voice or stage channel, max of 99
  // for voice channels and 10,000 for stage channels", "the bitrate (in bits); min 8000", up to 96000
  // in a server without boosts and 64000 in a stage. Discord takes no position below 0.
  const isStage = body.type === ChannelType.GuildStageVoice;
  const range = (field: keyof typeof body, min: number, max = 2 ** 31 - 1) =>
    problems.push(
      ...outOfRange([...at, field], body[field], min, max, "int32"),
    );
  range("position", 0);
  range("user_limit", 0, isStage ? 10_000 : 99);
  range("bitrate", 8000, isStage ? 64_000 : 96_000);
  range("video_quality_mode", 1, 2);
  // A region Discord doesn't have got 50035 from the test guild (2026-12-27).
  if (body.rtc_region != null && !isVoiceRegion(body.rtc_region))
    problems.push({
      path: ["rtc_region"],
      code: "BASE_TYPE_CHOICES",
      message: "Value must be one of the voice regions.",
    });
  return formError(problems);
}

/** 50035 Invalid Form Body naming each problem's field, or undefined when there's none. */
export function formError(problems: [Problem, ...Problem[]]): RestResponse;
export function formError(problems: Problem[]): RestResponse | undefined;
export function formError(problems: Problem[]): RestResponse | undefined {
  if (problems.length === 0) return undefined;
  const errors: Record<string, unknown> = {};
  for (const { path, message, code = "BASE_TYPE_MAX_LENGTH" } of problems) {
    let node = errors;
    for (const key of path) node = (node[String(key)] ??= {}) as typeof node;
    // oxlint-disable-next-line no-underscore-dangle -- Discord's error body names it `_errors`
    ((node._errors ??= []) as unknown[]).push({ code, message });
  }
  return {
    status: 400,
    body: { message: "Invalid Form Body", code: 50035, errors },
  };
}
