import { once } from "node:events";
import { Readable } from "node:stream";
import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  VoiceConnectionStatus,
} from "@discordjs/voice";
import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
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

async function start() {
  const guild = mock.createGuild("g");
  const lobby = mock.createVoiceChannel(guild, "lobby");
  mock.grantBot(Permission.ViewChannel | Permission.Connect | Permission.Speak);
  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  const cached = client.guilds.cache.get(guild.id)!;
  return { guild, lobby, cached };
}

async function connect(cached: Guild, channelId: string) {
  const connection = joinVoiceChannel({
    channelId,
    guildId: cached.id,
    adapterCreator: cached.voiceAdapterCreator,
  });
  await entersState(connection, VoiceConnectionStatus.Ready, 5_000);
  return connection;
}

const joinWithOp4 = (cached: Guild, channelId: string) =>
  cached.shard.send({
    op: 4,
    d: {
      guild_id: cached.id,
      channel_id: channelId,
      self_mute: false,
      self_deaf: false,
    },
  });

/** The voice packets the bot gets from now on, as "name channel". */
function packets() {
  const heard: string[] = [];
  client.on(
    Events.Raw,
    (packet: { t?: string; d: { channel_id?: string | null } }) => {
      if (packet.t === "VOICE_STATE_UPDATE")
        heard.push(`${packet.t} ${packet.d.channel_id}`);
      if (packet.t === "VOICE_SERVER_UPDATE") heard.push(packet.t);
    },
  );
  return heard;
}

/** 50 Opus frames of noise, as a music bot's already-encoded track would be. */
const track = () =>
  Readable.from(
    Array.from({ length: 50 }, () => Buffer.from([0xfc, 0xff, 0xfe, 0x01])),
  );

it("connects the bot's voice connection and hears the audio it plays", async () => {
  const { lobby, cached } = await start();

  const connection = joinVoiceChannel({
    channelId: lobby.id,
    guildId: cached.id,
    adapterCreator: cached.voiceAdapterCreator,
  });
  await entersState(connection, VoiceConnectionStatus.Ready, 5_000);
  const player = createAudioPlayer();
  connection.subscribe(player);
  player.play(createAudioResource(track(), { inputType: StreamType.Opus }));
  await entersState(player, AudioPlayerStatus.Playing, 5_000);
  await entersState(player, AudioPlayerStatus.Idle, 5_000);

  const session = mock.voiceServer.sessions.get(cached.id)!;
  expect(session.channelId).toBe(lobby.id);
  expect(session.soundPackets).toBe(50);
  expect(cached.members.me?.voice.channelId).toBe(lobby.id);

  connection.destroy();
  await new Promise((r) => setTimeout(r, 50));
  expect(mock.voiceServer.sessions.has(cached.id)).toBe(false);
  mock.assertNoUnhandledRequests();
});

it("refuses a voice connection that doesn't offer DAVE with 4017", async () => {
  const { lobby, cached } = await start();

  const connection = joinVoiceChannel({
    channelId: lobby.id,
    guildId: cached.id,
    adapterCreator: cached.voiceAdapterCreator,
    daveEncryption: false,
  });
  // @discordjs/voice rejoins after any close but 4014, so it never gets ready.
  while (!mock.voiceServer.refusals.has(cached.id))
    await new Promise((r) => setTimeout(r, 10));
  connection.destroy();

  expect(mock.voiceServer.refusals.get(cached.id)!.why).toBe(
    "the voice server closed the bot's connection with 4017 E2EE/DAVE protocol required",
  );
});

it("gives a Lavalink-style bot the voice server for its own op 4, as TitanBot's riffy reads it", async () => {
  const { lobby, cached } = await start();
  // riffy forwards the raw packet (TitanBot's riffySetup.js); discord.js before 14.27 doesn't emit
  // voiceServerUpdate at all.
  const server = new Promise<{
    token: string;
    endpoint: string;
    guild_id: string;
  }>((resolve) =>
    client.on(Events.Raw, (packet: { t?: string; d: never }) => {
      if (packet.t === "VOICE_SERVER_UPDATE") resolve(packet.d);
    }),
  );

  cached.shard.send({
    op: 4,
    d: {
      guild_id: cached.id,
      channel_id: lobby.id,
      self_mute: false,
      self_deaf: true,
    },
  });
  const update = await server;

  expect(update.endpoint).toMatch(/^127\.0\.0\.1:\d+$/);
  expect(update.guild_id).toBe(cached.id);
  expect(mock.voiceServer.sessions.get(cached.id)?.token).toBe(update.token);
  expect(cached.members.me?.voice.selfDeaf).toBe(true);
});

