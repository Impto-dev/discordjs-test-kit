import { once } from "node:events";
import {
  Client,
  Events,
  GatewayIntentBits,
  WebhookClient,
  type ForumChannel,
  type TextChannel,
  type ThreadChannel,
  Routes,
  type APIWebhook,
} from "discord.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  mock.grantBot(botPermissions);
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildWebhooks,
      GatewayIntentBits.GuildMessages,
    ],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  const channel = client.channels.cache.get(general.id) as TextChannel;
  return { guild, general, channel };
}

it("creates a webhook, posts through it under another name, lists it and deletes it", async () => {
  const { general, channel } = await start(Permission.ManageWebhooks);
  const updated = once(client, Events.WebhooksUpdate);

  const webhook = await channel.createWebhook({ name: "Relay" });
  expect((await updated)[0].id).toBe(channel.id);
  const sent = await webhook.send({
    content: "hi",
    username: "alice (relayed)",
  });

  expect([sent.author.username, sent.webhookId]).toEqual([
    "alice (relayed)",
    webhook.id,
  ]);
  expect(mock.messagesIn(general).map((m) => m.content)).toEqual(["hi"]);
  expect((await channel.fetchWebhooks()).map((w) => w.name)).toEqual(["Relay"]);
  await webhook.delete();
  expect((await channel.guild.fetchWebhooks()).size).toBe(0);
  mock.assertNoUnhandledRequests();
});

it("gives a webhook a picture, which its messages carry", async () => {
  const { channel } = await start(Permission.ManageWebhooks);
  // A 1x1 PNG, as discord.js sends an image: a data URI.
  const picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const webhook = await channel.createWebhook({
    name: "Relay",
    avatar: picture,
  });

  expect(webhook.avatar).toMatch(/^[0-9a-f]{32}$/);
  expect((await webhook.send("hi")).author.avatar).toBe(webhook.avatar);
  await webhook.edit({ avatar: null });
  expect(webhook.avatar).toBeNull();
  await webhook.edit({ avatar: picture });
  expect((await channel.fetchWebhooks()).first()!.avatar).toBe(webhook.avatar);
  mock.assertNoUnhandledRequests();
});

it("sends through a WebhookClient built from the webhook's id and token", async () => {
  const { general, channel } = await start(Permission.ManageWebhooks);
  const { id, token } = await channel.createWebhook({ name: "Logs" });
  const logs = new WebhookClient({ id, token: token! }, mock.clientOptions);

  await logs.send("started");

  expect(mock.messagesIn(general)[0]?.author.username).toBe("Logs");
  logs.destroy();
  mock.assertNoUnhandledRequests();
});

it("gives a webhook a url discord.js can read", async () => {
  const { channel } = await start(Permission.ManageWebhooks);
  const { id } = await channel.createWebhook({ name: "Logs" });

  const { url } = (await client.rest.get(Routes.webhook(id))) as APIWebhook;
  expect(new WebhookClient({ url: url! }).id).toBe(id);
});

it("renames a webhook through a WebhookClient, with its token", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const { id, token } = await channel.createWebhook({ name: "Logs" });
  const logs = new WebhookClient({ id, token: token! }, mock.clientOptions);

  // Act
  await logs.edit({ name: "Audit" });

  // Assert
  expect((await channel.fetchWebhooks()).get(id)?.name).toBe("Audit");
  logs.destroy();
});

it("refuses a webhook without Manage Webhooks, or named after Discord", async () => {
  const { channel } = await start(0n);
  await expect(channel.createWebhook({ name: "Relay" })).rejects.toMatchObject({
    code: 50013,
  });
  mock.grantBot(Permission.ManageWebhooks);

  await expect(
    channel.createWebhook({ name: "Discord Relay" }),
  ).rejects.toMatchObject({ code: 50035 });
});

it("fetches a webhook by id with the bot token", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const { id } = await channel.createWebhook({ name: "Relay" });

  // Act
  const webhook = await client.fetchWebhook(id);

  // Assert
  expect([webhook.name, webhook.owner?.id]).toEqual(["Relay", client.user!.id]);
});

it("fetches a webhook with its token, without the creator", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const { id, token } = await channel.createWebhook({ name: "Relay" });

  // Act
  const webhook = await client.fetchWebhook(id, token!);

  // Assert
  expect([webhook.name, webhook.owner]).toEqual(["Relay", null]);
});

it("moves a webhook to another channel and tells the bot about both", async () => {
  // Arrange
  const { guild, general, channel } = await start(Permission.ManageWebhooks);
  const logs = mock.createTextChannel(guild, "logs");
  const webhook = await channel.createWebhook({ name: "Relay" });
  const updates: string[] = [];
  client.on(Events.WebhooksUpdate, (c) => updates.push(c.id));

  // Act
  const moved = await webhook.edit({ channel: logs.id });

  // Assert
  expect(moved.channelId).toBe(logs.id);
  await vi.waitFor(() =>
    expect(updates.sort()).toEqual([general.id, logs.id].sort()),
  );
});

it("deletes a webhook by id with the bot token", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const { id } = await channel.createWebhook({ name: "Relay" });

  // Act
  await client.deleteWebhook(id);

  // Assert
  expect((await channel.fetchWebhooks()).size).toBe(0);
});

