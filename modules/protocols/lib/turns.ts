import type { AnyProtocol, AnyStep, Need } from "telar/spec";
import type { GuildRole } from "../../primitives/index.ts";

/**
 * Who moves a protocol state: the roles whose answers it waits on, or "system" when no role's answer
 * is owed there, because the host moves it on an observation, a child's end or a guard, or because
 * it is standing.
 */
export type Turn = readonly GuildRole[] | "system";

/** Declared turns, by protocol name and then state. Every open state of a checked protocol has one. */
export type DeclaredTurns = Readonly<Record<string, Readonly<Record<string, Turn>>>>;

const answerRoles = (needs: readonly Need[]): readonly string[] =>
  needs.flatMap((need) =>
    need.kind === "answer-need"
      ? need.roles.map((role) => role.name)
      : need.kind === "any-need"
        ? answerRoles(need.of)
        : [],
  );

const describe = (roles: readonly string[]) => roles.join("|");

/**
 * Every open state declares its turn (ADR 0103), never inferred from the steps it checks, so a step
 * that loses its optional flag cannot appoint its own role. A required answer step, one telar opens
 * a debt for, comes only from the turn holder: a "system" state allows none, and a role list needs
 * each step's roles to include one of them. Any other answer from that state must be optional.
 * Returns one line per violation, empty when every state keeps its turn.
 */
export function checkTurns(
  protocols: readonly AnyProtocol[],
  declared: DeclaredTurns,
): readonly string[] {
  return protocols.flatMap((proto) => {
    const final = new Set<string>(proto.final);
    const turns = declared[proto.name] ?? {};
    return proto.states
      .filter((state) => !final.has(state))
      .flatMap((state) => {
        const at = `${proto.name}.${state}`;
        const turn = turns[state];
        if (turn === undefined) return [`${at}: no declared turn`];
        const holders: readonly string[] = turn === "system" ? [] : turn;
        return proto.steps
          .filter((s: AnyStep) => s.from === state && s.optional !== true)
          .map((s) => ({ name: s.name, roles: [...new Set(answerRoles(s.needs))] }))
          .filter((s) => s.roles.length > 0 && !s.roles.some((role) => holders.includes(role)))
          .map((s) =>
            turn === "system"
              ? `${at} ${s.name}: roles ${describe(s.roles)} answer a state no role owes`
              : `${at} ${s.name}: roles ${describe(s.roles)} are not its turn ${describe(turn)}`,
          );
      });
  });
}
