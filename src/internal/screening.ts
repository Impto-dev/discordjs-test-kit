import type { APIUser } from "discord-api-types/v10";
import type { DiscordMock } from "./mock.js";
import type { GuildRecord } from "./state.js";

// A server that makes new members accept its rules first: Membership Screening, or member
// verification. docs.discord.food/resources/guild#member-verification-object: Guild Member Add comes
// with `pending` true, the member is "initially restricted from doing any actions in the guild", and a
// Guild Member Update brings `pending` false once they complete it. "Bot users will always bypass" it.
// Discord's support article on it can't be read by a script, so two things are inferred: that a role
// given meanwhile doesn't let them act, and that leaving is still open to them.

/** Refuses what a member does in `guild` before they accept its rules. */
export function requireAcceptedRules(guild: GuildRecord, user: APIUser) {
  if (guild.members.get(user.id)?.pending)
    throw new Error(
      `discordjs-test-kit: ${user.username} can't do anything in ${guild.name} before accepting its rules: call acceptRules() first`,
    );
}

/** `user` accepts the rules of `guild`. */
export function acceptRules(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
) {
  const member = guild.members.get(user.id);
  if (!member?.pending)
    throw new Error(
      `discordjs-test-kit: ${user.username} has no rules to accept in ${guild.name}: join them with acceptedRules: false`,
    );
  member.pending = false;
  mock.announceMember(guild, member);
}
