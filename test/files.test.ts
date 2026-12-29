import { once } from "node:events";
import { get } from "node:https";
import { connect } from "node:net";
import { text as readText } from "node:stream/consumers";
import {
  AttachmentBuilder,
  AttachmentFlags,
  Client,
  EmbedBuilder,
  Events,
  FileBuilder,
  GatewayIntentBits,
  MediaGalleryBuilder,
  MessageFlags,
  Routes,
  type ForumChannel,
  type Interaction,
  type Message,
  type TextChannel,
} from "discord.js";
import { expect, it, vi } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world(permissions = Permission.AttachFiles) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const help = discord.forum(server, "help");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [{ name: "export", description: "Exports the scores" }],
    permissions,
  });
  const channel = client.channels.cache.get(general.id) as TextChannel;
  return { discord, general, help, alice, client, channel };
}

const file = (name: string, text = name) =>
  new AttachmentBuilder(Buffer.from(text), { name });
const names = (message: Pick<Message, "attachments">) =>
  message.attachments.map((attachment) => attachment.name);
const download = async (url: string) => (await fetch(url)).text();

it("keeps a file the bot sends, served from its url", async () => {
  // Arrange
  const { discord, general, channel } = await world();

  // Act
  const sent = await channel.send({
    content: "Scores",
    files: [file("scores.csv", "alice,3").setDescription("Who has won")],
  });

  // Assert
  expect(sent.attachments.first()).toMatchObject({
    name: "scores.csv",
    description: "Who has won",
    contentType: "text/csv; charset=utf-8",
    size: 7,
  });
  expect(await download(sent.attachments.first()!.url)).toBe("alice,3");
  expect(discord.messages(general)[0]!.attachments).toHaveLength(1);
});

it("serves files at https urls, to a bot that downloads with node:https too", async () => {
  // Arrange
  const { alice, general, client } = await world();
  const downloads: Promise<string>[] = [];
  client.on(Events.MessageCreate, (message) => {
    for (const { url } of message.attachments.values())
      downloads.push(
        new Promise((resolve, reject) => {
          get(url, (response) => resolve(readText(response))).on(
            "error",
            reject,
          );
        }),
      );
  });

  // Act
  for (const name of ["one.txt", "two.txt"])
    await alice.post(general, {
      files: [{ name, data: Buffer.from(name), contentType: "text/plain" }],
    });
  await vi.waitFor(() => expect(downloads).toHaveLength(2));

  // Assert
  expect(await Promise.all(downloads)).toEqual(["one.txt", "two.txt"]);
});

const postedUrl = async (
  discord: Awaited<ReturnType<typeof createDiscord>>,
) => {
  const server = discord.guild("SIN");
  const posted = discord
    .member(server, "alice")
    .post(discord.textChannel(server, "general"), {
      files: [
        { name: "a.txt", data: Buffer.from("a"), contentType: "text/plain" },
      ],
    });
  return posted.attachments[0]!.url;
};

it("serves files at https urls when the kit is loaded again in the same process", async () => {
  for (const kit of ["first", "reloaded", "in another realm"]) {
    // Arrange: a runner with its own globals finds no certificate from the copy before.
    vi.resetModules();
    if (kit === "in another realm")
      Reflect.deleteProperty(
        globalThis,
        Symbol.for("discordjs-test-kit.certificate"),
      );
    const fresh = await import("../src/index.js");
    const discord = await fresh.createDiscord();

    // Act
    const response = await fetch(await postedUrl(discord));

    // Assert
    expect(await response.text(), kit).toBe("a");
    await discord["close"]();
  }
  // The copy loaded first still serves them.
  const response = await fetch(await postedUrl(await createDiscord()));
  expect(await response.text()).toBe("a");
});

it("closes with a connection open that never said anything", async () => {
  // Arrange
  const discord = await createDiscord();
  const url = new URL(await postedUrl(discord));
  const socket = connect(Number(url.port), url.hostname);
  socket.on("error", () => {});
  await once(socket, "connect");
  // The server has it too: a later connection has been answered.
  await fetch(url);
  const closed = new Promise((resolve) => socket.on("close", resolve));

  // Act
  await discord["close"]();

  // Assert
  await closed;
});

it("stores a file under the name Discord would, with the given one as its title", async () => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = await channel.send({
    files: [file("Résumé final.txt"), file("日本.txt")],
  });

  // Assert
  const [resume, unreadable] = [...sent.attachments.values()];
  expect(resume).toMatchObject({
    name: "Resume_final.txt",
    title: "Résumé final",
  });
  expect(unreadable!.name).toMatch(/^[0-9a-f]{16}\.txt$/);
});

