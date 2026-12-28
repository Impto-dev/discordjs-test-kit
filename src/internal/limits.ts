import { ChannelType, ComponentType } from "discord-api-types/v10";
import type { RestResponse } from "./rest.js";
import { isVoiceRegion } from "./voice-regions.js";

// Discord's length and count limits, and the form error it answers past them.
// A message body's: discord-api-docs resources/message (Create Message params, "Embed Limits":
// inclusive, whitespace trimmed, 6000 combined) and components/reference (5 rows, 5 buttons or one
// select per row, custom_id 1-100, button label 80, select options 25). docs.discord.food/resources/message
// gives the same maxima. Discord answers 400 + 50035; the per-field `errors` codes and messages aren't
// documented, so the ones below are inferred, not checked.

/** What's wrong with one field of a request. */
export type Problem = {
  path: (string | number)[];
  message: string;
  /** Discord's name for it. Left out, it's the one for a value that's too long. */
  code?: string;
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
  if (typeof modal.title === "string" && modal.title.length > 45)
    problems.push({
      path: ["title"],
      message: "Must be 45 or fewer in length.",
    });
  if (typeof modal.custom_id === "string" && modal.custom_id.length > 100)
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
    if (typeof choice.name === "string" && choice.name.length > 100)
      problems.push({
        path: ["choices", i, "name"],
        message: "Must be 100 or fewer in length.",
      });
    if (typeof choice.value === "string" && choice.value.length > 100)
      problems.push({
        path: ["choices", i, "value"],
        message: "Must be 100 or fewer in length.",
      });
  });
  return formError(problems);
}

