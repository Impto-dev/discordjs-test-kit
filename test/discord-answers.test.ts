import { once } from "node:events";
import { Client, DiscordAPIError, Events, Routes } from "discord.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";
import answers from "./fixtures/discord-answers.json" with { type: "json" };

// Each request here was sent to the test guild on 2026-12-29, and its answer kept in
// fixtures/discord-answers.json: every problem as "where CODE: message", or none when Discord took it.

const row = (...components: object[]) => ({ type: 1, components });
const btn = (x: object = {}) => ({
  type: 2,
  style: 1,
  label: "Go",
  custom_id: "go",
  ...x,
});
const opt = (v: string, x: object = {}) => ({ label: v, value: v, ...x });
const sel = (x: object = {}) => ({
  type: 3,
  custom_id: "pick",
  options: [opt("a"), opt("b")],
  ...x,
});
const m = (...components: object[]) => ({ content: "x", components });
const e = (...embeds: object[]) => ({ embeds });
const v2 = (...components: object[]) => ({ flags: 32768, components });
const td = (content: string) => ({ type: 10, content });
const long = (n: number) => "a".repeat(n);
const fire = (n: number) => "🔥".repeat(n);
const c = (x: object = {}) => ({ name: "dtk", description: "d", ...x });
const o = (x: object = {}) => ({
  type: 3,
  name: "o",
  description: "d",
  ...x,
});

const choice = (type: number, value: unknown, x: object = {}) => [
  c({ options: [o({ type, choices: [{ name: "a", value, ...x }] })] }),
];

