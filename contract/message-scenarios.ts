import type { APIMessage, APIRole } from "discord-api-types/v10";
import { CONTENT_TYPES } from "../src/internal/attachments.js";
import { STANDARD_STICKERS } from "../src/internal/standard-stickers.js";
import {
  brief,
  PNG,
  requester,
  ROLE_NAMES,
  value,
  type Observation,
} from "./scenarios.js";
import type { Target } from "./targets.js";

const VIEW_CHANNEL = 1n << 10n;
const ATTACH_FILES = 1n << 15n;
const READ_MESSAGE_HISTORY = 1n << 16n;
const MENTION_EVERYONE = 1n << 17n;
const IS_COMPONENTS_V2 = 1 << 15;
/** SUPPRESS_NOTIFICATIONS: some of these messages ping. */
export const QUIET = 1 << 12;
const UNKNOWN = "1000000000000000000";

const messageOf = ({ body }: Observation) => body as Partial<APIMessage>;
/** Whom a message pings, as digits: everyone (0 or 1), users, roles. */
export const reachOf = (sent: Observation) => {
  const message = messageOf(sent);
  return value(
    Number(message.mention_everyone) * 100 +
      (message.mentions?.length ?? 0) * 10 +
      (message.mention_roles?.length ?? 0),
  );
};
const filesOn = (sent: Observation) =>
  value(messageOf(sent).attachments?.length ?? -1);

/** `body` with a small file under each of `names`, as discord.js uploads them. */
export function withFiles(body: object, names: string[]) {
  const form = new FormData();
  form.append("payload_json", JSON.stringify(body));
  names.forEach((name, i) => {
    const data = name.endsWith(".png")
      ? Buffer.from(PNG.split(",")[1]!, "base64")
      : "contract";
    form.append(`files[${i}]`, new Blob([data]), name);
  });
  return form;
}

/**
 * What a bot can put in a message: pings, files, a nonce, stickers, a reply, a forward. Posted
 * without a notification, in channels only the bot and the server's admins see.
 */