it("types a file by its extension alone, and leaves the type out when that says nothing", async () => {
  // Arrange
  const { general, alice, channel } = await world();
  const png = Buffer.from("89504e470d0a1a0a", "hex");

  // Act
  const sent = await channel.send({
    files: [
      new AttachmentBuilder(png, { name: "chart" }),
      new AttachmentBuilder(png, { name: "chart.txt" }),
      file("rows.jsonl"),
    ],
  });
  const posted = alice.post(general, {
    files: [
      { name: "chart", data: png, contentType: "image/png" },
      { name: "water.xyz", data: png, contentType: "chemical/x-xyz" },
    ],
  });

  // Assert
  expect(sent.attachments.map((attachment) => attachment.contentType)).toEqual([
    null,
    "text/plain; charset=utf-8",
    null,
  ]);
  expect(posted.attachments.map((a) => a.content_type)).toEqual([
    undefined,
    "chemical/x-xyz",
  ]);
});

it("marks a file as a spoiler", async () => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = await channel.send({
    files: [file("ending.png").setSpoiler(true)],
  });

  // Assert
  const attachment = sent.attachments.first()!;
  expect(attachment.spoiler).toBe(true);
  expect(attachment.flags.has(AttachmentFlags.IsSpoiler)).toBe(true);
});

it("refuses a file without Attach Files, in a channel and in a forum post", async () => {
  // Arrange
  const { help, client, channel } = await world(0n);
  const forum = client.channels.cache.get(help.id) as ForumChannel;

  // Act
  const sent = channel.send({ content: "Scores", files: [file("a.txt")] });
  const posted = forum.threads.create({
    name: "Scores",
    message: { files: [file("a.txt")] },
  });

  // Assert
  await expect(sent).rejects.toMatchObject({ code: 50013, status: 403 });
  await expect(posted).rejects.toMatchObject({ code: 50013, status: 403 });
});

it("refuses to add a file in an edit without Attach Files", async () => {
  // Arrange
  const { channel } = await world(0n);
  const sent = await channel.send("Scores");

  // Act
  const edited = sent.edit({ files: [file("a.txt")] });

  // Assert
  await expect(edited).rejects.toMatchObject({ code: 50013, status: 403 });
});

it.each<[string, object, object]>([
  [
    "more than 10 files",
    { files: Array.from({ length: 11 }, (_, i) => file(`${i}.txt`)) },
    { code: 50035 },
  ],
  [
    "a file over 20 MiB",
    { files: [file("big.bin", "x".repeat(20 * 1024 * 1024 + 1))] },
    { code: 40005, status: 413 },
  ],
  [
    "a description over 1024 characters",
    { files: [file("a.txt").setDescription("x".repeat(1025))] },
    { code: 50035 },
  ],
  [
    "a component showing a file that isn't there",
    {
      components: [new FileBuilder().setURL("attachment://missing.txt")],
      flags: MessageFlags.IsComponentsV2,
    },
    { code: 50035 },
  ],
])("refuses %s", async (_, message, expected) => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = channel.send(message);

  // Assert
  await expect(sent).rejects.toMatchObject(expected);
});

it("shows a file in the embed that names it, and lists it again once the embed is gone", async () => {
  // Arrange
  const { channel } = await world();
  const embed = new EmbedBuilder()
    .setTitle("Map")
    .setImage("attachment://map.png")
    .setThumbnail("attachment://missing.png");

  // Act
  const sent = await channel.send({
    embeds: [embed],
    files: [file("map.png"), file("notes.txt")],
  });
  const shown = { ...sent.embeds[0]!.data };
  const listed = names(sent);
  const edited = await sent.edit({ content: "No map", embeds: [] });

  // Assert
  expect(listed).toEqual(["notes.txt"]);
  expect(await download(shown.image!.url)).toBe("map.png");
  expect(shown.thumbnail).toBeUndefined();
  expect(names(edited)).toEqual(["map.png", "notes.txt"]);
});

it("shows a file in the Components V2 that name it", async () => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = await channel.send({
    components: [
      new FileBuilder().setURL("attachment://scores.csv"),
      new MediaGalleryBuilder().addItems({
        media: { url: "attachment://map.png" },
      }),
    ],
    files: [file("scores.csv"), file("map.png")],
    flags: MessageFlags.IsComponentsV2,
  });

  // Assert
  const [scores, gallery] = sent.components.map((c) =>
    c.toJSON(),
  ) as unknown as [
    { name: string; file: { url: string } },
    { items: { media: { url: string } }[] },
  ];
  expect(scores.name).toBe("scores.csv");
  expect(await download(scores.file.url)).toBe("scores.csv");
  expect(await download(gallery.items[0]!.media.url)).toBe("map.png");
  expect(sent.attachments.size).toBe(0);
});

