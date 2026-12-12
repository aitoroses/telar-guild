import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";

function recipe() {
  const guide = readFileSync(
    new URL("../../../skills/guild/improvement-workspace.md", import.meta.url),
    "utf8",
  );
  const [pack, inspect] = Array.from(
    guide.matchAll(/```bash\n([\s\S]*?)\n```/g),
    (match) => match[1],
  );
  if (!pack || !inspect) throw new Error("Missing snapshot or inspection recipe");

  const root = mkdtempSync(join(realpathSync(tmpdir()), "investigation-"));
  onTestFinished(() => rmSync(root, { force: true, recursive: true }));
  const source = join(root, "source");
  const scratch = join(root, "scratch");
  const archive = join(root, "snapshot.tar");
  mkdirSync(source);
  mkdirSync(scratch);
  const env = {
    PATH: "/usr/bin:/bin",
    HOME: root,
    TMPDIR: scratch,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    PRIVATE_MARKER: "must not reach the experiment",
  };
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: source,
      env,
      encoding: "utf8",
    }).trim();
  git("init", "--quiet");
  const records = join(source, "records");
  writeFileSync(records, "one\ntwo\none\n");
  git("add", "records");
  git("commit", "-qm", "seed");
  const revision = git("rev-parse", "HEAD");
  writeFileSync(records, "unrelated checkout change\n");
  writeFileSync(join(source, "local"), "private");
  return {
    source,
    records,
    archive,
    scratch,
    git,
    snapshot: (pin = revision) =>
      spawnSync("bash", ["-c", pack], {
        cwd: root,
        env: { ...env, SOURCE: source, ARCHIVE: archive, REVISION: pin },
        encoding: "utf8",
      }),
    inspect: (role: string, command: string, pin = revision) =>
      spawnSync("bash", ["-c", inspect, "--", "sh", "-ec", command], {
        cwd: root,
        env: { ...env, ROLE: role, ARCHIVE: archive, REVISION: pin },
        encoding: "utf8",
      }),
  };
}

it("reads a pinned Retro snapshot and measures a Garden change in disposable copies", () => {
  const { snapshot, inspect, git, records, scratch } = recipe();
  git("commit", "-qam", "advance the checkout");
  const exported = snapshot();
  expect(exported.status, exported.stderr).toBe(0);
  const retro = inspect(
    "retro",
    `
    test ! -e .git && test ! -e local || exit 1
    test -z "$(find . -perm -0200 -print)"
    cat records
  `,
  );
  expect(retro.status, retro.stderr).toBe(0);
  expect(retro.stdout).toBe("one\ntwo\none\n");
  expect(readdirSync(scratch)).toEqual([]);

  const garden = inspect(
    "gardener",
    `
    test -z "$PRIVATE_MARKER"
    test ! -e .git && test ! -e local || exit 1
    awk 'END { print NR }' records
    sort -u records > unique
    mv unique records
    awk 'END { print NR }' records
  `,
  );
  expect(garden.status, garden.stderr).toBe(0);
  expect(garden.stdout).toBe("3\n2\n");
  expect(readFileSync(records, "utf8")).toBe("unrelated checkout change\n");
  expect(readdirSync(scratch)).toEqual([]);
  expect(inspect("gardener", "touch partial && exit 9").status).toBe(9);
  expect(readdirSync(scratch)).toEqual([]);
  expect(inspect("gardener", "exit 0", git("rev-parse", "HEAD")).status).not.toBe(0);
});

it("refuses a link before creating the archive", () => {
  const { source, snapshot, git, archive } = recipe();
  symlinkSync("../local", join(source, "link"));
  git("add", "link");
  git("commit", "-qm", "add a link");
  expect(snapshot(git("rev-parse", "HEAD")).status).not.toBe(0);
  expect(() => readFileSync(archive)).toThrow(/ENOENT/);
});
