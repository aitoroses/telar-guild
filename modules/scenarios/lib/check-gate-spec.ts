import {
  bound,
  check,
  compile,
  contract,
  defineClass,
  installation,
  protocol,
  role,
  step,
  t,
  type TelarSpecV1,
} from "telar/spec";

export function checkGateReleaseSpec(options?: { readonly maxCycles?: number }): TelarSpecV1 {
  const version = t.string({ brand: "ReleaseVersion", nonEmpty: true });
  const releaseData = contract("release-data", { version });
  const ciInput = contract("ci-input", { version });
  const healthInput = contract("health-input", { version });
  const owner = role("owner", { view: "all" });
  const specChange = defineClass("spec-change", { authorized: [owner] });
  const ciGreen = check("release.ci-green", { input: ciInput });
  const healthOk = check("release.health-ok", { input: healthInput });
  const versionField = releaseData.fields.version;
  const reopenSteps =
    options?.maxCycles !== undefined
      ? [
          step("reopen-verification", {
            from: "verified",
            to: "boarded",
            needs: [ciGreen({ version: versionField })],
            bound: bound({ max: options.maxCycles, onLimit: owner }),
            optional: true,
          }),
        ]
      : [];
  const release = protocol("release", {
    states: ["boarded", "verified", "released"],
    start: "boarded",
    final: ["released"],
    data: releaseData,
    steps: [
      step("verify-ci", {
        from: "boarded",
        to: "verified",
        needs: [ciGreen({ version: versionField })],
      }),
      step("verify-health", {
        from: "verified",
        to: "released",
        needs: [healthOk({ version: versionField })],
      }),
      ...reopenSteps,
    ],
  });
  return compile(
    installation({
      name: options?.maxCycles !== undefined ? "bounded-check-release" : "check-gated-release",
      governedBy: specChange,
      roles: [owner],
      classes: [specChange],
      root: release,
      protocols: [release],
      roster: {
        seating: { owner: { provider: "provider-a", model: "model-v1", effort: "medium" } },
        caps: { "account-a": 0.9 },
        grants: {},
      },
    }),
  );
}
