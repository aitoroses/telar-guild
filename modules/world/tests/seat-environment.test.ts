import { describe, expect, it } from "vitest";
import { fakeRead } from "telar/spec";
import { existingSeatEnvironment } from "../index.ts";

describe("seat environment", () => {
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
