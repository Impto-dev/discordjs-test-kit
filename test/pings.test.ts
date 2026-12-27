import { once } from "node:events";
import {
  AllowedMentionsTypes,
  Client,
  ContainerBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  TextDisplayBuilder,
  type ForumChannel,
  type Interaction,
  type Message,
  type MessageMentionOptions,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world(permissions = Permission.MentionEveryone) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const help = discord.forum(server, "help");
  const alice = discord.member(server, "alice");
  const bob = discord.member(server, "bob");
  const mods = discord.role(server, "mods");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [{ name: "announce", description: "Announces" }],
    permissions,
  });
  const channel = client.channels.cache.get(general.id) as TextChannel;
  return { discord, server, general, help, alice, bob, mods, client, channel };
}

/** Who a message pings, as the bot reads it. */
const pinged = ({ mentions }: Message) => ({
  everyone: mentions.everyone,
  users: mentions.users.map((user) => user.username),
  roles: mentions.roles.map((role) => role.name),
});
const NOBODY = { everyone: false, users: [], roles: [] };

it("pings everyone, and each user and role, a message names", async () => {
  // Arrange
  const { alice, mods, channel } = await world();

  // Act
  const sent = await channel.send(`@everyone <@${alice.id}> <@&${mods.id}>`);

  // Assert
  expect(pinged(sent)).toEqual({
    everyone: true,
    users: ["alice"],
    roles: ["mods"],
  });
});

it.each<[string, MessageMentionOptions, object]>([
  ["nothing with an empty parse", { parse: [] }, NOBODY],
  [
    "the users only, with users in parse",
    { parse: [AllowedMentionsTypes.User] },
    { everyone: false, users: ["alice", "bob"], roles: [] },
  ],
  [
    "@everyone only, with everyone in parse",
    { parse: [AllowedMentionsTypes.Everyone] },
    { everyone: true, users: [], roles: [] },
  ],
])("pings %s", async (_, allowedMentions, expected) => {
  // Arrange
  const { alice, bob, mods, channel } = await world();

  // Act
  const sent = await channel.send({
    content: `@here <@${alice.id}> <@!${bob.id}> <@&${mods.id}>`,
    allowedMentions,
  });

  // Assert
  expect(pinged(sent)).toEqual(expected);
});

it("pings only the ids allowedMentions lists, and only when the text names them", async () => {
  // Arrange
  const { alice, bob, mods, channel } = await world();

  // Act
  const sent = await channel.send({
    content: `@everyone <@${alice.id}> <@&${mods.id}>`,
    allowedMentions: { users: [bob.id], roles: [mods.id] },
  });

  // Assert
  expect(pinged(sent)).toEqual({ everyone: false, users: [], roles: ["mods"] });
});

it("pings users but not everyone or a role, without Mention Everyone", async () => {
  // Arrange
  const { alice, mods, channel } = await world(Permission.ManageRoles);
  const content = `@everyone <@${alice.id}> <@&${mods.id}>`;

  // Act
  const sent = await channel.send(content);
  await channel.guild.roles.edit(mods.id, { mentionable: true });
  const afterMentionable = await channel.send(content);

  // Assert
  expect(pinged(sent)).toEqual({
    everyone: false,
    users: ["alice"],
    roles: [],
  });
  expect(pinged(afterMentionable)).toEqual({
    everyone: false,
    users: ["alice"],
    roles: ["mods"],
  });
});

it("pings nobody from code, for a user outside the server or an id nobody has", async () => {
  // Arrange
  const { discord, alice, channel } = await world();
  const outsider = discord.member(discord.guild("elsewhere"), "outsider");

  // Act
  const sent = await channel.send(
    `\`@everyone\` \`\`\`<@${alice.id}>\`\`\` <@${outsider.id}> <@123456789012345678> \\@here`,
  );

  // Assert
  expect(pinged(sent)).toEqual(NOBODY);
});

it("pings from a Components V2 text, nested ones included", async () => {
  // Arrange
  const { alice, channel } = await world();
  const text = new TextDisplayBuilder().setContent(`Welcome <@${alice.id}>`);

  // Act
  const sent = await channel.send({
    components: [new ContainerBuilder().addTextDisplayComponents(text)],
    flags: MessageFlags.IsComponentsV2,
  });

  // Assert
  expect(pinged(sent).users).toEqual(["alice"]);
});

