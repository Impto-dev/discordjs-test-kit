/** Members of a server that makes them accept its rules before they can do anything there. */
import { once } from "node:events";
import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

async function world() {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [{ name: "ping", description: "Pings" }],
  });
  const guild = client.guilds.cache.get(server.id)!;
  return { discord, server, general, client, guild };
}

it("announces a member who has yet to accept the rules as pending, then the update once they have", async () => {
  // Arrange
  const { discord, server, client, guild } = await world();
  const joined = once(client, Events.GuildMemberAdd);
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const [member] = await joined;
  const onJoin = member.pending;
  const updated = once(client, Events.GuildMemberUpdate);

  // Act
  alice.acceptRules();

  // Assert
  const [before, after] = await updated;
  expect([onJoin, before.pending, after.pending]).toEqual([true, true, false]);
  const fetched = await guild.members.fetch({ user: alice.id, force: true });
  expect(fetched.pending).toBe(false);
});

it("lets a member do nothing in the server until they accept its rules", async () => {
  // Arrange
  const { discord, server, general } = await world();
  const lobby = discord.voiceChannel(server, "Lobby");
  const help = discord.forum(server, "help");
  const welcome = discord.owner(server).post(general, { content: "Welcome" });
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const refusal =
    "Alice can't do anything in g before accepting its rules: call acceptRules() first";

  // Act
  const actions = [
    () => alice.post(general, { content: "hi" }),
    () => alice.react(welcome, "👋"),
    () => alice.startTyping(general),
    () => alice.postInForum(help, { title: "Help", content: "?" }),
    () => alice.joinVoice(lobby),
    () => alice.setNickname("Al"),
    () => alice.createInvite(general),
  ];
  const command = alice.runCommand(general, "ping");

  // Assert
  for (const action of actions) expect(action).toThrow(refusal);
  await expect(command).rejects.toThrow(refusal);
  alice.acceptRules();
  expect(alice.post(general, { content: "hi" }).content).toBe("hi");
});

it("lets a member leave, or message the bot, without accepting the rules", async () => {
  // Arrange
  const { discord, server, client } = await world();
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const heard = once(client, Events.MessageCreate);
  const left = once(client, Events.GuildMemberRemove);

  // Act
  alice.dm({ content: "What are the rules?" });
  alice.leaveGuild();

  // Assert
  expect((await heard)[0].content).toBe("What are the rules?");
  expect((await left)[0].id).toBe(alice.id);
});

it("has the member who joins through an invite accept the rules too", async () => {
  // Arrange
  const { discord, server, general, client } = await world();
  const invite = discord.owner(server).createInvite(general);
  const joined = once(client, Events.GuildMemberAdd);

  // Act
  discord.member(server, "Alice", { invite, acceptedRules: false });

  // Assert
  expect((await joined)[0].pending).toBe(true);
});

it("has no rules to accept for a member who already did, nor for another bot", async () => {
  // Arrange
  const { discord, server, client } = await world();
  const alice = discord.member(server, "Alice");
  await discord.waitForIdle(); // Alice's own join is heard before.
  const joined = once(client, Events.GuildMemberAdd);
  discord.member(server, "Carl-bot", { bot: true, acceptedRules: false });

  // Act
  const again = () => alice.acceptRules();

  // Assert
  expect(again).toThrow("Alice has no rules to accept in g");
  const [bot] = await joined;
  expect([bot.user.username, bot.pending]).toEqual(["Carl-bot", false]);
});

it("lets a bot see how old a new member's account is", async () => {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    ...discord.clientOptions,
  });
  const ages: number[] = [];
  client.on(Events.GuildMemberAdd, ({ user }) =>
    ages.push(Math.round((Date.now() - user.createdTimestamp) / 86_400_000)),
  );
  await discord.start(client);

  discord.member(server, "Alice");
  discord.member(server, "Bob", { accountAgeDays: 400 });
  await discord.waitForIdle();

  expect(ages).toEqual([0, 400]);
});