it("ignores the bot joining a channel it can't connect to, a text channel or an unknown one", async () => {
  // Arrange
  const { guild, lobby, cached } = await start();
  const locked = mock.createVoiceChannel(guild, "locked");
  const text = mock.createTextChannel(guild, "text");
  mock.setOverwrite(
    locked,
    { id: mock.state.bot.id, type: 1 },
    { deny: Permission.Connect },
  );
  await connect(cached, lobby.id);
  const heard = packets();

  // Act
  for (const id of [locked.id, text.id, "1572343051337342999"])
    joinWithOp4(cached, id);
  joinWithOp4(cached, lobby.id);

  // Assert: only the last one, where it already is, gets an answer, and no new voice server.
  await vi.waitFor(() =>
    expect(heard).toEqual([`VOICE_STATE_UPDATE ${lobby.id}`]),
  );
  await new Promise((r) => setTimeout(r, 50));
  expect(heard).toHaveLength(1);
  expect(cached.members.me?.voice.channelId).toBe(lobby.id);
  mock.assertNoUnhandledRequests();
});

it("closes the bot's connection when it's disconnected, for good when others stay in the call", async () => {
  // Arrange
  const { guild, lobby, cached } = await start();
  mock.grantBot(Permission.MoveMembers);
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.joinVoice(guild, alice, lobby);
  const connection = await connect(cached, lobby.id);

  // Act
  await cached.members.me!.voice.disconnect();

  // Assert
  await entersState(connection, VoiceConnectionStatus.Disconnected, 2_000);
  expect(connection.state).toMatchObject({ closeCode: 4014 });
  expect(mock.voiceServer.sessions.has(cached.id)).toBe(false);
  connection.destroy();
});

it("ends the call when the bot was alone in it, so @discordjs/voice joins again", async () => {
  // Arrange
  const { lobby, cached } = await start();
  mock.grantBot(Permission.MoveMembers);
  const connection = await connect(cached, lobby.id);
  const heard = packets();

  // Act
  await cached.members.me!.voice.disconnect();

  // Assert
  await vi.waitFor(() =>
    expect(heard).toEqual([
      "VOICE_STATE_UPDATE null",
      `VOICE_STATE_UPDATE ${lobby.id}`,
      "VOICE_SERVER_UPDATE",
    ]),
  );
  await entersState(connection, VoiceConnectionStatus.Ready, 2_000);
  connection.destroy();
});

it("hands the bot a new voice server when it's moved, and nothing when it's moved nowhere", async () => {
  // Arrange
  const { guild, lobby, cached } = await start();
  mock.grantBot(Permission.MoveMembers);
  const games = mock.createVoiceChannel(guild, "games");
  const connection = await connect(cached, lobby.id);
  const heard = packets();

  // Act
  await cached.members.me!.voice.setChannel(lobby.id);
  await cached.members.me!.voice.setChannel(games.id);

  // Assert
  await vi.waitFor(() => expect(heard).toContain("VOICE_SERVER_UPDATE"));
  expect(heard[0]).toBe(`VOICE_STATE_UPDATE ${games.id}`);
  await vi.waitFor(() =>
    expect(mock.voiceServer.sessions.get(cached.id)?.secretKey).toBeDefined(),
  );
  await entersState(connection, VoiceConnectionStatus.Ready, 2_000);
  expect(mock.voiceServer.sessions.get(cached.id)?.channelId).toBe(games.id);
  connection.destroy();
});

it("takes everyone out of a voice channel that's deleted, the bot's connection included", async () => {
  // Arrange
  const { guild, lobby, cached } = await start();
  mock.grantBot(Permission.ManageChannels);
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.joinVoice(guild, alice, lobby);
  const connection = await connect(cached, lobby.id);

  // Act
  await cached.channels.delete(lobby.id);

  // Assert
  await entersState(connection, VoiceConnectionStatus.Disconnected, 2_000);
  expect(cached.members.me?.voice.channelId).toBeNull();
  expect(cached.voiceStates.cache.get(alice.id)?.channelId).toBeNull();
  connection.destroy();
});
