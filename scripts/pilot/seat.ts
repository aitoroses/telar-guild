import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { parseLogicLessTemplate } from "../../modules/messages/index.ts";

const GUILD_ROOT = path.resolve(import.meta.dirname, "../..");
const SEAT_ENTRY = fileURLToPath(import.meta.url);
export const GUILD_SKILL: string = path.join(GUILD_ROOT, "skills/guild/SKILL.md");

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
  readonly digest: string;
}
const briefFields = {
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
  digest: NE,
};
const SeatBriefSchema: Schema.Decoder<SeatBrief> = Schema.Struct(briefFields);

const BRIEF_HEAD = `Load the guild skill at {{skill}} and follow it.

You are seat {{seat}}, the {{role}}, on case {{case}}.

- Case: {{title}}
- Done when: {{doneWhen}}
- Prunes: {{subtraction}}
- Repo: {{repo}}
- Environment: {{environment}}
- Work from: {{head}}
- Your command: {{command}}
- Chief of staff thread: {{chiefOfStaff}}
`;
const SEAT_BRIEF_TEMPLATE = parseLogicLessTemplate(
  `${BRIEF_HEAD}
Run \`{{command}} show\` now and after every nudge.

guild {{digest}}
`,
  SeatBriefSchema,
);

export interface SeatDebt {
  readonly shape: string;
  readonly draft: string;
}
const OneShotBriefSchema: Schema.Decoder<SeatBrief & SeatDebt> = Schema.Struct({
  ...briefFields,
  shape: NE,
  draft: NE,
});
const ONE_SHOT_BRIEF_TEMPLATE = parseLogicLessTemplate(
  `${BRIEF_HEAD}
You owe one answer, \`{{shape}}\`, on case {{case}}. Its draft below lists every field with its limits. Do the work, fill the answer, and pay it with \`{{command}} answer --case {{case}} --json '<payload>'\`.

\`\`\`json
{{draft}}
\`\`\`

guild {{digest}}
`,
  OneShotBriefSchema,
);

function render<P extends object>(
  template: { readonly raw: string; readonly placeholders: readonly (keyof P & string)[] },
  values: P,
): string {
  let out = template.raw;
  for (const key of template.placeholders) out = out.replaceAll(`{{${key}}}`, String(values[key]));
  return out;
}

const renderSeatBrief = (brief: SeatBrief, debt?: SeatDebt): string =>
  debt === undefined
    ? render(SEAT_BRIEF_TEMPLATE, Schema.decodeUnknownSync(SeatBriefSchema)(brief))
    : render(
        ONE_SHOT_BRIEF_TEMPLATE,
        Schema.decodeUnknownSync(OneShotBriefSchema)({ ...brief, ...debt }),
      );

export interface SeatKitInput {
  readonly telar: string;
  readonly trail: string;
  readonly seat: string;
  readonly config: string;
}

export const guildPluginArgs = (config: string): readonly string[] => [
  "--plugin",
  "guild",
  "--exec",
  process.execPath,
  "--arg",
  path.join(GUILD_ROOT, "scripts/guild-config-plugin.ts"),
  "--arg",
  "--config",
  "--arg",
  path.resolve(config),
];

export function seatKit(input: SeatKitInput): SeatKit {
  return {
    format: "guild.seat/1",
    telar: path.resolve(input.telar),
    trail: path.resolve(input.trail),
    seat: input.seat,
    plugin: guildPluginArgs(input.config),
  };
}

const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

export function writeSeatKit(
  dir: string,
  kit: SeatKit,
  brief: Omit<SeatBrief, "command" | "skill" | "seat">,
  debt?: SeatDebt,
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
    renderSeatBrief({ ...brief, skill: GUILD_SKILL, seat: kit.seat, command }, debt),
  );
  return { command, brief: briefPath };
}

const SEAT_USAGE = `usage: seat show
       seat answer --case <case> [--message <message>] [--json <payload>]
       seat draft --case <case> [--message <message>] [--variant <variant>] --out <file>
       seat check <file>`;

const DraftSeatSchema = Schema.Struct({ debt: Schema.Struct({ seat: NE }) });
const ShownMessagesSchema = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({ message: NE, delivery: Schema.String, read: Schema.Boolean }),
  ),
});

class SeatRefusal extends Error {}

function writeStdout(text: string): boolean {
  const bytes = Buffer.from(text, "utf8");
  try {
    for (let at = 0; at < bytes.length;) at += writeSync(1, bytes, at);
    return true;
  } catch (err) {
    process.stderr.write(`seat: could not write output: ${String(err)}\n`);
    return false;
  }
}