export async function runMessageScenarios(
  target: Target,
): Promise<Record<string, Observation>> {
  const call = requester(target);
  const out: Record<string, Observation> = {};
  const guild = `/guilds/${target.guildId}`;
  const bot = target.botId;
  const made: string[] = [];
  const makeChannel = async (name: string, type: number) => {
    const channel = await call("POST", `${guild}/channels`, {
      name,
      type,
      permission_overwrites: [
        { id: target.guildId, type: 0, allow: "0", deny: String(VIEW_CHANNEL) },
        { id: bot, type: 1, allow: String(VIEW_CHANNEL), deny: "0" },
      ],
    });
    const { id } = channel.body as { id: string };
    if (id) made.push(`/channels/${id}`);
    return { id, channel };
  };

  try {
    const { id: channelId } = await makeChannel(`contract-${Date.now()}`, 0);
    const messages = `/channels/${channelId}/messages`;
    const post = (fields: object, files: string[] = []) => {
      const body = { flags: QUIET, ...fields };
      return call(
        "POST",
        messages,
        files.length ? withFiles(body, files) : body,
      );
    };
    const edit = (id: string, body: object, files: string[] = []) =>
      call(
        "PATCH",
        `${messages}/${id}`,
        files.length ? withFiles(body, files) : body,
      );
    /** Runs `steps` while the bot is denied `permission` in the channel. */
    const without = async (permission: bigint, steps: () => Promise<void>) => {
      const deny = (denied: bigint) =>
        call("PUT", `/channels/${channelId}/permissions/${bot}`, {
          type: 1,
          allow: String(VIEW_CHANNEL),
          deny: String(denied),
        });
      await deny(permission);
      await steps();
      await deny(0n);
    };

    // Pings: `allowed_mentions` decides, then Mention Everyone.
    const role = (await call("POST", `${guild}/roles`, { name: ROLE_NAMES[0] }))
      .body as APIRole;
    made.push(`${guild}/roles/${role.id}`);
    const everything = `@everyone <@${bot}> <@&${role.id}>`;
    const ping = (fields: object = {}) =>
      post({ content: everything, ...fields });
    out.pingByDefault = await ping();
    out.pingByDefaultReach = reachOf(out.pingByDefault);
    out.pingNobodyReach = reachOf(
      await ping({ allowed_mentions: { parse: [] } }),
    );
    out.pingUsersReach = reachOf(
      await ping({ allowed_mentions: { parse: ["users"] } }),
    );
    // What a client with `allowedMentions: { repliedUser: false }`, or an empty one, sends.
    out.pingRepliedUserOnlyReach = reachOf(
      await ping({ allowed_mentions: { replied_user: false } }),
    );
    out.pingEmptyAllowedReach = reachOf(await ping({ allowed_mentions: {} }));
    out.pingInTextDisplayReach = reachOf(
      await post({
        flags: QUIET | IS_COMPONENTS_V2,
        components: [{ type: 10, content: everything }],
      }),
    );
    out.componentsV2WithoutFlag = await post({
      flags: QUIET,
      components: [{ type: 10, content: "contract" }],
    });
    out.pingConflict = await ping({
      allowed_mentions: { parse: ["users"], users: [bot] },
    });
    out.pingUnknownKind = await ping({ allowed_mentions: { parse: ["nope"] } });
    await without(MENTION_EVERYONE, async () => {
      out.pingWithoutMentionEveryoneReach = reachOf(await ping());
    });

    // An edit pings whom its new text mentions; the same text again changes nothing.
    const plainId = messageOf(await post({ content: "contract" })).id!;
    out.editAddsPings = await edit(plainId, { content: everything });
    out.editAddsPingsReach = reachOf(out.editAddsPings);
    out.editSameTextReach = reachOf(
      await edit(plainId, {
        content: everything,
        allowed_mentions: { parse: [] },
      }),
    );

    // Replies.
    const reply = { message_reference: { message_id: plainId } };
    out.reply = await post({ content: "reply", ...reply });
    out.replyReach = reachOf(out.reply);
    out.replyToMissing = brief(
      await post({
        content: "reply",
        message_reference: { message_id: UNKNOWN, fail_if_not_exists: false },
      }),
    );
    await without(READ_MESSAGE_HISTORY, async () => {
      out.replyWithoutHistory = await post({ content: "reply", ...reply });
    });

    // Nothing to show.
    out.sendNothing = await post({});
    out.sendBlank = await post({ content: " \n " });
    out.editIntoNothing = await edit(plainId, { content: "" });

    // An embed that shows nothing, a link that isn't one, and nulls in a list.
    out.embedEmpty = await post({ embeds: [{ color: 5 }] });
    out.embedBadUrl = await post({ embeds: [{ title: "x", url: "nope" }] });
    out.embedBadImage = await post({
      embeds: [{ title: "x", image: { url: "nope" } }],
    });
    out.embedNull = await post({ embeds: [null] });
    out.componentNull = await post({ content: "x", components: [null] });
    out.attachmentNull = await post({ content: "x", attachments: [null] });

    // In an edit, null leaves the embeds and takes the text away.
    const embedded = messageOf(
      await post({ content: "x", embeds: [{ title: " x " }] }),
    ).id!;
    const nulled = messageOf(await edit(embedded, { embeds: null }));
    out.editEmbedsNullKeeps = value(nulled.embeds?.[0]?.title === "x");
    out.editEmbedsNullEdits = value(nulled.edited_timestamp != null);
    out.editContentNull = value(
      messageOf(await edit(embedded, { content: null })).content === "",
    );

    // Files: an edit replaces them, or drops the ones it doesn't list.
    out.sendFile = await post(
      { attachments: [{ id: 0, description: "contract" }] },
      ["contract.txt"],
    );
    const fileId = messageOf(out.sendFile).id!;
    out.editReplacesFile = filesOn(await edit(fileId, {}, ["other.txt"]));
    out.editRemovesFile = filesOn(
      await edit(fileId, { content: "gone", attachments: [] }),
    );
    out.sendImageInEmbed = await post(
      { embeds: [{ title: "x", image: { url: "attachment://a.png" } }] },
      ["a.png"],
    );
    out.sendImageInEmbedFiles = filesOn(out.sendImageInEmbed);
    await without(ATTACH_FILES, async () => {
      out.sendFileWithoutAttachFiles = await post({}, ["contract.txt"]);
      out.editFileWithoutAttachFiles = await edit(plainId, {}, [
        "contract.txt",
      ]);
    });
    // The type the mock gives a file, for every extension it knows.
    const names = [...CONTENT_TYPES.keys()].map(
      (extension) => `a.${extension}`,
    );
    const wrong: string[] = [];
    for (let i = 0; i < names.length; i += 10)
      for (const { filename, content_type: type } of messageOf(
        await post({}, names.slice(i, i + 10)),
      ).attachments ?? [])
        if ((type ?? "") !== CONTENT_TYPES.get(filename.split(".").at(-1)!))
          wrong.push(`${filename}: ${type}`);
    if (wrong.length)
      console.log(`File types that differ: ${wrong.join(", ")}`);
    out.fileTypesKnown = value(wrong.length === 0);

    // An enforced nonce returns the message it already sent.
    const once = { nonce: String(Date.now()), enforce_nonce: true };
    out.sendNonce = await post({ content: "once", ...once });
    const again = await post({ content: "twice", ...once });
    out.nonceReturnsFirst = value(
      messageOf(again).id === messageOf(out.sendNonce).id,
    );
    out.nonceTooLong = await post({ content: "x", nonce: "x".repeat(26) });

    // Neither the invite nor @everyone has Send TTS Messages.
    const spoken = await post({ content: "tts", tts: true });
    out.ttsWithoutPermission = value(messageOf(spoken).tts ?? true);

    // Stickers: Discord's own, which the mock lists, and one that isn't there.
    out.sendStandardSticker = await post({
      sticker_ids: [STANDARD_STICKERS.keys().next().value],
    });
    out.sendUnknownSticker = await post({ sticker_ids: [UNKNOWN] });
    out.standardStickersKnown = value(true);
    if (target.name === "discord") {
      const { sticker_packs: packs } = (await call("GET", "/sticker-packs"))
        .body as { sticker_packs: { stickers: { id: string }[] }[] };
      out.standardStickersKnown = value(
        packs
          .flatMap(({ stickers }) => stickers)
          .every(({ id }) => STANDARD_STICKERS.has(id)),
      );
    }

    // Forwards.
    const forwarded = {
      type: 1,
      channel_id: channelId,
      message_id: messageOf(out.sendImageInEmbed).id,
    };
    out.forward = await post({ message_reference: forwarded });
    out.forwardWithContent = await post({
      content: "look",
      message_reference: forwarded,
    });
    out.forwardFromUnknownChannel = await post({
      message_reference: { ...forwarded, channel_id: UNKNOWN },
    });
    out.editForward = await edit(messageOf(out.forward).id!, {
      content: "edited",
    });

    // A forum post writes a message too.
    const forum = await makeChannel("contract-forum", 15);
    out.createForum = forum.channel;
    out.forumPost = await call(
      "POST",
      `/channels/${forum.id}/threads`,
      withFiles(
        {
          name: "contract",
          message: {
            content: everything,
            flags: QUIET,
            allowed_mentions: { parse: ["users"] },
          },
        },
        ["contract.txt"],
      ),
    );
    const { message_count: count } = out.forumPost.body as {
      message_count?: number;
    };
    out.forumPostMessageCount = value(count ?? -1);
    out.forumPostReach = reachOf({
      status: out.forumPost.status,
      body: (out.forumPost.body as { message?: APIMessage }).message ?? {},
    });
  } finally {
    for (const path of made) await call("DELETE", path);
  }
  return out;
}
