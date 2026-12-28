import {
  ChannelFlags,
  ChannelType,
  Client,
  ForumLayoutType,
  GatewayIntentBits,
  GuildFeature,
  SortOrderType,
  type ForumChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

// A forum's own settings, and what only a Community server has, through a stock client.

async function world(options: { community?: boolean } = {}) {
  const discord = await createDiscord();
  const server = discord.guild("SIN", options);
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    ...discord.clientOptions,
  });
  const start = async () => {
    await discord.start(client, {
      permissions:
        Permission.ManageChannels |
        Permission.ManageThreads |
        Permission.ManageGuild,
    });
    return client.guilds.cache.get(server.id)!;
  };
  return { discord, server, alice, client, start };
}

const code = (number: number) => expect.objectContaining({ code: number });

it("makes a forum with its tags, which members then pick", async () => {
  const { discord, server, alice, client, start } = await world();
  const guild = await start();

  const made = await guild.channels.create({
    name: "help",
    type: ChannelType.GuildForum,
    topic: "x".repeat(4096),
    availableTags: [
      { name: "Bug", emoji: { id: null, name: "🐛" } },
      { name: "Solved", moderated: true },
    ],
    defaultReactionEmoji: { id: null, name: "👍" },
    defaultSortOrder: SortOrderType.CreationDate,
    defaultForumLayout: ForumLayoutType.GalleryView,
    defaultThreadRateLimitPerUser: 5,
  });

  expect(
    made.availableTags.map(({ name, moderated, emoji }) => [
      name,
      moderated,
      emoji?.name,
    ]),
  ).toEqual([
    ["Bug", false, "🐛"],
    ["Solved", true, undefined],
  ]);
  expect(made).toMatchObject({
    defaultReactionEmoji: { id: null, name: "👍" },
    defaultSortOrder: SortOrderType.CreationDate,
    defaultForumLayout: ForumLayoutType.GalleryView,
  });
  const forum = await discord.waitForForum(server, "help");
  const { thread } = alice.postInForum(forum, {
    title: "Broken",
    content: "?",
    tags: ["Bug"],
  });
  const post = await client.channels.fetch(thread.id);
  expect(post).toMatchObject({
    appliedTags: [made.availableTags[0]!.id],
    rateLimitPerUser: 5,
  });
});

it("edits a forum's tags, keeping the ones sent back, and refuses the ones Discord refuses", async () => {
  const { discord, server, client, start } = await world();
  const handle = discord.forum(server, "help", ["Bug"]);
  await start();
  const forum = client.channels.cache.get(handle.id) as ForumChannel;
  const [bug] = forum.availableTags;

  await forum.setAvailableTags([{ ...bug!, name: "Crash" }, { name: "Idea" }]);
  expect(forum.availableTags.map(({ name }) => name)).toEqual([
    "Crash",
    "Idea",
  ]);
  expect(forum.availableTags[0]!.id).toBe(bug!.id);

  const refused = (...tags: Parameters<ForumChannel["setAvailableTags"]>[0]) =>
    expect(forum.setAvailableTags(tags)).rejects;
  await refused({ name: "a" }, { name: "a" }).toEqual(code(40061));
  await refused({ name: "x".repeat(51) }).toEqual(code(50035));
  await refused({ name: "a", emoji: { id: "1", name: null } }).toEqual(
    code(50035),
  );
  await refused({ name: "a", emoji: { id: null, name: "nope" } }).toEqual(
    code(50035),
  );
  await refused(
    ...Array.from({ length: 21 }, (_, i) => ({ name: `${i}` })),
  ).toEqual(code(50035));
  expect(forum.availableTags).toHaveLength(2);

  await forum.edit({ flags: ChannelFlags.RequireTag });
  await expect(
    forum.threads.create({ name: "x", message: { content: "y" } }),
  ).rejects.toEqual(code(40067));
});

it("lets a bot create a stage channel in a Community server only", async () => {
  const plain = await world();
  const guild = await plain.start();
  const stage = {
    name: "Town hall",
    type: ChannelType.GuildStageVoice,
  } as const;
  await expect(guild.channels.create(stage)).rejects.toEqual(code(50024));

  const community = await world({ community: true });
  const open = await community.start();
  expect(open.features).toContain(GuildFeature.Community);
  expect((await open.channels.create(stage)).type).toBe(stage.type);
});

it("answers 404 for an AutoMod rule that's gone", async () => {
  const { start } = await world();
  const { autoModerationRules: rules } = await start();
  const gone = "1234567890123456789";

  await expect(rules.fetch(gone)).rejects.toMatchObject({ status: 404 });
  await expect(rules.edit(gone, { name: "x" })).rejects.toMatchObject({
    status: 404,
  });
  await expect(rules.delete(gone)).rejects.toMatchObject({ status: 404 });
});
