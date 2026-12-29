import { once } from "node:events";
import {
  Client,
  ApplicationCommandType,
  ComponentType,
  Events,
  GatewayIntentBits,
  MessageFlags,
  MessageType,
  SlashCommandBuilder,
  type TextChannel,
} from "discord.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";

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
  const general = mock.createTextChannel(guild, "general");
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    ...mock.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === "vanish") {
      await interaction.deferReply();
      await interaction.deleteReply();
    }
    if (interaction.commandName === "notes") {
      await interaction.reply("notes");
      const note = await interaction.followUp("draft");
      await interaction.webhook.editMessage(note, { content: "final" });
      const scratch = await interaction.followUp("scratch");
      await interaction.deleteReply(scratch);
    }
    if (interaction.commandName === "secret") {
      await interaction.reply("public");
      const hidden = await interaction.followUp({
        content: "hidden",
        flags: MessageFlags.Ephemeral,
      });
      await interaction.webhook
        .editMessage(hidden, { content: "edited" })
        .catch(() => undefined);
    }
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  await client.application!.commands.set(
    ["vanish", "notes", "secret"].map((name) =>
      new SlashCommandBuilder().setName(name).setDescription(name).toJSON(),
    ),
  );
  return { general, alice };
}

it("deletes a deferred reply: the message is gone, the bot hears it, and the run says so", async () => {
  const { general, alice } = await start();
  const deleted = vi.fn();
  client.on(Events.MessageDelete, deleted);

  const run = mock.as(alice).slashCommand(general, "vanish", {});

  await expect(run.reply()).rejects.toThrow("the bot deleted its reply");
  expect(mock.messagesIn(general)).toEqual([]);
  await vi.waitFor(() => expect(deleted).toHaveBeenCalledOnce());
  mock.assertNoUnhandledRequests();
});

it("edits and deletes followups by id", async () => {
  const { general, alice } = await start();

  const run = mock.as(alice).slashCommand(general, "notes", {});

  await run.waitUntil((r) => r.followups.length === 1 && !!r.original);
  await mock.waitForIdle();
  expect(mock.messagesIn(general).map((m) => m.content)).toEqual([
    "notes",
    "final",
  ]);
  mock.assertNoUnhandledRequests();
});

it("records a Gap for editing an ephemeral followup, which Discord's docs don't support", async () => {
  const { general, alice } = await start();

  mock.as(alice).slashCommand(general, "secret", {});

  await vi.waitFor(() =>
    expect(() => mock.assertNoUnhandledRequests()).toThrow(
      /PATCH an ephemeral followup/,
    ),
  );
});

it("names the command and who ran it on its reply, and points a button's answer at the message", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  const openers: (string | undefined)[] = [];
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.reply({
        components: [
          {
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: 1,
                custom_id: "add",
                label: "Add",
              },
            ],
          },
        ],
      });
    if (interaction.isButton()) {
      openers.push(interaction.message.interaction?.user.id);
      await interaction.reply("Added");
    }
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  await client.application!.commands.set([
    new SlashCommandBuilder()
      .setName("notes")
      .setDescription("Notes")
      .addSubcommand((s) => s.setName("open").setDescription("Open them")),
  ]);

  // Act
  const menu = await mock.as(alice).slashCommand(general, "notes open").reply();
  const answer = await mock.as(alice).clickButton(menu, "Add").reply();

  // Assert
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const fetched = await channel.messages.fetch(menu.id);
  expect(fetched.interaction).toMatchObject({
    commandName: "notes open",
    user: { id: alice.id },
  });
  expect(openers).toEqual([alice.id]);
  const added = await channel.messages.fetch(answer.id);
  expect(added.interaction).toBeNull();
  expect((await added.fetchReference()).id).toBe(menu.id);
});

// Discord's docs, resources/message: CONTEXT_MENU_COMMAND, target_message_id and target_user.
it("points the answer to a message command at that message, and says whom a user command was used on", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const alice = mock.createUser("alice");
  const bob = mock.createUser("bob");
  mock.addMember(guild, alice);
  mock.addMember(guild, bob);
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isContextMenuCommand()) return;
    await interaction.reply("Noted");
    await interaction.followUp("Anything else?");
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  await client.application!.commands.set([
    { name: "Quote", type: ApplicationCommandType.Message },
    { name: "Greet", type: ApplicationCommandType.User },
  ]);
  const said = mock.as(bob).sendMessage(general, "To be or not to be");

  // Act
  const quote = await mock
    .as(alice)
    .contextMenu(general, said, "Quote")
    .reply();
  await mock.waitForIdle();
  const greet = await mock.as(alice).contextMenu(general, bob, "Greet").reply();

  // Assert
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const quoted = await channel.messages.fetch(quote.id);
  expect(quoted.type).toBe(MessageType.ContextMenuCommand);
  expect((await quoted.fetchReference()).content).toBe("To be or not to be");
  const followUp = mock
    .messagesIn(general)
    .find((m) => m.content === "Anything else?")!;
  expect(followUp.message_reference).toBeUndefined();
  expect(followUp.interaction_metadata).toMatchObject({
    target_message_id: said.id,
  });
  expect(greet.interaction_metadata).toMatchObject({
    target_user: { id: bob.id },
  });
});