function parseFlags(
  argv: readonly string[],
  allowed: readonly string[],
): Readonly<Record<string, string>> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === undefined || !allowed.includes(flag) || value === undefined || flag in flags) {
      throw new SeatRefusal(SEAT_USAGE);
    }
    flags[flag] = value;
  }
  return flags;
}

function parseJsonObject(text: string): Readonly<Record<string, unknown>> {
  const value: unknown = JSON.parse(text);
  if (!Predicate.isObject(value) || Array.isArray(value)) {
    throw new SeatRefusal("refused: the answer payload must be a JSON object");
  }
  return value;
}

class Seat {
  readonly #kit: SeatKit;
  readonly #drafts: string;
  constructor(kit: SeatKit, drafts: string) {
    this.#kit = kit;
    this.#drafts = drafts;
  }

  #own(): readonly string[] {
    return ["--trail", this.#kit.trail, "--seat", this.#kit.seat];
  }

  #telar(args: readonly string[], capture = false): { status: number; stdout: string } {
    const [verb = "", ...rest] = args;
    const run = spawnSync(this.#kit.telar, [verb, ...this.#kit.plugin, ...rest], {
      encoding: "utf8",
      stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit",
    });
    return { status: run.status ?? 1, stdout: run.stdout ?? "" };
  }

  #submit(verb: "check" | "answer", file: string, capture = false) {
    return this.#telar([verb, "--trail", this.#kit.trail, "--", file], capture);
  }

  check(file: string): number {
    const draft = parseJsonObject(readFileSync(file, "utf8"));
    const named = Schema.decodeUnknownSync(DraftSeatSchema)(draft).debt.seat;
    if (named !== this.#kit.seat) {
      throw new SeatRefusal(`refused: ${file} is a draft for seat ${named}, not ${this.#kit.seat}`);
    }
    return this.#submit("check", file).status;
  }

  show(): number {
    const shown = this.#telar(["show", ...this.#own(), "--json"], true);
    if (!writeStdout(shown.stdout)) return 1;
    if (shown.status !== 0) return shown.status;
    const { messages } = Schema.decodeUnknownSync(Schema.fromJsonString(ShownMessagesSchema))(
      shown.stdout,
    );
    for (const m of messages.filter((x) => x.delivery === "delivered" && !x.read)) {
      const read = this.#telar(["read", ...this.#own(), "--message", m.message], true);
      if (read.status !== 0) return read.status;
    }
    return 0;
  }

  draft(rest: readonly string[]): number {
    parseFlags(rest, ["--case", "--message", "--variant", "--out"]);
    return this.#telar(["draft", ...this.#own(), ...rest]).status;
  }

  answerNow(rest: readonly string[]): number {
    const flags = parseFlags(rest, ["--case", "--message", "--json"]);
    const caseId = flags["--case"];
    if (caseId === undefined) throw new SeatRefusal(SEAT_USAGE);
    const payload = parseJsonObject(flags["--json"] ?? readFileSync(0, "utf8"));
    mkdirSync(this.#drafts, { recursive: true });
    const file = path.join(this.#drafts, `${Date.now()}-${process.pid}.draft.json`);
    const drafted = this.#telar(
      [
        "draft",
        ...this.#own(),
        "--case",
        caseId,
        ...(flags["--message"] !== undefined ? ["--message", flags["--message"]] : []),
        "--out",
        file,
      ],
      true,
    );
    if (drafted.status !== 0) return drafted.status;
    const draft = parseJsonObject(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...draft, answer: payload }, null, 2));
    const checked = this.#submit("check", file, true);
    if (checked.status !== 0) {
      writeStdout(checked.stdout);
      return checked.status;
    }
    return this.#submit("answer", file).status;
  }

  run(argv: readonly string[]): number {
    const [verb, ...rest] = argv;
    if (verb === "show" && rest.length === 0) return this.show();
    if (verb === "draft") return this.draft(rest);
    if (verb === "answer" && rest[0] === "--case") return this.answerNow(rest);
    const [file] = rest;
    if (verb === "check" && file !== undefined && rest.length === 1) return this.check(file);
    throw new SeatRefusal(SEAT_USAGE);
  }
}

function runSeat(argv: readonly string[]): number {
  const [kitPath, ...rest] = argv;
  if (kitPath === undefined) return 2;
  const kit = Schema.decodeUnknownSync(SeatKitSchema)(JSON.parse(readFileSync(kitPath, "utf8")));
  try {
    return new Seat(kit, path.join(path.dirname(kitPath), "drafts")).run(rest);
  } catch (err) {
    if (!(err instanceof SeatRefusal)) throw err;
    process.stderr.write(`${err.message}\n`);
    return 2;
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === SEAT_ENTRY) {
  process.exitCode = runSeat(process.argv.slice(2));
}
