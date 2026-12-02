import { describe, expect, it } from "vitest";
import { VITAL_SIGN_CATALOG, type MeasureCatalogEntry } from "../modules/queries/index.ts";
import { renderConfigReference } from "../scripts/build-config-doc.ts";

describe("renderConfigReference", () => {
  it("renders every config section and links schema fields to catalog measures", () => {
    const rendered = renderConfigReference();
    expect(rendered).toContain("# Team configuration");
    expect(rendered).toContain("## Top-level settings");
    expect(rendered).toContain("## Defaults and scoped settings");
    expect(rendered).toContain("## Accounts");
    expect(rendered).toContain("## Routing");
    expect(rendered).toContain("## Areas");
    expect(rendered).toContain("## Projects");
    expect(rendered).toContain("## Repositories");
    expect(rendered).toContain("## Initial cases");
    expect(rendered).toContain("## Defaults and precedence");
    expect(rendered).toContain("## Built-in project kinds");
    expect(rendered).toContain("| Field");
    expect(rendered).toContain("Refusal");
    expect(rendered).toContain("Drives");
    expect(rendered).toContain("Recorded as");
    expect(rendered).toContain("Measured by");
    expect(rendered).toContain("`projects[].repos[].ci`");
    expect(rendered).toContain("`escaped-defects` (not ready:");
    expect(rendered).not.toContain("`measures-regressed` (not ready:");
    expect(rendered).not.toContain("`ci-duration` (not ready:");
    expect(rendered).toContain("`projects[].repos[].productionCheck`");
    expect(rendered).toContain("`order-to-seen`");
    expect(rendered).not.toContain("`order-to-seen` (not ready:");
  });

  it("throws when a catalog measure references an undocumented config lever", () => {
    const first = VITAL_SIGN_CATALOG[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    const orphan: MeasureCatalogEntry = {
      ...first,
      name: "orphan-measure",
      configLevers: [{ kind: "field", path: "nonexistent.lever" }],
    };
    expect(() => renderConfigReference([...VITAL_SIGN_CATALOG, orphan])).toThrow(
      /does not match any documented config field/,
    );
  });
});
