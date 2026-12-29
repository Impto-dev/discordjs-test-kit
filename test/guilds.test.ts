import { once } from "node:events";
import {
  AuditLogEvent,
  Client,
  Events,
  GatewayIntentBits,
  GuildVerificationLevel,
  Locale,
  Routes,
  type Guild,
  type TextChannel,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";
import { setPresence } from "../src/internal/presence.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function login(intents = [GatewayIntentBits.Guilds]) {
  client = new Client({ intents, ...mock.clientOptions });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
}

it("lists the guild's channels the bot can view, with a hidden category whose child it can view", async () => {
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const staff = mock.createCategory(guild, "staff");
  const mods = mock.createTextChannel(guild, "mods", { parent: staff });
  const secret = mock.createTextChannel(guild, "secret", { parent: staff });
  const hidden = mock.createCategory(guild, "hidden");
  const everyone = { id: guild.id, type: 0 } as const;
  for (const channel of [staff, secret, hidden])
    mock.setOverwrite(channel, everyone, { deny: Permission.ViewChannel });
  mock.setOverwrite(mods, everyone, { allow: Permission.ViewChannel });
  await login();

  const channels = await client.guilds.cache.get(guild.id)!.channels.fetch();

  expect([...channels.keys()].sort()).toEqual(
    [general.id, staff.id, mods.id].sort(),
  );
  mock.assertNoUnhandledRequests();
});

it("lists the bot's guilds, leaving out one it was kicked from, and refetches one with counts", async () => {
  const kept = mock.createGuild("kept");
  mock.addMember(kept, mock.createUser("alice"));
  mock.removeBot(mock.createGuild("kicked"));
  await login();

  const guilds = await client.guilds.fetch();
  const guild = await client.guilds.fetch({ guild: kept.id, force: true });

  expect(guilds.map((g) => g.name)).toEqual(["kept"]);
  expect(guilds.first()!.owner).toBe(false);
  expect(guild.approximateMemberCount).toBe(3);
  mock.assertNoUnhandledRequests();
});

it("renames a guild with Manage Server and hears guildUpdate, and is refused without it", async () => {
  const guild = mock.createGuild("old");
  await login();
  const cached = client.guilds.cache.get(guild.id)!;

  await expect(cached.setName("x")).rejects.toMatchObject({ code: 50013 });
  mock.grantBot(Permission.ManageGuild);
  const updated = once(client, Events.GuildUpdate);
  await cached.setName("new");

  const [before, after] = await updated;
  expect([before.name, after.name]).toEqual(["old", "new"]);
  mock.assertNoUnhandledRequests();
});

it("tells the bot when someone else renames the guild", async () => {
  const guild = mock.createGuild("old");
  await login();
  const updated = once(client, Events.GuildUpdate);

  mock.renameGuild(guild, "new", guild.ownerId);

  expect((await updated)[1].name).toBe("new");
});

it("turns the widget on with an invite channel, with Manage Server", async () => {
  // Arrange
  const record = mock.createGuild("g");
  const welcome = mock.createTextChannel(record, "welcome");
  mock.grantBot(Permission.ManageGuild);
  await login();
  const guild = client.guilds.cache.get(record.id)!;

  // Act
  await guild.setWidgetSettings({ enabled: true, channel: welcome.id });

  // Assert
  const settings = await guild.fetchWidgetSettings();
  expect([settings.enabled, settings.channel?.id]).toEqual([true, welcome.id]);
});

it("refuses to read the widget settings without Manage Server", async () => {
  // Arrange
  const record = mock.createGuild("g");
  await login();

  // Act
  const settings = client.guilds.cache.get(record.id)!.fetchWidgetSettings();

  // Assert
  await expect(settings).rejects.toMatchObject({ code: 50013 });
});

