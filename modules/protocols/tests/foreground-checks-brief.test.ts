import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { FOREGROUND_CHECKS_RULE, guildInstallation } from "../index.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function markdownSection(doc: string, heading: string): string {
  const start = doc.indexOf(heading);
  if (start === -1) return "";
  const rest = doc.slice(start + heading.length);
  const nextHeading = rest.search(/\n#{2,3}\s/);
  return nextHeading === -1 ? rest : rest.slice(0, nextHeading);
}

describe("worker briefs require foreground checks and same-turn answers", () => {
  const spec = guildInstallation(testConfig());
  const skill = readFileSync(path.join(ROOT, "skills/guild/SKILL.md"), "utf8");

  it("includes the shared foreground-checks rule in every compiled worker role guide", () => {
    expect(FOREGROUND_CHECKS_RULE).toMatch(/in the foreground within the turn/i);
    expect(FOREGROUND_CHECKS_RULE).toMatch(/in the same turn/i);
    expect(FOREGROUND_CHECKS_RULE).toContain("Await");
    expect(FOREGROUND_CHECKS_RULE).toMatch(
      /never end a turn saying you will answer when a background run finishes/i,
    );

    for (const role of ["builder", "verifier", "reviewer", "architect"] as const) {
      const guide = spec.roles[role]?.guide ?? "";
      expect(guide, `role:${role}`).toContain(FOREGROUND_CHECKS_RULE);
    }

    expect(spec.roles["builder"]?.guide ?? "").not.toContain(
      "A private background poll is not a wait",
    );
  });

  it("states the foreground-checks rule in skills/guild/SKILL.md loop, builder, verifier, and never-allowed sections", () => {
    const loop = markdownSection(skill, "## The loop");
    expect(loop).toMatch(/in the foreground within the turn/i);
    expect(loop).toMatch(/in the same turn/i);
    expect(loop).toContain("`Await`");
    expect(loop).toMatch(/never end a turn saying you will answer when a background run finishes/i);

    const builder = markdownSection(skill, "### builder");
    expect(builder).toMatch(/in the foreground within the turn/i);
    expect(builder).toMatch(
      /never end a turn saying you will answer when a background run finishes/i,
    );
    expect(builder).not.toContain("A private background poll is not a wait");

    const verifier = markdownSection(skill, "### verifier");
    expect(verifier).toMatch(/in the foreground within the turn/i);
    expect(verifier).toMatch(/in the same turn/i);
    expect(verifier).toMatch(
      /never end a turn saying you will answer when a background run finishes/i,
    );

    const neverAllowed = markdownSection(skill, "## Never allowed");
    expect(neverAllowed).toMatch(/ending a turn with a pending answer/i);
    expect(neverAllowed).toMatch(/background/i);
    expect(neverAllowed).toContain("`Await`");
  });
});