// resources/channel#start-thread-from-message and #modify-channel-json-params-thread: a thread's
// name is 1-100 characters. Discord doesn't trim it here as far as the docs say; untrimmed is inferred.
export function threadNameError(
  name: unknown,
  field = "name",
): RestResponse | undefined {
  if (typeof name !== "string") return undefined;
  if (name.length >= 1 && name.length <= 100) return undefined;
  return formError([
    {
      path: [field],
      message:
        name.length > 100
          ? "Must be 100 or fewer in length."
          : "Must be 1 or more in length.",
    },
  ]);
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

export const notInEnum = (field: string, value: unknown): Problem => ({
  path: [field],
  code: "ENUM_TYPE_COERCE",
  message: `Value "${value}" is not a valid enum value.`,
});

// resources/channel#modify-channel-json-params-guild-channel: name 1-100 characters, topic 0-1024
// (4096 in a forum), rate_limit_per_user 0-21600. Field codes inferred, as above.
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
  if (typeof name === "string" && (name.length < 1 || name.length > 100))
    problems.push({
      path: ["name"],
      message:
        name.length > 100
          ? "Must be 100 or fewer in length."
          : "Must be 1 or more in length.",
    });
  const longest = body.type === ChannelType.GuildForum ? 4096 : 1024;
  if (typeof topic === "string" && topic.length > longest)
    problems.push({
      path: ["topic"],
      message: `Must be ${longest} or fewer in length.`,
    });
  if (typeof slowmode === "number" && (slowmode < 0 || slowmode > 21600))
    problems.push({
      path: ["rate_limit_per_user"],
      message: "Must be between 0 and 21600.",
    });
  // Create Guild Channel and Modify Channel: "the user limit of the voice or stage channel, max of 99
  // for voice channels and 10,000 for stage channels", "the bitrate (in bits); min 8000", up to 96000
  // in a server without boosts and 64000 in a stage. Discord takes no position below 0.
  const isStage = body.type === ChannelType.GuildStageVoice;
  const range = (field: keyof typeof body, min: number, max = 2 ** 31 - 1) => {
    const n = body[field];
    if (n == null) return;
    if (typeof n !== "number" || n < min)
      problems.push({
        path: [...at, field],
        code: "NUMBER_TYPE_MIN",
        message: `int32 value should be greater than or equal to ${min}.`,
      });
    else if (n > max)
      problems.push({
        path: [...at, field],
        code: "NUMBER_TYPE_MAX",
        message: `int32 value should be less than or equal to ${max}.`,
      });
  };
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

interface MessageBody {
  content?: string | null;
  embeds?: Embed[] | null;
  components?: Component[] | null;
  poll?: {
    question?: { text?: string };
    answers?: { poll_media?: { text?: string } }[];
    duration?: number;
  } | null;
}
interface Embed {
  title?: string;
  description?: string;
  fields?: { name?: string; value?: string }[];
  footer?: { text?: string };
  author?: { name?: string };
  url?: string;
  image?: { url?: string };
  thumbnail?: { url?: string };
}
interface Component {
  type: number;
  custom_id?: string;
  label?: string;
  options?: unknown[];
  components?: Component[];
}

const REQUIRED = {
  code: "BASE_TYPE_REQUIRED",
  message: "This field is required",
};

/** Each null in a list somewhere in `value`, as discord.js sends an `undefined` one. */
const nullsIn = (
  value: unknown,
  problem: Omit<Problem, "path">,
  path: Problem["path"] = [],
): Problem[] =>
  Object.entries((typeof value === "object" && value) || {}).flatMap(
    ([key, item]) =>
      item === null && Array.isArray(value)
        ? [{ path: [...path, key], ...problem }]
        : nullsIn(item, problem, [...path, key]),
  );

/**
 * The nulls in a message body's lists. Discord's names for them are what the test guild answered on
 * 2026-12-26; for one in a poll, or further inside an embed, they're inferred.
 */
export const nullProblems = (
  body: Partial<
    Record<
      "embeds" | "attachments" | "poll" | "components" | "sticker_ids",
      unknown
    >
  >,
): Problem[] => {
  const { embeds, attachments, poll, components, sticker_ids } = body;
  return [
    ...nullsIn(
      { embeds, attachments, poll },
      {
        code: "LIST_ITEM_VALUE_REQUIRED",
        message: "List item values of ModelType are required",
      },
    ),
    ...nullsIn({ components, sticker_ids }, REQUIRED),
  ];
};

/**
 * An embed's links that aren't urls. The test guild answered `url` and `image` on 2026-12-26;
 * `thumbnail` is inferred.
 */
function urlProblems(embed: Embed, i: number): Problem[] {
  const malformed = {
    code: "URL_TYPE_INVALID_URL",
    message: "Not a well formed URL.",
  };
  const pictures = (["image", "thumbnail"] as const).flatMap((key) => {
    const url = embed[key]?.url;
    return url && !url.startsWith("attachment://") && !URL.canParse(url)
      ? [{ path: ["embeds", i, key, "url"], ...malformed }]
      : [];
  });
  if (!embed.url || /^https?:\/\//i.test(embed.url)) return pictures;
  const path = ["embeds", i, "url"];
  return [
    {
      path,
      code: "URL_TYPE_INVALID_SCHEME",
      message: `Scheme "${embed.url.split(":")[0]!.toLowerCase()}" is not supported. Scheme must be one of ('http', 'https').`,
    },
    { path, ...malformed },
    ...pictures,
  ];
}

/** What's over a limit in a message body; `v2` when the message has, or gets, IS_COMPONENTS_V2. */
export function messageProblems(body: MessageBody, v2: boolean): Problem[] {
  const problems: Problem[] = [];
  const tooLong = (path: Problem["path"], text: unknown, max: number) => {
    if (typeof text === "string" && text.trim().length > max)
      problems.push({ path, message: `Must be ${max} or fewer in length.` });
  };

  tooLong(["content"], body.content, 2000);

  const embeds = body.embeds ?? [];
  if (embeds.length > 10)
    problems.push({
      path: ["embeds"],
      message: "Must be 10 or fewer in length.",
    });
  let total = 0;
  const count = (text: unknown) =>
    typeof text === "string" ? text.trim().length : 0;
  embeds.forEach((embed, i) => {
    tooLong(["embeds", i, "title"], embed.title, 256);
    tooLong(["embeds", i, "description"], embed.description, 4096);
    tooLong(["embeds", i, "footer", "text"], embed.footer?.text, 2048);
    tooLong(["embeds", i, "author", "name"], embed.author?.name, 256);
    const fields = embed.fields ?? [];
    if (fields.length > 25)
      problems.push({
        path: ["embeds", i, "fields"],
        message: "Must be 25 or fewer in length.",
      });
    fields.forEach((field, j) => {
      tooLong(["embeds", i, "fields", j, "name"], field.name, 256);
      tooLong(["embeds", i, "fields", j, "value"], field.value, 1024);
      total += count(field.name) + count(field.value);
    });
    const text =
      count(embed.title) +
      count(embed.description) +
      count(embed.footer?.text) +
      count(embed.author?.name);
    total += text;
    problems.push(...urlProblems(embed, i));
    // A color, a timestamp or a url alone shows nothing. A picture does, even one that names no file
    // (test guild, 2026-12-26).
    if (!text && !fields.length && !embed.image?.url && !embed.thumbnail?.url)
      problems.push({ path: ["embeds", i, "description"], ...REQUIRED });
  });
  if (total > 6000)
    problems.push({
      path: ["embeds"],
      message: "Embed size exceeds maximum size of 6000",
    });

  // resources/poll: question text up to 300, "up to 10" answers of up to 55, duration "up to 32
  // days" in hours. At least one answer and a duration of at least 1 are inferred.
  if (body.poll) {
    tooLong(["poll", "question", "text"], body.poll.question?.text, 300);
    const answers = body.poll.answers ?? [];
    if (answers.length < 1 || answers.length > 10)
      problems.push({
        path: ["poll", "answers"],
        message: "Must be between 1 and 10 in length.",
      });
    answers.forEach((answer, i) =>
      tooLong(
        ["poll", "answers", i, "poll_media", "text"],
        answer.poll_media?.text,
        55,
      ),
    );
    const hours = body.poll.duration ?? 24;
    if (hours < 1 || hours > 32 * 24)
      problems.push({
        path: ["poll", "duration"],
        message: "Must be between 1 and 768.",
      });
  }

  // Components V2 (components/reference): "Messages allow up to 40 total components", nested ones
  // and accessories counted (inferred).
  if (v2) {
    if (countComponents(body.components ?? []) > 40)
      problems.push({
        path: ["components"],
        message: "Must be 40 or fewer in length.",
      });
  } else {
    const rows = body.components ?? [];
    if (rows.length > 5)
      problems.push({
        path: ["components"],
        message: "Must be 5 or fewer in length.",
      });
    rows.forEach((row, i) => {
      // A Text Display, a Container or any other Components V2 one takes the flag (test guild, 2026-12-27).
      if (row.type !== ComponentType.ActionRow)
        problems.push({
          path: ["components", i],
          code: "UNION_TYPE_CHOICES",
          message: 'Value of field "type" must be one of (1,).',
        });
      const children = row.components ?? [];
      if (children.length > 5)
        problems.push({
          path: ["components", i, "components"],
          message: "Must be 5 or fewer in length.",
        });
      children.forEach((child, j) => {
        const path = ["components", i, "components", j];
        tooLong([...path, "custom_id"], child.custom_id, 100);
        if (child.type === ComponentType.Button)
          tooLong([...path, "label"], child.label, 80);
        if ((child.options?.length ?? 0) > 25)
          problems.push({
            path: [...path, "options"],
            message: "Must be 25 or fewer in length.",
          });
      });
    });
  }
  return problems;
}

type NestedComponent = {
  components?: NestedComponent[];
  accessory?: NestedComponent;
};

function countComponents(components: NestedComponent[]): number {
  return components.reduce(
    (n, c) =>
      n +
      1 +
      countComponents(c.components ?? []) +
      (c.accessory ? countComponents([c.accessory]) : 0),
    0,
  );
}