it("shows the public widget: voice channels @everyone can join, and members who are online", async () => {
  // Arrange
  const record = mock.createGuild("g");
  record.widget.enabled = true;
  mock.createTextChannel(record, "general");
  const lounge = mock.createVoiceChannel(record, "Lounge");
  const staff = mock.createVoiceChannel(record, "Staff");
  mock.setOverwrite(
    staff,
    { id: record.id, type: 0 },
    { deny: Permission.ViewChannel },
  );
  const alice = mock.createUser("alice");
  const bob = mock.createUser("bob");
  mock.addMember(record, alice);
  mock.addMember(record, bob);
  setPresence(mock, alice, {
    status: "dnd",
    activity: { name: "Chess", type: 0 },
  });
  mock.joinVoice(record, alice, lounge);
  await login();

  // Act
  const widget = await client.fetchGuildWidget(record.id);

  // Assert
  expect([...widget.channels.values()].map((c) => c.name)).toEqual(["Lounge"]);
  const [member, ...others] = widget.members.values();
  expect(others).toEqual([]);
  expect({
    id: member!.id,
    username: member!.username,
    status: member!.status,
    activity: member!.activity,
    channelId: member!.channelId,
  }).toEqual({
    id: "0",
    username: "alice",
    status: "dnd",
    activity: { name: "Chess" },
    channelId: lounge.id,
  });
  expect(widget.presenceCount).toBe(1);
});

it("answers Widget Disabled for a guild whose widget is off", async () => {
  // Arrange
  const record = mock.createGuild("g");
  await login();

  // Act
  const widget = client.fetchGuildWidget(record.id);

  // Assert
  await expect(widget).rejects.toMatchObject({ code: 50004 });
});

it("records a widget with an invite channel as unmodelled, since its invite isn't documented", async () => {
  // Arrange
  const record = mock.createGuild("g");
  const welcome = mock.createTextChannel(record, "welcome");
  record.widget = { enabled: true, channel_id: welcome.id };
  await login();

  // Act
  const widget = client.fetchGuildWidget(record.id);

  // Assert
  await expect(widget).rejects.toMatchObject({ code: 0 });
  expect(mock.rest.unhandled).toEqual(["widget.json with an invite channel"]);
  mock.rest.unhandled.length = 0;
});

it("previews a guild the bot is in, with its member and online counts", async () => {
  // Arrange
  const record = mock.createGuild("Titan");
  const alice = mock.createUser("alice");
  const bob = mock.createUser("bob");
  mock.addMember(record, alice);
  mock.addMember(record, bob);
  setPresence(mock, alice, { status: "online" });
  await login();

  // Act
  const preview = await client.fetchGuildPreview(record.id);

  // Assert
  expect({
    name: preview.name,
    members: preview.approximateMemberCount,
    online: preview.approximatePresenceCount,
  }).toEqual({ name: "Titan", members: record.members.size, online: 1 });
});

it("trims the spaces around a channel name the bot gives, as Discord does", async () => {
  // Arrange
  const record = mock.createGuild("g");
  mock.grantBot(Permission.ManageChannels);
  await login();
  const guild = client.guilds.cache.get(record.id)!;

  // Act
  const channel = await guild.channels.create({ name: "  welcome  " });

  // Assert
  expect(channel.name).toBe("welcome");
});

it("tells the bot the guild changed when it edits the widget", async () => {
  // Arrange
  const record = mock.createGuild("g");
  mock.grantBot(Permission.ManageGuild);
  await login();
  const guild = client.guilds.cache.get(record.id)!;
  const updated = once(client, Events.GuildUpdate);

  // Act
  await guild.setWidgetSettings({ enabled: true, channel: null });

  // Assert
  expect((await updated)[1].widgetEnabled).toBe(true);
});

it("changes the server's settings, tells the bot what changed and who did it", async () => {
  const guild = mock.createGuild("g");
  const lobby = mock.createTextChannel(guild, "lobby");
  mock.grantBot(
    Permission.ManageGuild |
      Permission.ViewAuditLog |
      Permission.ManageChannels,
  );
  await login();
  const cached = client.guilds.cache.get(guild.id)!;
  const updated = once(client, Events.GuildUpdate);

  // discord.js sends the reason in the body too, which Discord ignores.
  await cached.edit({
    verificationLevel: GuildVerificationLevel.Medium,
    systemChannel: lobby.id,
    preferredLocale: Locale.French,
    description: "A quiet place",
    reason: "raid",
  });

  const [before, after] = (await updated) as [Guild, Guild];
  expect([before.verificationLevel, after.verificationLevel]).toEqual([
    GuildVerificationLevel.None,
    GuildVerificationLevel.Medium,
  ]);
  const { entries } = await cached.fetchAuditLogs({
    type: AuditLogEvent.GuildUpdate,
  });
  expect(entries.first()).toMatchObject({
    reason: "raid",
    changes: [
      { key: "verification_level", old: 0, new: 2 },
      { key: "system_channel_id", new: lobby.id },
      { key: "preferred_locale", old: "en-US", new: "fr" },
      { key: "description", new: "A quiet place" },
    ],
  });
  await client.channels.cache.get(lobby.id)!.delete();
  expect((await cached.fetch()).systemChannelId).toBe(null);
  mock.assertNoUnhandledRequests();
});