it("pings the author of the message a reply answers, unless told not to", async () => {
  // Arrange
  const { general, alice, client } = await world();
  const heard = once(client, Events.MessageCreate) as Promise<[Message]>;
  alice.post(general, { content: "anyone here?" });
  const [question] = await heard;

  // Act
  const reply = await question.reply("yes");
  const silent = await question.reply({
    content: "yes",
    allowedMentions: { repliedUser: false },
  });

  // Assert
  expect(pinged(reply).users).toEqual(["alice"]);
  expect(reply.mentions.repliedUser?.username).toBe("alice");
  expect(pinged(silent)).toEqual(NOBODY);
});

it("reads an edit's text for pings again, by the edit's own allowedMentions", async () => {
  // Arrange
  const { alice, bob, channel } = await world();
  const sent = await channel.send(`<@${alice.id}>`);

  // Act
  const edited = pinged(await sent.edit(`<@${bob.id}> @everyone`));
  const silenced = pinged(
    await sent.edit({
      content: `<@${alice.id}> @everyone!`,
      allowedMentions: { parse: [] },
    }),
  );
  const sameText = pinged(
    await sent.edit({ content: `<@${alice.id}> @everyone!` }),
  );

  // Assert
  expect(edited).toEqual({ everyone: true, users: ["bob"], roles: [] });
  expect(silenced).toEqual(NOBODY);
  expect(sameText).toEqual(NOBODY);
});

it("pings users only from an interaction's reply, unless allowedMentions says more", async () => {
  // Arrange
  const { discord, general, alice, mods, client } = await world();
  const text = `@everyone <@${alice.id}> <@&${mods.id}>`;
  const everything = {
    parse: Object.values(AllowedMentionsTypes),
  };
  client.on(Events.InteractionCreate, async (i: Interaction) => {
    if (!i.isChatInputCommand()) return;
    await i.reply(text);
    await i.editReply({ content: `${text}!`, allowedMentions: everything });
    await i.followUp(`${text}!!`);
    await i.followUp({ content: `${text}!!!`, allowedMentions: everything });
  });

  // Act
  const reply = await alice.runCommand(general, "announce");
  const byDefault = reply.mention_everyone;
  await discord.waitForMessage(general, "!!!");

  // Assert
  expect(byDefault).toBe(false);
  expect(
    discord
      .messages(general)
      .map((m) => [
        m.mention_everyone,
        m.mentions.length,
        m.mention_roles.length,
      ]),
  ).toEqual([
    [true, 1, 1],
    [false, 1, 0],
    [true, 1, 1],
  ]);
});

it("pings from the bot's webhook and its forum posts as from a message", async () => {
  // Arrange
  const { alice, help, client, channel } = await world(
    Permission.MentionEveryone | Permission.ManageWebhooks,
  );
  const forum = client.channels.cache.get(help.id) as ForumChannel;
  const content = `@everyone <@${alice.id}>`;
  const webhook = await channel.createWebhook({ name: "news" });

  // Act
  const fromWebhook = await webhook.send(content);
  const silenced = await webhook.send({
    content,
    allowedMentions: { parse: [] },
  });
  const post = await forum.threads.create({
    name: "Rules",
    message: { content },
  });

  // Assert
  const both = { everyone: true, users: ["alice"], roles: [] };
  expect(pinged(fromWebhook)).toEqual(both);
  expect(pinged(silenced)).toEqual(NOBODY);
  expect(pinged((await post.fetchStarterMessage())!)).toEqual(both);
});

it("reads a member's post for pings, with what the member may ping", async () => {
  // Arrange
  const { discord, server, general, alice, bob, mods } = await world();
  const admin = discord.member(server, "admin", {
    permissions: Permission.MentionEveryone,
  });
  const content = `@everyone <@${alice.id}> <@&${mods.id}>`;

  // Act
  const fromBob = bob.post(general, { content });
  const fromAdmin = admin.post(general, { content });

  // Assert
  expect(fromBob).toMatchObject({ mention_everyone: false, mention_roles: [] });
  expect(fromBob.mentions.map((user) => user.id)).toEqual([alice.id]);
  expect(fromAdmin).toMatchObject({
    mention_everyone: true,
    mention_roles: [mods.id],
  });
});

it.each<[string, MessageMentionOptions]>([
  [
    "a type both in parse and listed",
    { parse: [AllowedMentionsTypes.User], users: ["123456789012345678"] },
  ],
  ["a parse value Discord doesn't know", { parse: ["here" as never] }],
  [
    "more than 100 users",
    { users: Array.from({ length: 101 }, (_, i) => `${1000 + i}`) },
  ],
])("refuses allowedMentions with %s", async (_, allowedMentions) => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = channel.send({ content: "hi", allowedMentions });

  // Assert
  await expect(sent).rejects.toMatchObject({ code: 50035 });
});
