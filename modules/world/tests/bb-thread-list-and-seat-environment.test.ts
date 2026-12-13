import { describe, expect, it } from "vitest";
import { fakeRead } from "telar/spec";
import { bbThreadListArgs, existingSeatEnvironment, parseBbThreadList } from "../index.ts";

describe("bb thread listing and seat environment", () => {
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