it.each([
  [{ verification_level: 9 }, "verification_level[ENUM_TYPE_COERCE]"],
  [{ afk_timeout: 61 }, "afk_timeout[ENUM_TYPE_COERCE]"],
  [{ preferred_locale: "xx" }, "preferred_locale[ENUM_TYPE_COERCE]"],
  [{ description: "x".repeat(301) }, "description[BASE_TYPE_MAX_LENGTH]"],
  [{ name: "a" }, "name[BASE_TYPE_BAD_LENGTH]"],
  [{ name: null }, "name[BASE_TYPE_REQUIRED]"],
])("refuses the server settings %j", async (body, problem) => {
  const guild = mock.createGuild("g");
  mock.grantBot(Permission.ManageGuild);
  await login();

  const edit = client.rest.patch(Routes.guild(guild.id), { body });

  await expect(edit).rejects.toThrow(problem);
});

it("takes only a voice channel for the AFK channel, and a text channel for the system one", async () => {
  const guild = mock.createGuild("g");
  const lobby = mock.createTextChannel(guild, "lobby");
  const lounge = mock.createVoiceChannel(guild, "Lounge");
  mock.grantBot(Permission.ManageGuild);
  await login();
  const cached = client.guilds.cache.get(guild.id)!;

  const text = cached.setAFKChannel(lobby.id);
  const voice = cached.setSystemChannel(lounge.id);

  await expect(text).rejects.toThrow("afk_channel_id[INVALID_CHANNEL]");
  await expect(voice).rejects.toThrow("system_channel_id[INVALID_CHANNEL]");
  expect((await cached.setAFKChannel(lounge.id)).afkChannelId).toBe(lounge.id);
});

it("shows a server without boosts, with Discord's limits", async () => {
  const guild = mock.createGuild("g");

  await login();

  expect(client.guilds.cache.get(guild.id)).toMatchObject({
    premiumSubscriptionCount: 0,
    maximumMembers: 25_000_000,
    maxVideoChannelUsers: 25,
    maxStageVideoChannelUsers: 50,
  });
});

it("refuses an id that isn't one, such as undefined or a name", async () => {
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  mock.grantBot(Permission.SendMessages | Permission.ReadMessageHistory);
  await login();
  const channel = client.channels.cache.get(general.id) as TextChannel;

  await expect(channel.messages.fetch("Some words")).rejects.toMatchObject({
    code: 50035,
    rawError: {
      errors: {
        message_id: {
          _errors: [
            {
              code: "NUMBER_TYPE_COERCE",
              message: 'Value "Some words" is not snowflake.',
            },
          ],
        },
      },
    },
  });
  await expect(client.users.fetch("undefined")).rejects.toThrow(
    "user_id[NUMBER_TYPE_COERCE]",
  );
  await expect(channel.messages.fetch({ after: "last" })).rejects.toThrow(
    "after[NUMBER_TYPE_COERCE]",
  );
  await expect(
    channel.send({ content: "x", reply: { messageReference: "oops" } }),
  ).rejects.toThrow("message_reference.message_id[NUMBER_TYPE_COERCE]");
  await expect(client.users.fetch("0")).rejects.toMatchObject({ code: 10013 });
});

it("answers 404 for the welcome screen of a server without one, even with Manage Server", async () => {
  const guild = mock.createGuild("g");
  mock.grantBot(Permission.ManageGuild);
  await login();

  const screen = client.guilds.cache.get(guild.id)!.fetchWelcomeScreen();

  await expect(screen).rejects.toMatchObject({ code: 10069 });
});
