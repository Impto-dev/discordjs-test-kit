import type { APIRole } from "discord-api-types/v10";
import {
  brief,
  requester,
  ROLE_NAMES,
  value,
  type Observation,
} from "./scenarios.js";
import type { Target } from "./targets.js";

/**
 * The order of roles: where new ones land, what a move does to the others, and which are announced.
 * Runs after `runScenarios`, which renumbers the roles: a position left by an earlier run would
 * decide which of them a move announces.
 *
 * The two servers have different roles, so a role is a digit here: 1 to 3 for the new ones in the
 * order they're made, 9 for the bot's highest. The others are left out.
 */
export async function runRoleScenarios(
  target: Target,
): Promise<Record<string, Observation>> {
  const call = requester(target);
  const out: Record<string, Observation> = {};
  const path = `/guilds/${target.guildId}/roles`;
  const digits = new Map<string, string>();
  const asNumber = (roles: APIRole[]) =>
    value(Number(roles.map(({ id }) => digits.get(id) ?? "").join("")));
  /** From the lowest up; on a shared position, the older role is higher. */
  const ranked = async () =>
    ((await call("GET", path)).body as APIRole[]).toSorted(
      (a, b) =>
        a.position - b.position || (BigInt(a.id) > BigInt(b.id) ? -1 : 1),
    );
  /** The roles announced as updated while `step` runs, in order. */
  const announced = async (step: () => Promise<unknown>) => {
    const since = target.dispatches.length;
    await step();
    await new Promise((r) => setTimeout(r, 1_000));
    return asNumber(
      target.dispatches
        .slice(since)
        .filter(({ t }) => t === "GUILD_ROLE_UPDATE")
        .map(({ d }) => (d as { role: APIRole }).role),
    );
  };

  const { roles: held } = (
    await call("GET", `/guilds/${target.guildId}/members/${target.botId}`)
  ).body as { roles: string[] };
  const own = (await ranked()).findLast(({ id }) => held.includes(id))!;
  digits.set(own.id, "9");
  const made: string[] = [];
  try {
    out.newRolesAnnounceOthers = await announced(async () => {
      for (const digit of ["1", "2", "3"]) {
        const role = await call("POST", path, { name: ROLE_NAMES[0] });
        const { id } = role.body as APIRole;
        made.push(id);
        digits.set(id, digit);
      }
    });
    const before = await ranked();
    out.newRolesOrder = asNumber(before);

    // discord.js's Role#setPosition(2) sends the whole list renumbered, the bot's own role included.
    const [everyone, lowest, next, ...others] = before;
    const asked = [everyone!, next!, lowest!, ...others];
    out.moveRoleAnnounces = await announced(async () => {
      out.moveRole = brief(
        await call(
          "PATCH",
          path,
          asked.map(({ id }, position) => ({ id, position })),
        ),
      );
    });
    const after = await ranked();
    out.moveRoleOrder = asNumber(after);

    const top = after.find(({ id }) => id === own.id)!.position;
    out.moveRoleAboveBot = await call("PATCH", path, [
      { id: lowest!.id, position: top + 1 },
    ]);
    out.moveBotRoleAnnounces = await announced(async () => {
      out.moveBotRole = brief(
        await call("PATCH", path, [{ id: own.id, position: top + 1 }]),
      );
    });

    // Either way of naming a color sets both.
    const setsBoth = async (wanted: number, body: object) => {
      const { color, colors } = (
        await call("PATCH", `${path}/${lowest!.id}`, body)
      ).body as APIRole;
      return value(color === wanted && colors.primary_color === wanted);
    };
    out.roleColors = await setsBoth(255, { colors: { primary_color: 255 } });
    out.roleColor = await setsBoth(65280, { color: 65280 });
  } finally {
    for (const id of made) await call("DELETE", `${path}/${id}`);
  }
  return out;
}
