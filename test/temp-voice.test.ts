/**
 * A join-to-create bot: joining the lobby makes a room with a limit, right below it, and the room's
 * chat holds a panel its owner locks it with.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  VideoQualityMode,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const LOCK = new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder()
    .setCustomId("lock")
    .setLabel("Lock")
    .setStyle(ButtonStyle.Secondary),
);

function createBot(options: object, { keepsItself = true } = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    ...options,
  });
  client.on(Events.VoiceStateUpdate, async (before, after) => {
    if (after.channel?.name === "lobby") {
      const room = await after.guild.channels.create({
        name: `${after.member!.displayName}'s room`,
        type: ChannelType.GuildVoice,
        position: after.channel.rawPosition + 1,
        userLimit: 2,
        bitrate: 32_000,
        videoQualityMode: VideoQualityMode.Full,
      });
      await room.send({ content: "Your room", components: [LOCK] });
      await after.setChannel(room);
    }
    const left = before.channel;
    if (left && left.name !== "lobby" && !left.members.size)
      await left.delete();
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || !interaction.inCachedGuild()) return;
    const room = interaction.channel!;
    if (room.type !== ChannelType.GuildVoice) return;
    await interaction.deferReply();
    const { Connect } = PermissionFlagsBits;
    try {
      await room.permissionOverwrites.set([
        ...(keepsItself ? [{ id: client.user!, allow: [Connect] }] : []),
        { id: interaction.guild.roles.everyone, deny: [Connect] },
      ]);
      await room.edit({ userLimit: 5 });
      await interaction.editReply("Locked.");
    } catch (error) {
      await interaction.editReply((error as Error).message);
    }
  });
  return client;
}

const PERMISSIONS =
  Permission.ManageChannels |
  Permission.ManageRoles |
  Permission.Connect |
  Permission.MoveMembers |
  Permission.ReadMessageHistory;

async function world(bot?: Parameters<typeof createBot>[1]) {
  const discord = await createDiscord();
  const server = discord.guild("server");
  const lobby = discord.voiceChannel(server, "lobby");
  const alice = discord.member(server, "Alice");
  const client = createBot(discord.clientOptions, bot);
  await discord.start(client, { permissions: PERMISSIONS });
  return { discord, server, lobby, alice, client };
}

it("makes a room where and how the bot asks, and takes it away once empty", async () => {
  const { discord, server, lobby, alice, client } = await world();

  alice.joinVoice(lobby);
  const room = await discord.waitForVoiceChannel(server, "Alice's room");
  await discord.waitForIdle();

  const made = await client.channels.fetch(room.id, { force: true });
  expect(made).toMatchObject({
    userLimit: 2,
    bitrate: 32_000,
    videoQualityMode: VideoQualityMode.Full,
  });
  const first = client.channels.cache.get(lobby.id);
  expect(made).toHaveProperty(
    "rawPosition",
    (first as { rawPosition: number }).rawPosition + 1,
  );

  alice.leaveVoice();
  await discord.waitForIdle();
  expect(client.channels.cache.has(room.id)).toBe(false);
});

it("lets nobody into a full room but those who can move members", async () => {
  const { discord, server, lobby, alice } = await world();
  alice.joinVoice(lobby);
  const room = await discord.waitForVoiceChannel(server, /room/);
  await discord.waitForIdle();
  discord.member(server, "Bob").joinVoice(room);

  const carol = discord.member(server, "Carol");
  expect(() => carol.joinVoice(room)).toThrow(/Alice's room: it's full/);
  discord.owner(server).joinVoice(room);
});

it("runs a panel in a voice channel's chat", async () => {
  const { discord, server, lobby, alice, client } = await world();
  alice.joinVoice(lobby);
  const room = await discord.waitForVoiceChannel(server, "Alice's room");
  await discord.waitForIdle();
  alice.post(room, { content: "hi" });

  const [panel] = discord.messages(room);
  const answer = await alice.click(panel!, "Lock");

  expect(answer.content).toBe("Locked.");
  expect(client.channels.cache.get(room.id)).toHaveProperty("userLimit", 5);
  const bob = discord.member(server, "Bob");
  expect(() => bob.joinVoice(room)).toThrow(/without View Channel and Connect/);
});

it("shuts a bot out of the room it closes to everyone, itself included", async () => {
  const { discord, server, lobby, alice } = await world({ keepsItself: false });
  alice.joinVoice(lobby);
  const room = await discord.waitForVoiceChannel(server, "Alice's room");
  await discord.waitForIdle();

  const [panel] = discord.messages(room);
  const answer = await alice.click(panel!, "Lock");

  expect(answer.content).toBe("Missing Access");
});

it("refuses a position below zero and a limit past 99", async () => {
  const { server, client } = await world();
  const guild = client.guilds.cache.get(server.id)!;
  const make = (options: object) =>
    guild.channels.create({
      name: "room",
      type: ChannelType.GuildVoice,
      ...options,
    });
  await expect(make({ position: -1 })).rejects.toMatchObject({ code: 50035 });
  await expect(make({ userLimit: 100 })).rejects.toMatchObject({ code: 50035 });
});