const messages: Record<string, object> = {
  linkAndId: m(row(btn({ style: 5, url: "https://example.com" }))),
  urlOnPrimary: m(row(btn({ url: "https://example.com" }))),
  badLabelAndDup: m(row(btn({ label: long(81) }), btn())),
  noLabelAndDup: m(row(btn({ label: undefined }), btn())),
  noLabelNoId: m(row({ type: 2, style: 1 })),
  contentAndMeaning: {
    ...m(row(btn({ label: undefined }))),
    content: long(2001),
  },
  embedAndMeaning: {
    ...m(row(btn({ label: undefined }))),
    content: undefined,
    embeds: [{ color: 1 }],
  },
  contentAndShape: {
    ...m(row(btn({ label: long(81) }))),
    content: long(2001),
  },
  contentAndEmbedShape: {
    content: long(2001),
    embeds: [{ title: long(257) }],
  },
  contentAndEmbedMeaning: { content: long(2001), embeds: [{ color: 1 }] },
  contentAndMentions: {
    content: long(2001),
    allowed_mentions: { parse: ["users"], users: ["1587350620992438276"] },
  },
  contentAndSticker: {
    content: long(2001),
    sticker_ids: ["1587350620992438276"],
  },
  v2Content2001: { ...v2(td("a")), content: long(2001) },
  // Discord counts an emoji for one, not for two as JavaScript does.
  fireContent1001: { content: fire(1001) },
  fireContent2000: { content: fire(2000) },
  fireContent2001: { content: fire(2001) },
  fireLabel50: m(row(btn({ label: fire(50) }))),
  fireLabel81: m(row(btn({ label: fire(81) }))),
  fireId60: m(row(btn({ custom_id: fire(60) }))),
  fireId101: m(row(btn({ custom_id: fire(101) }))),
  fireOption60: m(
    row(
      sel({
        placeholder: fire(100),
        options: [opt(fire(60), { description: fire(60) })],
      }),
    ),
  ),
  fireTitle200: e({ title: fire(200) }),
  firePoll40: {
    poll: {
      question: { text: fire(200) },
      answers: [{ poll_media: { text: fire(40) } }],
    },
  },
  fireV2Text2500: v2(td(fire(2500))),
  fireNonce: { content: "x", nonce: fire(20) },
  premiumNoSku: m(row({ type: 2, style: 6 })),
  emptyObjects: { content: "x", embeds: {}, components: {} },
  fieldsObject: e({ title: "t", fields: {} }),
  blankId: m(row(btn({ custom_id: "  " }))),
  disabledNoOptions: m(row(sel({ disabled: true, options: [] }))),
  userMax5: m(row({ type: 5, custom_id: "p", max_values: 5, min_values: 6 })),
  minZero: m(row(sel({ min_values: 0, options: [opt("a")] }))),
  v2TextWith2000: v2(td(long(4000))),
  v2ButtonLabelCounts: v2(td(long(3999)), row(btn({ label: "aaaa" }))),
  selNoOptions: m(row(sel({ options: [] }))),
  selOptionsMissing: m(row({ type: 3, custom_id: "p" })),
  sel26: m(
    row(sel({ options: Array.from({ length: 26 }, (_, i) => opt(`o${i}`)) })),
  ),
  selMaxOverOptions: m(row(sel({ max_values: 5 }))),
  selMinOverMax: m(row(sel({ min_values: 2, max_values: 1 }))),
  selMin26: m(row(sel({ min_values: 26 }))),
  selMax0: m(row(sel({ max_values: 0 }))),
  selMinOverOptions: m(row(sel({ min_values: 3, max_values: 3 }))),
  selDupValues: m(row(sel({ options: [opt("a"), opt("a")] }))),
  selTwoDefaults: m(
    row(
      sel({
        options: [opt("a", { default: true }), opt("b", { default: true })],
      }),
    ),
  ),
  selLabelEmpty: m(row(sel({ options: [{ label: "", value: "a" }] }))),
  selValueEmpty: m(row(sel({ options: [{ label: "a", value: "" }] }))),
  selLabel101: m(row(sel({ options: [{ label: long(101), value: "a" }] }))),
  selValue101: m(row(sel({ options: [{ label: "a", value: long(101) }] }))),
  selDesc101: m(row(sel({ options: [opt("a", { description: long(101) })] }))),
  selDescEmpty: m(row(sel({ options: [opt("a", { description: "" })] }))),
  selPlaceholder151: m(row(sel({ placeholder: long(151) }))),
  selEmojiBad: m(
    row(sel({ options: [opt("a", { emoji: { name: "nope" } })] })),
  ),
  selEmojiUnicode: m(
    row(sel({ options: [opt("a", { emoji: { name: "🔥" } })] })),
  ),
  selNoId: m(row({ type: 3, options: [opt("a")] })),
  selIdEmpty: m(row(sel({ custom_id: "" }))),
  selRequired: m(row(sel({ required: true }))),
  twoSelects: m(row(sel(), sel({ custom_id: "two" }))),
  selAndButton: m(row(sel(), btn())),
  dupIds: m(row(btn(), btn())),
  dupIdsAcrossRows: m(row(btn()), row(sel({ custom_id: "go" }))),
  btnNoLabel: m(row({ type: 2, style: 1, custom_id: "a" })),
  btnLabelEmpty: m(row(btn({ label: "" }))),
  btnLabelEmptyEmoji: m(row(btn({ label: "", emoji: { name: "🔥" } }))),
  btnLabelBlank: m(row(btn({ label: "   " }))),
  btnLabel81: m(row(btn({ label: long(81) }))),
  btnNoId: m(row({ type: 2, style: 1, label: "a" })),
  btnIdEmpty: m(row(btn({ custom_id: "" }))),
  btnId101: m(row(btn({ custom_id: long(101) }))),
  btnLinkNoUrl: m(row({ type: 2, style: 5, label: "a" })),
  btnLinkId: m(
    row({ type: 2, style: 5, label: "a", url: "https://a.b", custom_id: "x" }),
  ),
  btnLinkBad: m(row({ type: 2, style: 5, label: "a", url: "nope" })),
  btnLinkFtp: m(row({ type: 2, style: 5, label: "a", url: "ftp://a.b" })),
  btnLinkEmpty: m(row({ type: 2, style: 5, label: "a", url: "" })),
  btnLinkDiscord: m(
    row({ type: 2, style: 5, label: "a", url: "discord://-/settings" }),
  ),
  btnLink513: m(
    row({ type: 2, style: 5, label: "a", url: `https://a.b/${long(520)}` }),
  ),
  btnUrlOnPrimary: m(row(btn({ url: "https://a.b" }))),
  btnStyle9: m(row(btn({ style: 9 }))),
  btnNoStyle: m(row({ type: 2, label: "a", custom_id: "a" })),
  btnEmojiBad: m(row(btn({ emoji: { name: "nope" } }))),
  btnEmojiUnknownId: m(
    row(btn({ emoji: { id: "1572343051337342976", name: "x" } })),
  ),
  btnPremium: m(row({ type: 2, style: 6, sku_id: "1572343051337342976" })),
  btnEmojiOnly: m(
    row({ type: 2, style: 1, custom_id: "a", emoji: { name: "🔥" } }),
  ),
  rowEmpty: m(row()),
  row6: m(row(...[1, 2, 3, 4, 5, 6].map((i) => btn({ custom_id: `${i}` })))),
  rows6: m(...[1, 2, 3, 4, 5, 6].map((i) => row(btn({ custom_id: `${i}` })))),
  rowNested: m(row(row(btn()))),
  textInput: m(row({ type: 4, custom_id: "a", style: 1, label: "a" })),
  unknownType: m(row({ type: 99 })),
  bareButton: m(btn()),
  userSelDefaults: m(
    row({
      type: 5,
      custom_id: "u",
      default_values: [{ id: "1572343051337342976", type: "role" }],
    }),
  ),
  chanSelTypes: m(row({ type: 8, custom_id: "u", channel_types: [99] })),
  userSelMax26: m(row({ type: 5, custom_id: "u", max_values: 26 })),
  fieldNameEmpty: e({ title: "t", fields: [{ name: "", value: "v" }] }),
  fieldValueEmpty: e({ title: "t", fields: [{ name: "n", value: "" }] }),
  fieldBlank: e({ title: "t", fields: [{ name: " ", value: " " }] }),
  fieldZwsp: e({ title: "t", fields: [{ name: "\u200b", value: "\u200b" }] }),
  fieldValueNumber: e({ title: "t", fields: [{ name: "n", value: 5 }] }),
  fieldMissing: e({ title: "t", fields: [{ name: "n" }] }),
  fieldsOnlyEmpty: e({ fields: [{ name: "", value: "" }] }),
  footerEmpty: e({ title: "t", footer: { text: "" } }),
  footerIconOnly: e({ title: "t", footer: { icon_url: "https://a.b/c.png" } }),
  authorEmpty: e({ title: "t", author: { name: "" } }),
  authorIconOnly: e({ title: "t", author: { icon_url: "https://a.b/c.png" } }),
  footerIconBad: e({ title: "t", footer: { text: "f", icon_url: "nope" } }),
  authorUrlBad: e({ title: "t", author: { name: "f", url: "nope" } }),
  authorIconBad: e({ title: "t", author: { name: "f", icon_url: "nope" } }),
  thumbBad: e({ title: "t", thumbnail: { url: "nope" } }),
  thumbEmpty: e({ title: "t", thumbnail: { url: "" } }),
  imageEmpty: e({ title: "t", image: { url: "" } }),
  titleBlank: e({ title: "   " }),
  descEmpty: e({ description: "" }),
  colorBig: e({ title: "t", color: 16777216 }),
  colorNeg: e({ title: "t", color: -1 }),
  colorString: e({ title: "t", color: "#ff0000" }),
  timestampBad: e({ title: "t", timestamp: "yesterday" }),
  timestampNumber: e({ title: "t", timestamp: 1700000000000 }),
  titleNumber: e({ title: 5 }),
  contentNumber: { content: 5 },
  contentObject: { content: { a: 1 } },
  embedsObject: { embeds: { title: "t" } },
  componentsObject: { content: "x", components: row(btn()) },
  v2TextEmpty: v2(td("")),
  v2Text4001: v2(td(long(4001))),
  v2TextSum: v2(td(long(2500)), td(long(2500))),
  v2SectionNoAccessory: v2({ type: 9, components: [td("a")] }),
  v2Section4: v2({
    type: 9,
    components: [td("a"), td("a"), td("a"), td("a")],
    accessory: btn(),
  }),
  v2SectionEmpty: v2({ type: 9, components: [], accessory: btn() }),
  v2SectionBadAccessory: v2({
    type: 9,
    components: [td("a")],
    accessory: sel(),
  }),
  v2ContainerEmpty: v2({ type: 17, components: [] }),
  v2Nested: v2({ type: 17, components: [{ type: 17, components: [td("a")] }] }),
  v2GalleryEmpty: v2({ type: 12, items: [] }),
  v2Gallery11: v2({
    type: 12,
    items: Array.from({ length: 11 }, () => ({
      media: { url: "https://a.b/c.png" },
    })),
  }),
  v2BareButton: v2(btn()),
  v2BareSelect: v2(sel()),
  v2SeparatorOnly: v2({ type: 14 }),
  v2SelEmpty: v2(row(sel({ options: [] }))),
  v2DupIds: v2(row(btn()), row(btn())),
  v2ThumbBad: v2({
    type: 9,
    components: [td("a")],
    accessory: { type: 11, media: { url: "nope" } },
  }),
  v2ContainerAccentBad: v2({
    type: 17,
    accent_color: 99999999,
    components: [td("a")],
  }),
  v2SpacingBad: v2(td("a"), { type: 14, spacing: 5 }),
  v2FieldId: v2(
    { type: 10, content: "a", id: 7 },
    { type: 10, content: "b", id: 7 },
  ),
  pollNoAnswers: { poll: { question: { text: "q" }, answers: [] } },
  pollEmptyQ: {
    poll: { question: { text: "" }, answers: [{ poll_media: { text: "a" } }] },
  },
  pollEmptyA: {
    poll: { question: { text: "q" }, answers: [{ poll_media: { text: "" } }] },
  },
  pollEmojiA: {
    poll: {
      question: { text: "q" },
      answers: [{ poll_media: { emoji: { name: "🔥" } } }],
    },
  },
  pollBadEmoji: {
    poll: {
      question: { text: "q" },
      answers: [{ poll_media: { text: "a", emoji: { name: "nope" } } }],
    },
  },
  poll769: {
    poll: {
      question: { text: "q" },
      answers: [{ poll_media: { text: "a" } }],
      duration: 769,
    },
  },
  poll0: {
    poll: {
      question: { text: "q" },
      answers: [{ poll_media: { text: "a" } }],
      duration: 0,
    },
  },
};
const more: Record<string, [object]> = {
  contentNumber: [{ content: 5 }],
  contentTrue: [{ content: true }],
  contentFloat: [{ content: 1.5 }],
  contentArray: [{ content: ["a"] }],
  titleNumber: [{ embeds: [{ title: 5, fields: [{ name: 1, value: 2 }] }] }],
  colorDigits: [{ embeds: [{ title: "t", color: "255" }] }],
  fieldNull: [
    { embeds: [{ title: "t", fields: [{ name: "n", value: null }] }] },
  ],
  fieldEmptyBack: [
    {
      embeds: [
        {
          title: "t",
          fields: [{ name: "", value: "" }],
          footer: { text: "" },
          author: { name: "" },
        },
      ],
    },
  ],
  footerNoText: [
    {
      embeds: [
        { title: "t", footer: { icon_url: "https://example.com/c.png" } },
      ],
    },
  ],
  authorNoName: [
    {
      embeds: [
        { title: "t", author: { icon_url: "https://example.com/c.png" } },
      ],
    },
  ],
  onlyFooter: [{ embeds: [{ footer: { text: "f" } }] }],
  onlyFooterEmpty: [{ embeds: [{ footer: { text: "" } }] }],
  timestampDate: [{ embeds: [{ title: "t", timestamp: "2026-01-01" }] }],
  timestampSpace: [
    { embeds: [{ title: "t", timestamp: "2026-01-01 10:00:00" }] },
  ],
  content2001: [{ content: long(2001) }],
  embed11: [{ embeds: Array.from({ length: 11 }, () => ({ title: "t" })) }],
  title257: [{ embeds: [{ title: long(257) }] }],
  desc4097: [{ embeds: [{ description: long(4097) }] }],
  footer2049: [{ embeds: [{ title: "t", footer: { text: long(2049) } }] }],
  author257: [{ embeds: [{ title: "t", author: { name: long(257) } }] }],
  fields26: [
    {
      embeds: [
        {
          title: "t",
          fields: Array.from({ length: 26 }, () => ({ name: "n", value: "v" })),
        },
      ],
    },
  ],
  fieldName257: [
    { embeds: [{ title: "t", fields: [{ name: long(257), value: "v" }] }] },
  ],
  fieldValue1025: [
    { embeds: [{ title: "t", fields: [{ name: "n", value: long(1025) }] }] },
  ],
  total6001: [
    { embeds: [{ description: long(3001) }, { description: long(3000) }] },
  ],
  poll11: [
    {
      poll: {
        question: { text: "q" },
        answers: Array.from({ length: 11 }, () => ({
          poll_media: { text: "a" },
        })),
      },
    },
  ],
  pollQ301: [
    {
      poll: {
        question: { text: long(301) },
        answers: [{ poll_media: { text: "a" } }],
      },
    },
  ],
  pollA56: [
    {
      poll: {
        question: { text: "q" },
        answers: [{ poll_media: { text: long(56) } }],
      },
    },
  ],
  pollA301: [
    {
      poll: {
        question: { text: "q" },
        answers: [{ poll_media: { text: long(301) } }],
      },
    },
  ],
  pollNoQ: [{ poll: { answers: [{ poll_media: { text: "a" } }] } }],
  pollNoA: [{ poll: { question: { text: "q" } } }],
  pollOk: [
    {
      poll: {
        question: { text: "q" },
        answers: [{ poll_media: { text: "a", emoji: { name: "🔥" } } }],
      },
    },
  ],
  pollBadEmojiId: [
    {
      poll: {
        question: { text: "q" },
        answers: [
          { poll_media: { text: "a", emoji: { id: "1572343051337342976" } } },
        ],
      },
    },
  ],
  stickers4: [{ sticker_ids: ["1", "2", "3", "4"] }],
  nonce26: [{ content: "x", nonce: long(26) }],
  mentionsBad: [{ content: "x", allowed_mentions: { parse: ["nope"] } }],
  mentionsBoth: [
    { content: "x", allowed_mentions: { parse: ["users"], users: ["1"] } },
  ],
  replyBad: [{ content: "x", message_reference: { message_id: "x" } }],
  labelNumber: [m(row(btn({ label: 5, custom_id: 7 })))],
  optionNumber: [
    m(row({ type: 3, custom_id: "p", options: [{ label: 1, value: 2 }] })),
  ],
  optionNoValue: [
    m(row({ type: 3, custom_id: "p", options: [{ label: "a" }] })),
  ],
  optionNoLabel: [
    m(row({ type: 3, custom_id: "p", options: [{ value: "a" }] })),
  ],
  btnNull: [m(row(btn({ label: null, emoji: null })))],
  btnBoth: [m(row(btn({ emoji: "🔥" })))],
  emojiText: [m(row(btn({ emoji: { name: "" } })))],
  emojiKeycap: [m(row(btn({ emoji: { name: "1️⃣" } })))],
  emojiHeart: [m(row(btn({ emoji: { name: "❤" } })))],
  emojiFlag: [m(row(btn({ emoji: { name: "🇫🇷" } })))],
  emojiArrow: [m(row(btn({ emoji: { name: "➡" } })))],
  emojiInfo: [m(row(btn({ emoji: { name: "ℹ" } })))],
  emojiCopyright: [m(row(btn({ emoji: { name: "✖" } })))],
  emojiX: [m(row(btn({ emoji: { name: "×" } })))],
  emojiTwo: [m(row(btn({ emoji: { name: "🔥🔥" } })))],
  emojiShort: [m(row(btn({ emoji: { name: ":fire:" } })))],
  emojiMention: [m(row(btn({ emoji: { name: "<:a:1572343051337342976>" } })))],
  emojiArrowLeft: [m(row(btn({ emoji: { name: "◀" } })))],
  emojiTriangle: [m(row(btn({ emoji: { name: "▲" } })))],
  emojiCheck: [m(row(btn({ emoji: { name: "✓" } })))],
  emojiSkin: [m(row(btn({ emoji: { name: "👍🏽" } })))],
  userDefaults: [
    m(
      row({
        type: 5,
        custom_id: "u",
        default_values: [
          { id: "1572343051337342976", type: "user" },
          { id: "1572343051337342977", type: "user" },
        ],
      }),
    ),
  ],
  mentionableDefaults: [
    m(
      row({
        type: 7,
        custom_id: "u",
        default_values: [{ id: "1", type: "channel" }],
      }),
    ),
  ],
  channelDefaults: [
    m(
      row({
        type: 8,
        custom_id: "u",
        default_values: [{ id: "1", type: "user" }],
      }),
    ),
  ],
  roleDefaults: [
    m(
      row({
        type: 6,
        custom_id: "u",
        default_values: [{ id: "1", type: "user" }],
      }),
    ),
  ],
  sel4Rows: [
    m(...[1, 2, 3, 4, 5].map((i) => row({ type: 5, custom_id: `u${i}` }))),
  ],
  v2Over40: [
    {
      flags: 32768,
      components: Array.from({ length: 41 }, () => ({
        type: 10,
        content: "a",
      })),
    },
  ],
  v2Nested41: [
    {
      flags: 32768,
      components: [
        {
          type: 17,
          components: Array.from({ length: 40 }, () => ({
            type: 10,
            content: "a",
          })),
        },
      ],
    },
  ],
  v2Id: [{ flags: 32768, components: [{ type: 10, content: "a", id: -1 }] }],
  v2TextNoContent: [{ flags: 32768, components: [{ type: 10 }] }],
  v2TextBlank: [{ flags: 32768, components: [{ type: 10, content: "   " }] }],
  v2GalleryNoMedia: [{ flags: 32768, components: [{ type: 12, items: [{}] }] }],
  v2MediaDesc: [
    {
      flags: 32768,
      components: [
        {
          type: 12,
          items: [
            {
              media: { url: "https://example.com/a.png" },
              description: long(1025),
            },
          ],
        },
      ],
    },
  ],
  v2MediaDescEmpty: [
    {
      flags: 32768,
      components: [
        {
          type: 12,
          items: [
            { media: { url: "https://example.com/a.png" }, description: "" },
          ],
        },
      ],
    },
  ],
  v2AccentNeg: [
    {
      flags: 32768,
      components: [
        {
          type: 17,
          accent_color: -1,
          components: [{ type: 10, content: "a" }],
        },
      ],
    },
  ],
  v2Both: [{ flags: 32768, content: "x", components: [{ type: 10 }] }],
  idsAndLabel: [m(row(btn({ label: long(81) }), btn()))],
  webhookBareType: [{ content: "x", components: [{}] }],
  rowNoChildren: [{ content: "x", components: [{ type: 1 }] }],
  childNoType: [m(row({ custom_id: "a" }))],
};
const commands: Record<string, object[]> = {
  intFromText: choice(4, "7"),
  intFloat: choice(4, 1.5),
  numberText: choice(10, "x"),
  numberFromText: choice(10, "7"),
  value101: choice(3, long(101)),
  valueEmpty: choice(3, ""),
  valueTrue: choice(3, true),
  choiceName101: choice(3, "a", { name: long(101) }),
  choiceLocBad: choice(3, "a", { name_localizations: { xx: "a" } }),
  optLocUpper: [c({ options: [o({ name_localizations: { fr: "Abc" } })] })],
  subInSub: [
    c({
      options: [
        o({ type: 1, options: [{ type: 1, name: "t", description: "d" }] }),
      ],
    }),
  ],
  optDesc101: [c({ options: [o({ description: long(101) })] })],
  optNoDesc: [c({ options: [{ type: 3, name: "o" }] })],
  optNoName: [c({ options: [{ type: 3, description: "d" }] })],
  optSpaces: [c({ options: [o({ name: "a b" })] })],
  locSpaces: [c({ name_localizations: { fr: "a b" } })],
  locEmpty: [c({ name_localizations: { fr: "" } })],
  upperAndOption: [c({ name: "Dtk", options: [o(), o()] })],
  messages16: Array.from({ length: 16 }, (_, i) => ({
    name: `m${i}`,
    type: 3,
  })),
  optLocSpaces: [c({ options: [o({ name_localizations: { fr: "a b" } })] })],
  optDescLoc101: [
    c({ options: [o({ description_localizations: { fr: long(101) } })] }),
  ],
  choiceLocEmpty: choice(3, "a", { name_localizations: { fr: "" } }),
  choiceLoc101: choice(3, "a", { name_localizations: { fr: long(101) } }),
  locNull: [c({ name_localizations: { fr: null } })],
  locBadAndUpper: [c({ name_localizations: { fr: "Abc", de: "a b" } })],
  menuLocSpaces: [{ name: "x", type: 2, name_localizations: { fr: "A b" } }],
  type4: [{ name: "x", type: 4, description: "d", handler: 2 }],
  fireDescription: [c({ description: fire(60) })],
  fireDescription101: [c({ description: fire(101) })],
  fireChoice: choice(3, fire(60), { name: fire(60) }),
  type9: [{ name: "x", type: 9 }],
  menuEmptyDesc: [{ name: "x", type: 2, description: "" }],
  menuOptions: [{ name: "x", type: 2, options: [o()] }],
  upper: [c({ name: "Dtk" })],
  spaces: [c({ name: "d t" })],
  name33: [c({ name: long(33) })],
  nameEmpty: [c({ name: "" })],
  descEmpty: [c({ description: "" })],
  descMissing: [{ name: "dtk" }],
  desc101: [c({ description: long(101) })],
  dupNames: [c(), c()],
  sameNameOtherType: [c(), { name: "dtk", type: 2 }],
  menuDesc: [{ name: "Do It", type: 2, description: "x" }],
  menuUpper: [{ name: "Do It", type: 2 }],
  requiredAfter: [c({ options: [o(), o({ name: "p", required: true })] })],
  dupOptions: [c({ options: [o(), o()] })],
  optUpper: [c({ options: [o({ name: "Opt" })] })],
  optDescEmpty: [c({ options: [o({ description: "" })] })],
  opts26: [
    c({ options: Array.from({ length: 26 }, (_, i) => o({ name: `o${i}` })) }),
  ],
  mixSub: [c({ options: [{ type: 1, name: "s", description: "d" }, o()] })],
  subNested: [
    c({
      options: [
        {
          type: 2,
          name: "g",
          description: "d",
          options: [
            {
              type: 2,
              name: "h",
              description: "d",
              options: [{ type: 1, name: "s", description: "d" }],
            },
          ],
        },
      ],
    }),
  ],
  groupEmpty: [
    c({ options: [{ type: 2, name: "g", description: "d", options: [] }] }),
  ],
  groupHoldsString: [
    c({ options: [{ type: 2, name: "g", description: "d", options: [o()] }] }),
  ],
  subDup: [
    c({
      options: [
        { type: 1, name: "s", description: "d" },
        { type: 1, name: "s", description: "d" },
      ],
    }),
  ],
  choices26: [
    c({
      options: [
        o({
          choices: Array.from({ length: 26 }, (_, i) => ({
            name: `c${i}`,
            value: `c${i}`,
          })),
        }),
      ],
    }),
  ],
  choiceDup: [
    c({
      options: [
        o({
          choices: [
            { name: "a", value: "a" },
            { name: "a", value: "b" },
          ],
        }),
      ],
    }),
  ],
  choiceDupValue: [
    c({
      options: [
        o({
          choices: [
            { name: "a", value: "a" },
            { name: "b", value: "a" },
          ],
        }),
      ],
    }),
  ],
  choiceEmpty: [c({ options: [o({ choices: [{ name: "", value: "a" }] })] })],
  choiceNumberForString: [
    c({ options: [o({ choices: [{ name: "a", value: 5 }] })] }),
  ],
  choiceStringForInt: [
    c({ options: [o({ type: 4, choices: [{ name: "a", value: "x" }] })] }),
  ],
  choicesAndAuto: [
    c({
      options: [
        o({ autocomplete: true, choices: [{ name: "a", value: "a" }] }),
      ],
    }),
  ],
  autoOnUser: [c({ options: [o({ type: 6, autocomplete: true })] })],
  choicesOnUser: [
    c({ options: [o({ type: 6, choices: [{ name: "a", value: "a" }] })] }),
  ],
  minOverMax: [c({ options: [o({ type: 4, min_value: 5, max_value: 1 })] })],
  minLenOverMax: [c({ options: [o({ min_length: 5, max_length: 1 })] })],
  maxLen7000: [c({ options: [o({ max_length: 7000 })] })],
  minOnString: [c({ options: [o({ min_value: 1 })] })],
  maxLenOnInt: [c({ options: [o({ type: 4, max_length: 3 })] })],
  permsNumber: [c({ default_member_permissions: 8 })],
  permsBad: [c({ default_member_permissions: "nope" })],
  contextsBad: [c({ contexts: [9] })],
  optType99: [c({ options: [o({ type: 99 })] })],
  total8001: [
    c({
      options: Array.from({ length: 25 }, (_, i) =>
        o({
          name: `o${i}`,
          choices: [0, 1, 2, 3, 4].map((j) => ({
            name: `${j}${long(90)}`,
            value: `${j}`,
          })),
        }),
      ),
    }),
  ],
  locBad: [c({ name_localizations: { xx: "a" } })],
  locUpper: [c({ name_localizations: { fr: "Abc" } })],
  emojiName: [c({ name: "🔥" })],
  dashName: [c({ name: "a-b_c" })],
  accentName: [c({ name: "été" })],
  symbolName: [c({ name: "a.b" })],
};

