import type { APIMessage, APIPartialEmoji } from "discord-api-types/v10";
import type { DiscordState } from "./state.js";

// An emoji in a reaction. resources/message#create-reaction: "To use custom emoji, you must encode it in
// the format name:id"; discord.js sends an animated one as a:name:id, which the test guild takes too
// (2026-12-27). Its events and the message then carry the id with the name, and `animated` only
// when it is (resources/emoji#emoji-object).

const CUSTOM = /^(?:<a?:|a:)?(\w+):(\d+)>?$/;
// The runtime's own emoji list is Discord's, form by form: all 5,225 in Unicode 17's emoji-test.txt went to
// the test guild as button emojis, and 46 of them, one of each kind, as reactions (2026-12-29).
const LISTED = new RegExp("^\\p{RGI_Emoji}$", "v");
// Skin tones and hair on their own, which that list has too: refused. So are these five, taken only bare.
const REFUSED =
  /^(?:[\u{1F3FB}-\u{1F3FF}\u{1F9B0}-\u{1F9B3}]|[©®™⚧]\uFE0F|\u{1F441}\uFE0F\u200D.*)$/u;
// Taken outside the list: the letters 🇦 to 🇿, and 👁‍🗨 without its variation selectors. The last is for a Node
// whose list predates an emoji: that block only holds emojis.
const ALSO =
  /^(?:\p{Regional_Indicator}|\u{1F441}\u200D\u{1F5E8}|[\u{1FA70}-\u{1FAFF}])$/u;
const KEYCAP = /^[0-9#*]\u20E3$/;

/**
 * Whether Discord takes `text` as an emoji: one, and nothing after it. A variation selector can be left out of an
 * emoji standing alone ("❤" for "❤️"), not out of a joined one ("🧔‍♂"), and can't be added ("👍\uFE0F").
 */
export const isUnicodeEmoji = (text: string) =>
  ALSO.test(text) ||
  KEYCAP.test(text) ||
  (!REFUSED.test(text) &&
    (LISTED.test(text) ||
      (!text.includes("\u200D") && LISTED.test(`${text}\uFE0F`))));

/** The emoji `text` names: `👍`, or a custom one as `name:id` or `<:name:id>`. Undefined when there's none. */
export function emojiNamed(
  state: DiscordState,
  text: string,
): APIPartialEmoji | undefined {
  const id = CUSTOM.exec(text)?.[2];
  if (!id) return isUnicodeEmoji(text) ? { id: null, name: text } : undefined;
  const known = [
    state.applicationEmojis,
    ...[...state.guilds.values()].map((guild) => guild.emojis),
  ]
    .map((emojis) => emojis.get(id))
    .find(Boolean);
  return (
    known && {
      id,
      name: known.name,
      ...(known.animated ? { animated: true } : {}),
    }
  );
}

/** Like `emojiNamed`, or the one of `message`'s reactions it names: a deleted emoji stays on it. */
export const reactionEmoji = (
  state: DiscordState,
  message: APIMessage,
  text: string,
): APIPartialEmoji | undefined =>
  message.reactions?.find(({ emoji }) =>
    emoji.id ? emoji.id === CUSTOM.exec(text)?.[2] : emoji.name === text,
  )?.emoji ?? emojiNamed(state, text);

/** What tells one emoji from another. */
export const emojiKey = (emoji: { id: string | null; name: string | null }) =>
  emoji.id ?? emoji.name!;