it("keeps, adds, replaces and removes files on an edit", async () => {
  // Arrange
  const { channel } = await world();
  const sent = await channel.send({ files: [file("a.txt"), file("b.txt")] });
  const [a] = [...sent.attachments.values()];

  // Act
  const textOnly = names(await sent.edit("New text"));
  const oneKept = names(await sent.edit({ attachments: [a!] }));
  const oneAdded = names(
    await sent.edit({ attachments: [a!], files: [file("c.txt")] }),
  );
  const replaced = names(await sent.edit({ files: [file("d.txt")] }));
  const removed = names(await sent.edit({ attachments: [] }));

  // Assert
  expect(textOnly).toEqual(["a.txt", "b.txt"]);
  expect(oneKept).toEqual(["a.txt"]);
  expect(oneAdded).toEqual(["a.txt", "c.txt"]);
  expect(replaced).toEqual(["d.txt"]);
  expect(removed).toEqual([]);
});

it("redescribes a file an edit keeps, but doesn't rename it or take one that isn't there", async () => {
  // Arrange
  const { channel, client } = await world();
  const sent = await channel.send({ files: [file("a.txt")] });
  const { id } = sent.attachments.first()!;
  const edit = (entry: object) =>
    client.rest.patch(Routes.channelMessage(channel.id, sent.id), {
      body: { attachments: [entry] },
    });

  // Act
  const described = await edit({ id, description: "Scores" });
  const renamed = edit({ id, filename: "b.txt" });
  const absent = edit({ id: "1" });

  // Assert
  expect(described).toMatchObject({
    attachments: [{ id, filename: "a.txt", description: "Scores" }],
  });
  await expect(renamed).rejects.toMatchObject({ code: 50035 });
  await expect(absent).rejects.toMatchObject({ code: 50035 });
});

it("takes files on an interaction's reply, its edit and its follow-ups", async () => {
  // Arrange
  const { discord, general, alice, client } = await world(0n);
  client.on(Events.InteractionCreate, async (i: Interaction) => {
    if (!i.isChatInputCommand()) return;
    await i.reply({ files: [file("reply.txt")] });
    await i.editReply({ files: [file("edit.txt")] });
    const followUp = await i.followUp({ files: [file("follow-up.txt")] });
    await i.editReply({
      message: followUp,
      content: "All done",
      files: [file("follow-up-edit.txt")],
    });
  });

  // Act
  await alice.runCommand(general, "export");
  await discord.waitForMessage(general, "All done");

  // Assert
  const files = discord
    .messages(general)
    .map((m) => m.attachments.map((a) => a.filename));
  expect(files).toEqual([["edit.txt"], ["follow-up-edit.txt"]]);
  const [edited] = discord.messages(general);
  expect(await download(edited!.attachments[0]!.url)).toBe("edit.txt");
});

it("takes a file on a deferred reply", async () => {
  // Arrange
  const { general, alice, client } = await world(0n);
  client.on(Events.InteractionCreate, async (i: Interaction) => {
    if (!i.isChatInputCommand()) return;
    await i.deferReply();
    await i.editReply({ content: "Here", files: [file("late.txt")] });
  });

  // Act
  const reply = await alice.runCommand(general, "export");

  // Assert
  expect(reply.attachments.map((a) => a.filename)).toEqual(["late.txt"]);
});

it("takes files on a webhook's messages without Attach Files", async () => {
  // Arrange
  const { channel } = await world(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "news" });

  // Act
  const sent = await webhook.send({ files: [file("news.txt")] });
  const edited = await webhook.editMessage(sent.id, {
    files: [file("correction.txt")],
  });

  // Assert
  expect(names(sent)).toEqual(["news.txt"]);
  expect(names(edited)).toEqual(["correction.txt"]);
});

it("takes a file on a forum post", async () => {
  // Arrange
  const { help, client } = await world();
  const forum = client.channels.cache.get(help.id) as ForumChannel;

  // Act
  const post = await forum.threads.create({
    name: "Rules",
    message: { files: [file("rules.txt")] },
  });

  // Assert
  const starter = await post.fetchStarterMessage();
  expect(names(starter!)).toEqual(["rules.txt"]);
  expect(await download(starter!.attachments.first()!.url)).toBe("rules.txt");
});
