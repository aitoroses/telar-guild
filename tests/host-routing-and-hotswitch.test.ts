import { writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, inject, it } from "vitest";
import { call, guild } from "../installation/installation.mjs";
import {
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-routing-and-hotswitch-");

describe("guild host: routing adoption", () => {
  const liveRouting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "host-d2-routing-replay", [], inject("checkedRoot"));
    const seating = {
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    };
    const baseProjects = [
      {
        id: "storefront",
        area: "web",
        kinds: ["service"],
        repos: [
          {
            id: "storefront",
            remote: "https://github.com/acme/storefront.git",
            defaultBranch: "main",
            idealPath: "docs/ideal.md",
          },
        ],
        doneWhen: "Checkout tests pass",
        productionReady: false,
      },
    ];

    // 1. Verify guild.config + install:admit (in-memory and across JSON round-trip) and telar check
    // refuse non-enumerable and enumerable forbidden own keys in providerOptions and allowedAreas violations.
    for (const badKey of ["__proto__", "constructor"] as const) {
      const hiddenOpts: Record<string, string> = {};
      Object.defineProperty(hiddenOpts, badKey, { value: "x" });
      const badHostCfg = guild.config({
        name: "acme",
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            cap: 0.8,
            providerOptions: hiddenOpts,
          },
        ],
      });
      expect(
        badHostCfg.spec,
        `guild.config must omit spec for non-enumerable ${badKey}`,
      ).toBeUndefined();
      const roundTripped: unknown = JSON.parse(JSON.stringify(badHostCfg));
      const wireVariants: readonly (readonly [string, unknown])[] = [
        ["in-memory", badHostCfg],
        ["json-roundtrip", roundTripped],
      ];
      for (const [mode, wireCfg] of wireVariants) {
        const admitReply = call({
          type: "call",
          id: `hidden-${badKey}-${mode}`,
          point: "install:admit",
          args: { config: wireCfg },
        });
        expect(admitReply, `${badKey} (${mode})`).toMatchObject({
          type: "answer",
          value: [
            expect.objectContaining({
              path: "accounts[0].providerOptions",
              message: `providerOptions key "${badKey}" is forbidden`,
            }),
          ],
        });
      }
    }

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";
const hiddenProto: Record<string, string> = {};
Object.defineProperty(hiddenProto, "__proto__", { value: "x" });
export default guild.config({
  name: "acme",
  areas: [{ id: "web" }, { id: "infra" }],
  accounts: [
    {
      id: "infra-only",
      provider: "acp-claude-a",
      cap: 0.8,
      allowedAreas: ["infra"],
      providerOptions: hiddenProto,
    },
  ],
  projects: ${JSON.stringify(baseProjects)},
  routing: [
    { match: { project: "storefront" }, prefer: { account: "infra-only" } },
  ],
  seating: ${JSON.stringify(seating)},
});
`,
    );
    const badProtoCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badProtoCheck.status).not.toBe(0);
    expect(badProtoCheck.stdout).toContain("accounts[0].providerOptions");

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "infra-only",
            provider: "acp-claude-a",
            cap: 0.8,
            allowedAreas: ["infra"],
          },
        ],
        projects: baseProjects,
        routing: [{ match: { project: "storefront" }, prefer: { account: "infra-only" } }],
        seating,
      }),
    );
    const badAreaCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badAreaCheck.status).not.toBe(0);
    expect(badAreaCheck.stdout).toContain("routing[0].prefer.account");

    // 2. Write valid initial config with accounts[] (including providerOptions) and routing[].
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: true,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "medium",
            cap: 0.6,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "primary" },
            fallback: [{ account: "backup" }],
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "primary", model: "claude-opus-4-6", effort: "xhigh" },
          },
        ],
        seating,
      }),
    );

    const check1 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check1.status, check1.stderr).toBe(0);
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { world, seating, baseProjects };
  });
  it("refuses forbidden providerOptions keys and an area-violating route, then hosts a valid accounts[] and routing[] config", async () => {
    await liveRouting();
  }, 30_000);

  it("adopts live accounts[] and routing[] updates via rules-adopted, preserves providerOptions, and passes telar replay", async () => {
    const binPath = inject("telarBin");
    const { world, seating, baseProjects } = await liveRouting();
    // 3. Edit telar.config.ts live to change routing and account providerOptions/effort/enabled.
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "max",
            providerOptions: { mode: "bypassPermissions", profile: "live" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: false,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.6,
            enabled: true,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "backup", effort: "high" },
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
            fallback: [{ account: "primary" }],
          },
        ],
        seating,
      }),
    );

    const check2 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check2.status, check2.stderr).toBe(0);
    expect(check2.stdout).toMatch(/^rules [0-9a-f]+ -> [0-9a-f]+$/m);
    expect(check2.stdout).not.toMatch(/^cases [0-9a-f]+ -> [0-9a-f]+$/m);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    // 4. Verify rules-adopted recorded the updated accounts (including providerOptions) and routing.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rulesRows = db
      .prepare(
        "SELECT json_extract(payload, '$.rules') AS hash FROM facts WHERE kind = 'rules-adopted' ORDER BY seq ASC",
      )
      .all();
    expect(rulesRows.length).toBeGreaterThanOrEqual(2);
    const firstHash = rulesRows[0]?.["hash"];
    const latestHash = rulesRows.at(-1)?.["hash"];
    expect(typeof firstHash).toBe("string");
    expect(typeof latestHash).toBe("string");
    expect(latestHash).not.toBe(firstHash);
    const latestArtifact = db
      .prepare("SELECT canonical_json FROM rules_artifacts WHERE rules_hash = ?")
      .get(String(latestHash));
    db.close();
    expect(typeof latestArtifact?.["canonical_json"]).toBe("string");
    const parsedLatest: unknown = JSON.parse(String(latestArtifact?.["canonical_json"]));
    expect(parsedLatest).toMatchObject({
      accounts: [
        {
          id: "primary",
          provider: "acp-claude-a",
          cap: 0.8,
          enabled: false,
          defaultModel: "claude-opus-4-6",
          defaultEffort: "max",
          providerOptions: { mode: "bypassPermissions", profile: "live" },
          allowedAreas: ["web", "infra"],
        },
        {
          id: "backup",
          provider: "acp-claude-b",
          cap: 0.6,
          enabled: true,
          defaultModel: "claude-sonnet-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
        },
      ],
      routing: [
        {
          match: {},
          prefer: { account: "backup", effort: "high" },
        },
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
          fallback: [{ account: "primary" }],
        },
      ],
    });

    // 5. Replay trail and assert REPLAY_OK.
    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 30_000);
});
