import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Schema from "effect/Schema";
import { parseLogicLessTemplate } from "../../modules/messages/index.ts";

const GUILD_ROOT = path.resolve(import.meta.dirname, "../..");
const SEAT_ENTRY = fileURLToPath(import.meta.url);
export const GUILD_SEAT_SKILL: string = path.join(GUILD_ROOT, ".claude/skills/guild-seat/SKILL.md");

const NE = Schema.NonEmptyString;

export interface SeatKit {
  readonly format: "guild.seat/1";
  readonly telar: string;
  readonly trail: string;
  readonly seat: string;
  readonly plugin: readonly string[];
}
const SeatKitSchema: Schema.Decoder<SeatKit> = Schema.Struct({
  format: Schema.Literal("guild.seat/1"),
  telar: NE,
  trail: NE,
  seat: NE,
  plugin: Schema.Array(NE),
});

export interface SeatBrief {
  readonly skill: string;
  readonly seat: string;
  readonly role: string;
  readonly case: string;
  readonly title: string;
  readonly doneWhen: string;
  readonly subtraction: string;
  readonly repo: string;
  readonly environment: string;
  readonly head: string;
  readonly command: string;
  readonly chiefOfStaff: string;
}
const SeatBriefSchema: Schema.Decoder<SeatBrief> = Schema.Struct({
  skill: NE,
  seat: NE,
  role: NE,
  case: NE,
  title: NE,
  doneWhen: NE,
  subtraction: NE,
  repo: NE,
  environment: NE,
  head: NE,
  command: NE,
  chiefOfStaff: NE,
});

const SEAT_BRIEF_TEMPLATE = parseLogicLessTemplate(
  `Load the guild seat skill at {{skill}} and follow it.

You are seat {{seat}}, the {{role}}, on case {{case}}.

- Case: {{title}}
- Done when: {{doneWhen}}
- Prunes: {{subtraction}}
- Repo: {{repo}}
- Environment: {{environment}}
- Work from: {{head}}
- Your command: {{command}}
- Chief of staff thread: {{chiefOfStaff}}

Run \`{{command}} show\` now and after every nudge.
`,
  SeatBriefSchema,
);

export function renderSeatBrief(brief: SeatBrief): string {
  const decoded = Schema.decodeUnknownSync(SeatBriefSchema)(brief);
  let out = SEAT_BRIEF_TEMPLATE.raw;
  for (const key of SEAT_BRIEF_TEMPLATE.placeholders) {
    out = out.replaceAll(`{{${key}}}`, decoded[key]);
  }
  return out;
}

export interface SeatKitInput {
  readonly telar: string;
  readonly trail: string;
  readonly seat: string;
  readonly config: string;
}

export function seatKit(input: SeatKitInput): SeatKit {
  return {
    format: "guild.seat/1",
    telar: path.resolve(input.telar),
    trail: path.resolve(input.trail),
    seat: input.seat,
    plugin: [
      "--plugin",
      "guild",
      "--exec",
      process.execPath,
      "--arg",
      path.join(GUILD_ROOT, "scripts/guild-config-plugin.ts"),
      "--arg",
      "--config",
      "--arg",
      path.resolve(input.config),
    ],
  };
}

const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

export function writeSeatKit(
  dir: string,
  kit: SeatKit,
  brief: Omit<SeatBrief, "command" | "skill" | "seat">,
): { readonly command: string; readonly brief: string } {
  mkdirSync(dir, { recursive: true });
  const kitPath = path.join(dir, "seat.json");
  const command = path.join(dir, "seat");
  writeFileSync(kitPath, `${JSON.stringify(kit, null, 2)}\n`);
  writeFileSync(
    command,
    `#!/bin/sh\nexec ${[process.execPath, SEAT_ENTRY, kitPath].map(shellQuote).join(" ")} "$@"\n`,
  );
  chmodSync(command, 0o755);
  const briefPath = path.join(dir, "brief.md");
  writeFileSync(
    briefPath,
    renderSeatBrief({ ...brief, skill: GUILD_SEAT_SKILL, seat: kit.seat, command }),
  );
  return { command, brief: briefPath };
}

const SEAT_USAGE = `usage: seat show
       seat draft --case <case> [--message <message>] [--variant <variant>] --out <file>
       seat check <file>
       seat answer <file>
       seat read --message <message>`;

const DraftSeatSchema = Schema.Struct({ debt: Schema.Struct({ seat: NE }) });

function draftSeat(file: string): string {
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  return Schema.decodeUnknownSync(DraftSeatSchema)(raw).debt.seat;
}

export function seatTelarArgs(kit: SeatKit, argv: readonly string[]): readonly string[] | string {
  const [verb, ...rest] = argv;
  const own = ["--trail", kit.trail, "--seat", kit.seat];
  switch (verb) {
    case "show":
      return rest.length === 0 ? ["show", ...own, "--json"] : SEAT_USAGE;
    case "draft":
      return rest.includes("--seat") || rest.includes("--trail")
        ? SEAT_USAGE
        : ["draft", ...own, ...rest, ...kit.plugin];
    case "read":
      return rest.length === 2 && rest[0] === "--message" ? ["read", ...own, ...rest] : SEAT_USAGE;
    case "check":
    case "answer": {
      const [file] = rest;
      if (file === undefined || rest.length !== 1) return SEAT_USAGE;
      const named = draftSeat(file);
      if (named !== kit.seat)
        return `refused: ${file} is a draft for seat ${named}, not ${kit.seat}`;
      return [verb, "--trail", kit.trail, ...kit.plugin, "--", file];
    }
    default:
      return SEAT_USAGE;
  }
}

function runSeat(argv: readonly string[]): number {
  const [kitPath, ...rest] = argv;
  if (kitPath === undefined) return 2;
  const kit = Schema.decodeUnknownSync(SeatKitSchema)(JSON.parse(readFileSync(kitPath, "utf8")));
  const args = seatTelarArgs(kit, rest);
  if (typeof args === "string") {
    process.stderr.write(`${args}\n`);
    return 2;
  }
  const run = spawnSync(kit.telar, [...args], { stdio: "inherit" });
  return run.status ?? 1;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === SEAT_ENTRY) {
  process.exitCode = runSeat(process.argv.slice(2));
}
