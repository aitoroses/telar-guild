// release-please is pinned to the version googleapis/release-please-action locks
// at the commit telar's .github/workflows/release-pr.yml pins (45996ed, v5.0.0;
// see ADR 0130). Bump the devDependency with that action.
import { readFileSync } from "node:fs";
import path from "node:path";
import { GitHub, Manifest, setLogger } from "release-please";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const RELEASE_SHA = "release-commit";

const silent = { error() {}, warn() {}, info() {}, debug() {}, trace() {} };

function released(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(REPO_ROOT, ".release-please-manifest.json"), "utf8"),
  );
  const version =
    typeof manifest === "object" && manifest !== null && "." in manifest ? manifest["."] : null;
  if (typeof version !== "string") throw new Error("no root version in the manifest");
  return version;
}

async function githubWith(message: string): Promise<GitHub> {
  const version = released();
  const github = await GitHub.create({
    owner: "owner",
    repo: "telar-guild",
    defaultBranch: "main",
    fetch: () => Promise.reject(new Error("no network in this test")),
  });
  return Object.assign(github, {
    getFileJson: async (file: string): Promise<unknown> =>
      JSON.parse(readFileSync(path.join(REPO_ROOT, file), "utf8")),
    releaseIterator: async function* () {
      yield { name: `v${version}`, tagName: `v${version}`, sha: RELEASE_SHA, notes: "" };
    },
    mergeCommitIterator: async function* () {
      yield { sha: "change-commit", message, files: ["modules/world/src/index.ts"] };
      yield { sha: RELEASE_SHA, message: `chore(main): release ${version}`, files: [] };
    },
  });
}

async function proposed(message: string) {
  setLogger(silent);
  const github = await githubWith(message);
  const manifest = await Manifest.fromManifest(github, "main");
  return manifest.buildPullRequests();
}

function nextPatch(): string {
  const [major, minor, patch] = released().split(".").map(Number);
  return `${major}.${minor}.${(patch ?? 0) + 1}`;
}

function nextMinor(): string {
  const [major, minor] = released().split(".").map(Number);
  return `${major}.${(minor ?? 0) + 1}.0`;
}

describe("release-please-config.json", () => {
  it("proposes a patch release for a refactor commit, under Refactoring", async () => {
    const [pr, ...rest] = await proposed("refactor(world): delete the seat-thread module");
    expect(rest).toEqual([]);
    expect(pr?.version?.toString()).toBe(nextPatch());
    expect(pr?.body.toString()).toContain("### Refactoring");
  });

  it("proposes a patch release for a fix commit", async () => {
    const [pr] = await proposed("fix(release): keep the tag");
    expect(pr?.version?.toString()).toBe(nextPatch());
    expect(pr?.body.toString()).toContain("### Bug Fixes");
  });

  it.each(["docs!: explain releases", "refactor(world)!: rename the seat port"])(
    "proposes a minor release on 0.x for the breaking commit %s",
    async (message) => {
      const [pr] = await proposed(message);
      expect(pr?.version?.toString()).toBe(nextMinor());
    },
  );

  it.each(["docs: explain releases", "chore: tidy scripts"])(
    "proposes no release for %s alone",
    async (message) => {
      expect(await proposed(message)).toEqual([]);
    },
  );
});