let mock: DiscordMock;
let client: Client;
let channelId: string;
let guildId: string;

beforeAll(async () => {
  mock = await createDiscordMock();
  const guild = mock.createGuild("g");
  guildId = guild.id;
  channelId = mock.createTextChannel(guild, "general").id;
  mock.grantBot(
    Permission.SendMessages |
      Permission.EmbedLinks |
      Permission.SendPolls |
      Permission.ReadMessageHistory,
  );
  client = new Client({ intents: [], ...mock.clientOptions });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
});

afterAll(async () => {
  await client.destroy();
  await mock.close();
});

/** Every problem in Discord's nested `errors`, one line each. */
function linesOf(errors: object, path: string[] = []): string[] {
  return Object.entries(errors).flatMap(([key, value]) =>
    key === "_errors"
      ? (value as { code: string; message: string }[]).map(
          ({ code, message }) => `${path.join(".")} ${code}: ${message}`.trim(),
        )
      : linesOf(value as object, [...path, key]),
  );
}

async function problemsOf(request: Promise<unknown>): Promise<string[]> {
  try {
    await request;
    return [];
  } catch (error) {
    if (!(error instanceof DiscordAPIError)) throw error;
    const { errors, message } = error.rawError as {
      errors?: object;
      message: string;
    };
    return errors ? linesOf(errors).toSorted() : [message];
  }
}

