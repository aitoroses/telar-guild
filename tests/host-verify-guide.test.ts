import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import {
  INSTALL_DIR,
  REPO_ROOT,
  checkpoint,
  createHostScratch,
  runGuideVerify,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-verify-guide-");

describe("guild host: verify-guide script and drift detection", () => {
  const guideInit = checkpoint(async () => {
    const work = path.join(scratch, "guide-phases");
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "init", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(`verify-guide: steps 1-3 verified in ${work}\n`);
    return work;
  });
  it("verifies steps 1-3 of configure-your-team.md under env -i", async () => {
    await guideInit();
  });

  const guideHost = checkpoint(async () => {
    const work = await guideInit();
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "host", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(`verify-guide: step 4 verified in ${work}\n`);
    return work;
  });
  it("verifies step 4 of configure-your-team.md under env -i", async () => {
    await guideHost();
  });

  it("verifies README and configure-your-team.md under env -i", async () => {
    const work = await guideHost();
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "outputs", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("configure-your-team.md verified under env -i");
  });

  const upgradeSetup = checkpoint(async () => {
    const upgradeFrom = path.join(INSTALL_DIR, "installation.mjs");
    const work = path.join(scratch, "upgrade-phases");
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-setup",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade setup from ${upgradeFrom} saved in ${work}\n`,
    );
    return { upgradeFrom, work };
  });
  it("saves the pre-upgrade home under env -i with --phase upgrade-setup", async () => {
    await upgradeSetup();
  });

  const upgradeAdopt = checkpoint(async () => {
    const { upgradeFrom, work } = await upgradeSetup();
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-adopt",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade adopt from ${upgradeFrom} saved in ${work}\n`,
    );
    return { upgradeFrom, work };
  });
  it("verifies auto-adopt after a config change under env -i with --phase upgrade-adopt", async () => {
    await upgradeAdopt();
  });

  it("verifies post-upgrade cases, child adoption, and replay under env -i with --phase upgrade-verify", async () => {
    const { upgradeFrom, work } = await upgradeAdopt();
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-verify",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade from ${upgradeFrom} verified under env -i\n`,
    );
  });

  it("refuses verify-guide.sh --phase upgrade-setup without --upgrade-from and --work", async () => {
    const refused = await runGuideVerify(inject("telarBin"), ["--phase", "upgrade-setup"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toBe(
      "verify-guide: --phase upgrade-setup requires --upgrade-from and --work\n",
    );
  });

  it("fails verify-guide.sh when README or configure-your-team.md drifts", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );
    const readmeSource = readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");

    const staleReadme = path.join(driftDir, "README.md");
    writeFileSync(staleReadme, readmeSource.replace(/@v\d+\.\d+\.\d+/, "@v0.0.0"));
    const readmeDrift = await runGuideVerify(binPath, ["--readme", staleReadme]);
    expect(readmeDrift.status).not.toBe(0);
    expect(readmeDrift.stderr).toContain("release-please block must contain");

    const staleGuideImport = path.join(driftDir, "stale-import.md");
    writeFileSync(staleGuideImport, guideSource.replace(/@v\d+\.\d+\.\d+/, "@v0.0.0"));
    const guideImportDrift = await runGuideVerify(binPath, ["--guide", staleGuideImport]);
    expect(guideImportDrift.status).not.toBe(0);
    expect(guideImportDrift.stderr).toContain("release-please block must contain");

    const unseatedCosGuide = path.join(driftDir, "unseated-cos.md");
    writeFileSync(
      unseatedCosGuide,
      guideSource.replace('      "chief-of-staff": { manual: true },\n', ""),
    );
    const unseatedDrift = await runGuideVerify(binPath, ["--guide", unseatedCosGuide]);
    expect(unseatedDrift.status).not.toBe(0);
    expect(unseatedDrift.stderr).toContain(
      "seating.roles.chief-of-staff.runner: no runner configured (UNKNOWN_RUNNER)",
    );
  });

  it("fails verify-guide.sh when a later release-please example fails telar check", async () => {
    const driftDir = path.join(scratch, "guide-example-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );
    const bbConfig = 'surfaces: { "guild/surface/bb/1": {} },';
    expect(guideSource).toContain(bbConfig);
    const brokenGuide = path.join(driftDir, "broken-bb-example.md");
    writeFileSync(
      brokenGuide,
      guideSource.replace(bbConfig, 'surfaces: { "guild/surface/bb/1": { a: 1 } },'),
    );
    const work = path.join(driftDir, "work");
    const drift = await runGuideVerify(inject("telarBin"), [
      "--phase",
      "init",
      "--work",
      work,
      "--guide",
      brokenGuide,
    ]);
    expect(drift.status).not.toBe(0);
    expect(drift.stderr).toContain(`${brokenGuide} release-please example-2 fails telar check`);
    expect(drift.stderr).toContain("unknown a (INVALID_SURFACE)");
  });

  it("fails verify-guide.sh when status output drifts from configure-your-team.md", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-output-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );

    const statusLine = '"missing": "chief-of-staff to read area-opened"';
    expect(guideSource).toContain(statusLine);
    const staleStatusGuide = path.join(driftDir, "stale-status.md");
    writeFileSync(
      staleStatusGuide,
      guideSource.replace(statusLine, '"missing": "topic to read area-opened"'),
    );
    const statusDrift = await runGuideVerify(binPath, [
      "--phase",
      "outputs",
      "--work",
      await guideHost(),
      "--guide",
      staleStatusGuide,
    ]);
    expect(statusDrift.status).not.toBe(0);
    expect(statusDrift.stderr).toContain("step 5 telar status output drifted");
  });

  it("fails verify-guide.sh when replay output drifts from configure-your-team.md", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-output-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );

    const staleReplayGuide = path.join(driftDir, "stale-replay.md");
    writeFileSync(
      staleReplayGuide,
      guideSource.replace("1 cases, 9 entries", "2 cases, 9 entries"),
    );
    const replayDrift = await runGuideVerify(binPath, [
      "--phase",
      "outputs",
      "--work",
      await guideHost(),
      "--guide",
      staleReplayGuide,
    ]);
    expect(replayDrift.status).not.toBe(0);
    expect(replayDrift.stderr).toContain("step 5 telar replay output drifted");
  });
});
