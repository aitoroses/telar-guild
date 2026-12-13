import { describe, expect, it } from "vitest";
import { fakeRead } from "telar/spec";
import {
  bbRunner,
  bbSpawnArgs,
  bbThreadListArgs,
  existingSeatEnvironment,
  parseBbThreadList,
} from "../index.ts";
import { createWorkspaceBox } from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: provider options, thread listing and seat environment", () => {
  it("emits sorted repeatable --option flags for providerOptions, validates keys/values, and forwards them on wake", () => {
    const withOptions = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "/state/roots/workspaces/s-1/app",
      provider: "claude-acp",
      providerOptions: {
        zeta: "1",
        mode: "bypassPermissions",
        alpha: "two=three",
      },
    });
    expect(withOptions).toEqual([
      "thread",
      "spawn",
      "--json",
      "--title",
      "telar acme s-1 · lead",
      "--parent-notifications",
      "off",
      "--project",
      "p1",
      "--environment",
      "/state/roots/workspaces/s-1/app",
      "--provider",
      "claude-acp",
      "--option",
      "alpha=two=three",
      "--option",
      "mode=bypassPermissions",
      "--option",
      "zeta=1",
      "--prompt-file",
      "-",
    ]);

    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
      }),
    ).not.toContain("--option");
    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
        providerOptions: {},
      }),
    ).not.toContain("--option");

    expect(
      bbRunner.admitOptions({ providerOptions: { mode: "bypassPermissions", sandbox: "off" } }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { mode: "bypassPermissions", sandbox: "off" } },
    });
    expect(
      bbRunner.admitOptions({
        providerOptions: { constructor: "custom", prototype: "v1" },
      }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { constructor: "custom", prototype: "v1" } },
    });
    // The runner no longer fails over between accounts, so it refuses the old cooldown key.
    expect(bbRunner.admitOptions({ failoverCooldownMs: 60_000 })).toMatchObject({ ok: false });
    expect(bbRunner.admitOptions({ providerOptions: { "": "bypassPermissions" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a=b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "x\0y": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "x\0y" } })).toMatchObject({
      ok: false,
    });

    const box = createWorkspaceBox();
    try {
      const report = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: {
            installation: "acme",
            seat: "s-opt",
            role: "chief-of-staff",
            binding: { kind: "all" },
          },
          prompt: "hello",
          options: {
            project: "p1",
            provider: "claude-acp",
            providerOptions: { z: "last", mode: "bypassPermissions" },
          },
        },
        box.powers(),
      );
      expect(report.state).toBe("working");
      const spawnCall = box.bbCalls.find(
        (call) => call.args?.[0] === "thread" && call.args?.[1] === "spawn",
      );
      expect(spawnCall?.args).toEqual([
        "thread",
        "spawn",
        "--json",
        "--title",
        "acme · chief-of-staff",
        "--parent-notifications",
        "off",
        "--project",
        "p1",
        "--environment",
        box.roots.home,
        "--provider",
        "claude-acp",
        "--option",
        "mode=bypassPermissions",
        "--option",
        "z=last",
        "--prompt-file",
        "-",
      ]);
    } finally {
      box.cleanup();
    }
  });

  it("parses the bb thread listing and builds its list args", () => {
    expect(bbThreadListArgs).toEqual(["thread", "list", "--include-hidden", "--json"]);
    expect(
      parseBbThreadList(
        JSON.stringify([
          {
            id: "c-live",
            projectId: "p1",
            parentThreadId: "c-parent",
            lifecycleOwnerThreadId: null,
            title: "builder · c-1",
            status: "idle",
            createdAt: 100,
            environmentPath: "/w/s-1/app",
            archivedAt: null,
            deletedAt: null,
          },
          { id: "c-arch", archivedAt: 12345 },
          { id: "c-del", deletedAt: 12345 },
        ]),
      ),
    ).toEqual([
      {
        id: "c-live",
        projectId: "p1",
        parentId: "c-parent",
        title: "builder · c-1",
        status: "idle",
        createdAtMs: 100,
        environmentPath: "/w/s-1/app",
      },
    ]);
    expect(parseBbThreadList("[]")).toEqual([]);
    expect(parseBbThreadList("{}")).toBeUndefined();
    expect(parseBbThreadList("not-json")).toBeUndefined();
    expect(parseBbThreadList("[123]")).toBeUndefined();
    expect(parseBbThreadList('[{"archivedAt":null}]')).toBeUndefined();
  });

  it("resolves a multi-repo project seat's environment to workspaces/<seat>", () => {
    const multiRepoSeat = {
      installation: "acme",
      seat: "s-multi",
      role: "lead",
      binding: { kind: "field", field: "project", value: "suite" } as const,
    };
    const multiEnv = existingSeatEnvironment(multiRepoSeat, {
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
      },
      read: fakeRead({
        rules: {
          projects: {
            suite: {
              repos: [
                { id: "api", remote: "https://example.com/api.git", defaultBranch: "main" },
                { id: "web", remote: "https://example.com/web.git", defaultBranch: "main" },
              ],
            },
          },
        },
      }),
    });
    expect(multiEnv).toEqual({
      dir: "/r/workspaces/s-multi",
      hasWorktree: true,
      preface:
        "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.",
    });
  });
});
