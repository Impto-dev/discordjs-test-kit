import { once } from "node:events";
import { AuditLogEvent, Client, Events, GatewayIntentBits } from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function start(botPermissions: bigint) {
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const mod = mock.createUser("mod");
  mock.addMember(guild, mod);
  mock.createRole(
    guild,
    "mods",
    Permission.KickMembers | Permission.BanMembers,
    [mod],
  );
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.grantBot(botPermissions);
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
    ],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  return {
    guild,
    general,
    mod,
    alice,
    cached: client.guilds.cache.get(guild.id)!,
  };
}

it("names the moderator who kicked a member, in the log and as it happens", async () => {
  const { guild, mod, alice, cached } = await start(Permission.ViewAuditLog);
  const logged = once(client, Events.GuildAuditLogEntryCreate);

  mock.moderate(guild, mod, alice, "kick", "spam");

  const [entry] = await logged;
  expect([
    entry.action,
    entry.executorId,
    entry.targetId,
    entry.reason,
  ]).toEqual([AuditLogEvent.MemberKick, mod.id, alice.id, "spam"]);
  const log = await cached.fetchAuditLogs({
    type: AuditLogEvent.MemberKick,
    limit: 1,
  });
  expect(log.entries.first()?.executor?.username).toBe("mod");
  mock.assertNoUnhandledRequests();
});

it("logs who renamed the server, with the old and new name", async () => {
  // Arrange
  const { guild, cached } = await start(Permission.ViewAuditLog);
  const owner = mock.state.requireUser(guild.ownerId);

  // Act
  mock.renameGuild(guild, "Titan", owner.id);

  // Assert
  const log = await cached.fetchAuditLogs({ type: AuditLogEvent.GuildUpdate });
  const entry = log.entries.first();
  expect([entry?.executorId, entry?.changes]).toEqual([
    owner.id,
    [{ key: "name", old: "g", new: "Titan" }],
  ]);
});

it("logs the bot's own actions with their reason, newest first", async () => {
  const { alice, cached } = await start(
    Permission.ViewAuditLog |
      Permission.BanMembers |
      Permission.ManageNicknames,
  );
  const member = await cached.members.fetch(alice.id);

  await member.setNickname("Al", "rename");
  await cached.members.ban(alice.id, { reason: "spam, again" });

  const log = await cached.fetchAuditLogs();
  expect(log.entries.map((e) => [e.action, e.reason])).toEqual([
    [AuditLogEvent.MemberBanAdd, "spam, again"],
    [AuditLogEvent.MemberUpdate, "rename"],
  ]);
  expect(log.entries.last()?.changes).toEqual([{ key: "nick", new: "Al" }]);
  expect((await cached.bans.fetch(alice.id)).reason).toBe("spam, again");
  mock.assertNoUnhandledRequests();
});

it("refuses the log without View Audit Log, and keeps the entry event from that bot", async () => {
  const { guild, mod, alice, cached } = await start(0n);
  let heard = false;
  client.on(Events.GuildAuditLogEntryCreate, () => (heard = true));

  mock.moderate(guild, mod, alice, "ban");
  await mock.waitForIdle();

  expect(heard).toBe(false);
  await expect(cached.fetchAuditLogs()).rejects.toMatchObject({ code: 50013 });
});

it("doesn't let a member without Ban Members ban", async () => {
  const { guild, mod, alice } = await start(0n);

  expect(() => mock.moderate(guild, alice, mod, "ban")).toThrow("Ban Members");
});

it("logs the bot's own role edits and moves, with its reason", async () => {
  // Arrange
  const { cached } = await start(
    Permission.ViewAuditLog | Permission.ManageRoles,
  );
  const older = await cached.roles.create({ name: "older" });
  const newer = await cached.roles.create({ name: "newer" });

  // Act
  await newer.setName("newest", "tidy up");
  await newer.setPosition(2, { reason: "sort" });
  await older.setName("older"); // Changes nothing, so there's nothing to log.

  // Assert
  const log = await cached.fetchAuditLogs({ user: client.user! });
  expect(
    [...log.entries.values()]
      .reverse()
      // By number: discord.js 14.26.4, the oldest version the kit supports, has no name for a move.
      .map((e) => [Number(e.action), e.targetId, e.reason, e.changes]),
  ).toEqual([
    [
      AuditLogEvent.RoleUpdate,
      newer.id,
      "tidy up",
      [{ key: "name", old: "newer", new: "newest" }],
    ],
    [33, null, "sort", []],
  ]);
});
