import type { APIMessage, APIPartialEmoji } from "discord-api-types/v10";
import type { DiscordState } from "./state.js";

// An emoji in a reaction. resources/message#create-reaction: "To use custom emoji, you must encode it in
// the format name:id"; discord.js sends an animated one as a:name:id, which the test guild takes too
// (2026-12-27). Its events and the message then carry the id with the name, and `animated` only
// when it is (resources/emoji#emoji-object).

const CUSTOM = /^(?:<a?:|a:)?(\w+):(\d+)>?$/;
const UNICODE =
  /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)/u;
const characters = new Intl.Segmenter();

/** One emoji and nothing after it: the test guild refused "👍👍" and "👍 junk" (2026-12-27). */
export const isUnicodeEmoji = (text: string) =>
  UNICODE.test(text) && [...characters.segment(text)].length === 1;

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