const known: Record<string, string[]> = answers;
/** Emojis and a SKU the World can't tell from ones the test left out. */
const ACCEPTED = ["btnEmojiUnknownId", "pollBadEmojiId", "btnPremium"];

it.each(
  Object.entries({
    ...messages,
    ...Object.fromEntries(
      Object.entries(more).map(([name, [body]]) => [name, body]),
    ),
  }).filter(([name]) => !ACCEPTED.includes(name)),
)("answers the message %s as Discord does", async (name, body) => {
  expect(
    await problemsOf(
      client.rest.post(Routes.channelMessages(channelId), { body }),
    ),
  ).toEqual(known[`msg.${name}`]);
});

it.each(Object.entries(commands))(
  "answers the commands %s as Discord does",
  async (name, body) => {
    const route = Routes.applicationGuildCommands(
      client.application!.id,
      guildId,
    );
    expect(await problemsOf(client.rest.put(route, { body }))).toEqual(
      known[`cmd.${name}`],
    );
  },
);

it.each([
  ["http://localhost:3000/x", true],
  ["http://127.0.0.1/x", true],
  ["https://example.com:3000/x", true],
  ["https://[::1]/x", true],
  ["https://a.co", true],
  ["https://exämple.com", true],
  ["https://example.com.", true],
  ["HTTPS://EXAMPLE.COM", true],
  [" https://example.com", true],
  ["https://example.local/x", true],
  ["https://example.com/<id>", true],
  ["https://example", false],
  ["https://a.b", false],
  ["https://example.c0m", false],
  ["https://example.com/a b", false],
  ["https://under_score.com", false],
  ["https://-a.com", false],
  ["https://<id>.com", false],
  ["https:/example.com", false],
  ["https://", false],
  ["example.com/x.png", false],
  ["undefined", false],
  ["data:image/png;base64,AAAA", false],
])("answers a link to %j as the test guild did", async (url, taken) => {
  const bodies = [
    e({ title: "t", url }),
    e({ title: "t", image: { url } }),
    m(row({ type: 2, style: 5, label: "Go", url })),
  ];

  const sent = await Promise.allSettled(
    bodies.map((body) =>
      client.rest.post(Routes.channelMessages(channelId), { body }),
    ),
  );

  expect(sent.map(({ status }) => status === "fulfilled")).toEqual([
    taken,
    taken,
    taken,
  ]);
});

it("keeps a component's text without the spaces around it, but not a custom id's", async () => {
  const body = m(
    row(btn({ label: "  Go  ", custom_id: " go " })),
    row(
      sel({
        placeholder: " Pick ",
        options: [{ label: 5, value: " b ", description: " c " }],
      }),
    ),
  );

  const sent = await client.rest.post(Routes.channelMessages(channelId), {
    body,
  });

  expect(sent).toMatchObject({
    components: [
      { components: [{ label: "Go", custom_id: " go " }] },
      {
        components: [
          {
            placeholder: "Pick",
            options: [{ label: "5", value: "b", description: "c" }],
          },
        ],
      },
    ],
  });
});