it("fetches a message the webhook sent", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "Logs" });
  const sent = await webhook.send("started");

  // Act
  const fetched = await webhook.fetchMessage(sent.id);

  // Assert
  expect(fetched.content).toBe("started");
});

it("edits a message the webhook sent, and the channel shows the edit", async () => {
  // Arrange
  const { general, channel } = await start(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "Logs" });
  const sent = await webhook.send("starting");

  // Act
  await webhook.editMessage(sent.id, "started");

  // Assert
  expect(mock.messagesIn(general).map((m) => m.content)).toEqual(["started"]);
});

it("deletes a message the webhook sent", async () => {
  // Arrange
  const { general, channel } = await start(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "Logs" });
  const sent = await webhook.send("oops");

  // Act
  await webhook.deleteMessage(sent.id);

  // Assert
  expect(mock.messagesIn(general)).toEqual([]);
});

it("refuses a message the webhook didn't send", async () => {
  // Arrange
  const { general, channel, guild } = await start(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "Logs" });
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  const posted = mock.as(alice).sendMessage(general, "mine");

  // Act
  const refused = webhook.fetchMessage(posted.id);

  // Assert
  await expect(refused).rejects.toMatchObject({ code: 10008 });
});

it("answers a new webhook with its url, and marks its messages with the bot's application", async () => {
  // Arrange
  const { channel } = await start(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "Relay" });

  // Act
  const sent = await webhook.send({ content: "hi" });

  // Assert
  const raw = (await client.rest.get(Routes.webhook(webhook.id))) as APIWebhook;
  expect([raw.url, sent.applicationId]).toEqual([
    `https://discord.com/api/webhooks/${webhook.id}/${webhook.token}`,
    client.application!.id,
  ]);
});

it("writes, edits and deletes in a thread of the webhook's channel", async () => {
  const { guild, channel } = await start(
    Permission.ManageWebhooks | Permission.CreatePublicThreads,
  );
  const thread = await channel.threads.create({ name: "relay" });
  const webhook = await channel.createWebhook({ name: "Relay" });

  const heard = once(client, Events.MessageCreate);
  const sent = await webhook.send({ content: "hi", threadId: thread.id });
  expect(sent.channelId).toBe(thread.id);
  expect((await heard)[0].channel.name).toBe("relay");

  // Without its thread, the message isn't found.
  await expect(webhook.fetchMessage(sent.id)).rejects.toMatchObject({
    code: 10008,
  });
  await thread.setArchived(true);
  const edit = { content: "hello", threadId: thread.id };
  const edited = await webhook.editMessage(sent.id, edit);
  expect(edited.content).toBe("hello");
  expect(thread.archived).toBe(true);

  const reopened = once(client, Events.ThreadUpdate);
  await webhook.send({ content: "again", threadId: thread.id });
  expect((await reopened)[1].archived).toBe(false);
  await webhook.deleteMessage(sent.id, thread.id);
  const left = mock.state.messages.get(thread.id)!;
  expect(left.map(({ content }) => content)).toEqual(["again"]);

  // Another channel's thread isn't one of its own.
  const other = mock.createTextChannel(guild, "other");
  const cached = (await client.channels.fetch(other.id)) as TextChannel;
  const { id } = await cached.threads.create({ name: "elsewhere" });
  await expect(
    webhook.send({ content: "hi", threadId: id }),
  ).rejects.toMatchObject({ code: 10003 });
});

it("starts a post in a forum, and wants to know which post to write in", async () => {
  const { guild, channel } = await start(Permission.ManageWebhooks);
  const forum = mock.createForum(guild, "ideas", ["new"]);
  const cached = (await client.channels.fetch(forum.id)) as ForumChannel;
  const webhook = await cached.createWebhook({ name: "Relay" });

  const started = once(client, Events.ThreadCreate);
  const sent = await webhook.send({
    content: "A dark theme",
    threadName: "Dark theme",
    appliedTags: [cached.availableTags[0]!.id],
  });
  const [post] = (await started) as [ThreadChannel];
  expect(post).toMatchObject({
    name: "Dark theme",
    ownerId: webhook.id,
    memberCount: 0,
    appliedTags: [cached.availableTags[0]!.id],
  });
  expect([sent.id, sent.channelId]).toEqual([post.id, post.id]);

  const say = (options: object) => webhook.send({ content: "hi", ...options });
  expect((await say({ threadId: post.id })).channelId).toBe(post.id);
  await expect(say({})).rejects.toMatchObject({ code: 220001 });
  await expect(
    say({ threadId: post.id, threadName: "Both" }),
  ).rejects.toMatchObject({ code: 220002 });
  const inText = await channel.createWebhook({ name: "Relay" });
  await expect(
    inText.send({ content: "hi", threadName: "no" }),
  ).rejects.toMatchObject({ code: 220003 });
});

it("takes a channel's webhooks with it", async () => {
  const { guild, general } = await start(
    Permission.ManageWebhooks | Permission.ManageChannels,
  );
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const webhook = await channel.createWebhook({ name: "Relay" });
  await channel.delete();

  await expect(webhook.send("hi")).rejects.toMatchObject({ code: 10015 });
  const left = await client.guilds.cache.get(guild.id)!.fetchWebhooks();
  expect(left.size).toBe(0);
  mock.assertNoUnhandledRequests();
});
