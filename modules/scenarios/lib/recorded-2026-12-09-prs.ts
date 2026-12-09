export interface RecordedPrFile {
  readonly filename: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface RecordedPrFixture {
  readonly number: number;
  readonly headSha: string;
  readonly baseRef: string;
  readonly baseSha: string;
  readonly gitattributes: string;
  readonly files: readonly RecordedPrFile[];
}

/** Recorded 2026-12-09 PR file metadata (paths, additions, deletions, and .gitattributes at head). */
export const RECORDED_2026_12_09_PRS: readonly RecordedPrFixture[] = [
  {
    number: 479,
    headSha: "aad6b28fbf85b233a11b137c14862217700fd448",
    baseRef: "main",
    baseSha: "18efc88997adb30cd36ef0e86ac12f73356b76a2",
    gitattributes: "",
    files: [
      {
        filename: "crates/telar-cli/src/cli/lib/args.rs",
        additions: 4,
        deletions: 3,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/case_view.rs",
        additions: 15,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/config_check.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/mod.rs",
        additions: 9,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/query.rs",
        additions: 733,
        deletions: 125,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/sdk.rs",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/suite.rs",
        additions: 266,
        deletions: 32,
      },
      {
        filename: "crates/telar-cli/tests/suite/clap_edge_proof.rs",
        additions: 2,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/cli_js_plugins.rs",
        additions: 2,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_actions.rs",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_runners.rs",
        additions: 14,
        deletions: 6,
      },
      {
        filename: "crates/telar-cli/tests/suite/multi_instance_cli.rs",
        additions: 12,
        deletions: 5,
      },
      {
        filename: "crates/telar-cli/tests/suite/query_cli.rs",
        additions: 174,
        deletions: 38,
      },
      {
        filename: "crates/telar-cli/tests/suite/read_power.rs",
        additions: 4,
        deletions: 4,
      },
      {
        filename: "crates/telar-powers/src/files/lib/mod.rs",
        additions: 5,
        deletions: 0,
      },
      {
        filename: "crates/telar-store/src/sqlite/lib/mod.rs",
        additions: 18,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/build/mod.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/build/view.rs",
        additions: 252,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/mod.rs",
        additions: 4,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/view.rs",
        additions: 213,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/render/mod.rs",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "crates/telar-view/src/render/table.rs",
        additions: 2,
        deletions: 82,
      },
      {
        filename: "crates/telar-view/src/render/view.rs",
        additions: 768,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/tests/suite/both_ways.rs",
        additions: 273,
        deletions: 11,
      },
      {
        filename: "docs/design/telar.view.v1.schema.json",
        additions: 112,
        deletions: 0,
      },
      {
        filename: "docs/guides/declare-a-query.md",
        additions: 52,
        deletions: 45,
      },
      {
        filename: "docs/learn/05-versions-and-queries.md",
        additions: 14,
        deletions: 8,
      },
      {
        filename: "docs/redirects.json",
        additions: 20,
        deletions: 0,
      },
      {
        filename: "docs/reference/cli.md",
        additions: 6,
        deletions: 4,
      },
      {
        filename: "docs/reference/contract.md",
        additions: 19,
        deletions: 17,
      },
      {
        filename: "docs/reference/queries.md",
        additions: 164,
        deletions: 81,
      },
      {
        filename: "docs/reference/runners.md",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "docs/reference/spec-core.md",
        additions: 8,
        deletions: 4,
      },
      {
        filename: "docs/reference/spec-types.md",
        additions: 6,
        deletions: 6,
      },
      {
        filename: "docs/reference/spec-wire-types.md",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "docs/reference/std.md",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "docs/urls.json",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "packages/telar/src/contract.ts",
        additions: 41,
        deletions: 41,
      },
      {
        filename: "packages/telar/src/guide.ts",
        additions: 5,
        deletions: 4,
      },
      {
        filename: "packages/telar/src/install.ts",
        additions: 97,
        deletions: 59,
      },
      {
        filename: "packages/telar/src/powers.ts",
        additions: 9,
        deletions: 9,
      },
      {
        filename: "packages/telar/src/query.ts",
        additions: 0,
        deletions: 194,
      },
      {
        filename: "packages/telar/src/read.ts",
        additions: 8,
        deletions: 8,
      },
      {
        filename: "packages/telar/src/spec.ts",
        additions: 24,
        deletions: 16,
      },
      {
        filename: "packages/telar/src/std/accuracy.ts",
        additions: 30,
        deletions: 7,
      },
      {
        filename: "packages/telar/src/view.ts",
        additions: 592,
        deletions: 0,
      },
      {
        filename: "packages/telar/tests/define-installation.test.ts",
        additions: 26,
        deletions: 9,
      },
      {
        filename: "packages/telar/tests/fake-read.test.ts",
        additions: 9,
        deletions: 2,
      },
      {
        filename: "packages/telar/tests/query-contract.test.ts",
        additions: 87,
        deletions: 25,
      },
    ],
  },
  {
    number: 483,
    headSha: "51c96bb94446f05bb9ca23acad26a3a47d394b10",
    baseRef: "main",
    baseSha: "d7a75e06e50142aaf0447918a92d2bd7f32d70df",
    gitattributes: "",
    files: [
      {
        filename: "crates/telar-cli/src/cli/lib/config.rs",
        additions: 14,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/home.rs",
        additions: 52,
        deletions: 16,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/host.rs",
        additions: 8,
        deletions: 8,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/host_runner.rs",
        additions: 487,
        deletions: 162,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/runner_impl.rs",
        additions: 15,
        deletions: 4,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/show.rs",
        additions: 17,
        deletions: 4,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/status_text.rs",
        additions: 23,
        deletions: 19,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_cli.rs",
        additions: 66,
        deletions: 100,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_files_power.rs",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_network_power.rs",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_runners.rs",
        additions: 51,
        deletions: 27,
      },
      {
        filename: "crates/telar-cli/tests/suite/main.rs",
        additions: 1,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/tests/suite/read_power.rs",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/stuck_escalation.rs",
        additions: 651,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/tests/suite/trail_schema.rs",
        additions: 101,
        deletions: 3,
      },
      {
        filename: "crates/telar-core/src/case/lib/engine.rs",
        additions: 23,
        deletions: 2,
      },
      {
        filename: "crates/telar-core/src/case/lib/engine_commit.rs",
        additions: 44,
        deletions: 1,
      },
      {
        filename: "crates/telar-core/src/case/lib/engine_errors.rs",
        additions: 9,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/mod.rs",
        additions: 7,
        deletions: 2,
      },
      {
        filename: "crates/telar-core/src/case/lib/progress.rs",
        additions: 460,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/reducer.rs",
        additions: 25,
        deletions: 2,
      },
      {
        filename: "crates/telar-core/src/case/lib/replay.rs",
        additions: 28,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/restage.rs",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "crates/telar-core/src/case/lib/steps.rs",
        additions: 5,
        deletions: 2,
      },
      {
        filename: "crates/telar-core/src/case/lib/table_apply.rs",
        additions: 6,
        deletions: 4,
      },
      {
        filename: "crates/telar-core/src/case/mod.rs",
        additions: 6,
        deletions: 5,
      },
      {
        filename: "crates/telar-core/src/trail/lib/codec.rs",
        additions: 4,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/trail/lib/fact.rs",
        additions: 1,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/world/lib/send_gate.rs",
        additions: 7,
        deletions: 4,
      },
      {
        filename: "crates/telar-core/tests/formal/explore.rs",
        additions: 1,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/tests/suite/main.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/tests/suite/notice.rs",
        additions: 261,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/tests/suite/progress.rs",
        additions: 335,
        deletions: 0,
      },
      {
        filename: "crates/telar-std/src/host/lib/mod.rs",
        additions: 14,
        deletions: 10,
      },
      {
        filename: "crates/telar-std/src/host/lib/nudge.rs",
        additions: 0,
        deletions: 1129,
      },
      {
        filename: "crates/telar-std/src/host/lib/runner.rs",
        additions: 28,
        deletions: 1,
      },
      {
        filename: "crates/telar-std/src/host/lib/seat.rs",
        additions: 29,
        deletions: 17,
      },
      {
        filename: "crates/telar-std/src/host/lib/turn.rs",
        additions: 638,
        deletions: 0,
      },
      {
        filename: "crates/telar-std/src/host/mod.rs",
        additions: 13,
        deletions: 10,
      },
      {
        filename: "crates/telar-std/tests/suite/main.rs",
        additions: 1,
        deletions: 0,
      },
      {
        filename: "crates/telar-std/tests/suite/turn.rs",
        additions: 507,
        deletions: 0,
      },
      {
        filename: "docs/design/telar.show.v1.schema.json",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "docs/design/telar.trail.v1.schema.json",
        additions: 2,
        deletions: 1,
      },
      {
        filename: "docs/reference/cli.md",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "docs/reference/host.md",
        additions: 8,
        deletions: 4,
      },
      {
        filename: "docs/reference/runners.md",
        additions: 15,
        deletions: 13,
      },
      {
        filename: "docs/reference/trail.md",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "formal/host-nudge/HostNudge.cfg",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "formal/host-nudge/HostNudge.tla",
        additions: 60,
        deletions: 72,
      },
      {
        filename: "formal/host-nudge/HostNudgeReachesReported.cfg",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "formal/host-nudge/HostNudgeTwoMover.cfg",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "formal/host-nudge/README.md",
        additions: 21,
        deletions: 26,
      },
      {
        filename: "justfile",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/contract.ts",
        additions: 11,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/runner.ts",
        additions: 3,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/seating.ts",
        additions: 11,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/std/claude-code.ts",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "packages/telar/tests/define-runner.test.ts",
        additions: 8,
        deletions: 0,
      },
      {
        filename: "packages/telar/tests/runner-contract.test.ts",
        additions: 21,
        deletions: 2,
      },
    ],
  },
  {
    number: 484,
    headSha: "7a7a162c20c2bf36882d176baed536649e4b33e0",
    baseRef: "main",
    baseSha: "6e60f54d36647c701c5ae2a76b2156a350764ada",
    gitattributes: "",
    files: [
      {
        filename: "crates/telar-cli/src/cli/lib/args.rs",
        additions: 17,
        deletions: 9,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/case_view.rs",
        additions: 66,
        deletions: 31,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/config_check.rs",
        additions: 103,
        deletions: 3,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/mod.rs",
        additions: 28,
        deletions: 4,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/query.rs",
        additions: 120,
        deletions: 6,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/seat_identity.rs",
        additions: 56,
        deletions: 27,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/show.rs",
        additions: 230,
        deletions: 261,
      },
      {
        filename: "crates/telar-cli/tests/suite/adopt_cli.rs",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_cli.rs",
        additions: 39,
        deletions: 27,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_runners.rs",
        additions: 5,
        deletions: 6,
      },
      {
        filename: "crates/telar-cli/tests/suite/query_cli.rs",
        additions: 121,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/tests/suite/read_power.rs",
        additions: 3,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/seating_cli.rs",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/send_cli.rs",
        additions: 4,
        deletions: 5,
      },
      {
        filename: "crates/telar-cli/tests/suite/show_cli.rs",
        additions: 79,
        deletions: 75,
      },
      {
        filename: "crates/telar-cli/tests/suite/t6a_draft_cli.rs",
        additions: 7,
        deletions: 3,
      },
      {
        filename: "crates/telar-core/src/case/lib/engine.rs",
        additions: 12,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/mod.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/optional_steps.rs",
        additions: 171,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/lib/replay.rs",
        additions: 57,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/case/mod.rs",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/admit_guides.rs",
        additions: 6,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/admit_protocol.rs",
        additions: 126,
        deletions: 20,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/admit_verify.rs",
        additions: 50,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/admit_wire.rs",
        additions: 178,
        deletions: 22,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/json_schema.rs",
        additions: 15,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/mod.rs",
        additions: 5,
        deletions: 5,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/spec.rs",
        additions: 21,
        deletions: 1,
      },
      {
        filename: "crates/telar-core/src/protocol/lib/spec_protocol.rs",
        additions: 29,
        deletions: 0,
      },
      {
        filename: "crates/telar-core/src/protocol/mod.rs",
        additions: 12,
        deletions: 11,
      },
      {
        filename: "crates/telar-view/src/build/cases.rs",
        additions: 13,
        deletions: 7,
      },
      {
        filename: "crates/telar-view/src/build/lib.rs",
        additions: 57,
        deletions: 5,
      },
      {
        filename: "crates/telar-view/src/build/mod.rs",
        additions: 5,
        deletions: 3,
      },
      {
        filename: "crates/telar-view/src/build/show.rs",
        additions: 452,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/lib.rs",
        additions: 3,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/mod.rs",
        additions: 5,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/show.rs",
        additions: 188,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/render/lib.rs",
        additions: 39,
        deletions: 4,
      },
      {
        filename: "crates/telar-view/src/render/mod.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/render/show.rs",
        additions: 919,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/tests/suite/both_ways.rs",
        additions: 1020,
        deletions: 9,
      },
      {
        filename: "docs/design/telar.case.v1.schema.json",
        additions: 8,
        deletions: 3,
      },
      {
        filename: "docs/design/telar.show.v2.schema.json",
        additions: 209,
        deletions: 0,
      },
      {
        filename: "docs/design/telar.spec.v1.schema.json",
        additions: 80,
        deletions: 1,
      },
      {
        filename: "docs/quickstart/work-as-a-seat.md",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "docs/reference/cli.md",
        additions: 14,
        deletions: 6,
      },
      {
        filename: "docs/reference/spec-core.md",
        additions: 13,
        deletions: 8,
      },
      {
        filename: "docs/reference/spec-types.md",
        additions: 51,
        deletions: 6,
      },
      {
        filename: "docs/reference/spec-wire-types.md",
        additions: 57,
        deletions: 7,
      },
      {
        filename: "docs/urls.json",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "packages/telar/src/compile.ts",
        additions: 171,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/pieces.ts",
        additions: 31,
        deletions: 3,
      },
      {
        filename: "packages/telar/src/protocol.ts",
        additions: 29,
        deletions: 0,
      },
      {
        filename: "packages/telar/src/show.ts",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "packages/telar/src/spec.ts",
        additions: 10,
        deletions: 0,
      },
      {
        filename: "packages/telar/src/types.ts",
        additions: 24,
        deletions: 1,
      },
      {
        filename: "packages/telar/tests/compile-errors.test.ts",
        additions: 70,
        deletions: 0,
      },
      {
        filename: "skills/telar/SKILL.md",
        additions: 10,
        deletions: 6,
      },
    ],
  },
  {
    number: 488,
    headSha: "24889ea8917f32624756f5b57dc2c154d7dea40f",
    baseRef: "main",
    baseSha: "0b4b1b212e4fba761ce3add39052fddaef2e961d",
    gitattributes: "",
    files: [
      {
        filename: ".github/workflows/ci.yml",
        additions: 59,
        deletions: 0,
      },
      {
        filename: ".github/workflows/release-pr.yml",
        additions: 15,
        deletions: 1,
      },
      {
        filename: ".github/workflows/release.yml",
        additions: 1,
        deletions: 0,
      },
      {
        filename:
          "docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md",
        additions: 11,
        deletions: 8,
      },
      {
        filename: "justfile",
        additions: 1,
        deletions: 0,
      },
      {
        filename: "scripts/check-installation-compat-test.sh",
        additions: 78,
        deletions: 0,
      },
      {
        filename: "scripts/check-installation-compat.sh",
        additions: 17,
        deletions: 2,
      },
      {
        filename: "scripts/ci-lint-test.sh",
        additions: 36,
        deletions: 1,
      },
      {
        filename: "scripts/ci-lint.sh",
        additions: 15,
        deletions: 1,
      },
      {
        filename: "scripts/release-cut-test.sh",
        additions: 79,
        deletions: 3,
      },
    ],
  },
  {
    number: 491,
    headSha: "bc70f1bbb0885102197d5aa305b181cc7e7d2d96",
    baseRef: "main",
    baseSha: "eb643aed655d7ff724154218ba327f954c5a76bf",
    gitattributes: "",
    files: [
      {
        filename: "AGENTS.md",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "README.md",
        additions: 10,
        deletions: 7,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/args.rs",
        additions: 13,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/case_view.rs",
        additions: 197,
        deletions: 4,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/home.rs",
        additions: 24,
        deletions: 9,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/home_view.rs",
        additions: 0,
        deletions: 83,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/host_runner.rs",
        additions: 1,
        deletions: 12,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/mod.rs",
        additions: 51,
        deletions: 24,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/show.rs",
        additions: 81,
        deletions: 280,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/status_all.rs",
        additions: 0,
        deletions: 361,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/status_text.rs",
        additions: 0,
        deletions: 495,
      },
      {
        filename: "crates/telar-cli/src/cli/lib/status_view.rs",
        additions: 891,
        deletions: 0,
      },
      {
        filename: "crates/telar-cli/tests/suite/adopt_cli.rs",
        additions: 31,
        deletions: 18,
      },
      {
        filename: "crates/telar-cli/tests/suite/case_view_proof.rs",
        additions: 20,
        deletions: 14,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_cli.rs",
        additions: 264,
        deletions: 121,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_js_observers.rs",
        additions: 27,
        deletions: 21,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_observers.rs",
        additions: 212,
        deletions: 35,
      },
      {
        filename: "crates/telar-cli/tests/suite/host_runners.rs",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "crates/telar-cli/tests/suite/multi_instance_cli.rs",
        additions: 119,
        deletions: 80,
      },
      {
        filename: "crates/telar-cli/tests/suite/no_instance_cli.rs",
        additions: 27,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/read_power.rs",
        additions: 2,
        deletions: 1,
      },
      {
        filename: "crates/telar-cli/tests/suite/readme_walk.rs",
        additions: 8,
        deletions: 3,
      },
      {
        filename: "crates/telar-cli/tests/suite/seating_cli.rs",
        additions: 9,
        deletions: 9,
      },
      {
        filename: "crates/telar-cli/tests/suite/send_cli.rs",
        additions: 39,
        deletions: 18,
      },
      {
        filename: "crates/telar-cli/tests/suite/show_cli.rs",
        additions: 208,
        deletions: 66,
      },
      {
        filename: "crates/telar-cli/tests/suite/status_cli.rs",
        additions: 81,
        deletions: 47,
      },
      {
        filename: "crates/telar-cli/tests/suite/stuck_escalation.rs",
        additions: 5,
        deletions: 8,
      },
      {
        filename: "crates/telar-cli/tests/suite/telar_skill.rs",
        additions: 12,
        deletions: 1,
      },
      {
        filename: "crates/telar-view/src/build/lib.rs",
        additions: 38,
        deletions: 4,
      },
      {
        filename: "crates/telar-view/src/build/mod.rs",
        additions: 7,
        deletions: 1,
      },
      {
        filename: "crates/telar-view/src/build/show.rs",
        additions: 133,
        deletions: 4,
      },
      {
        filename: "crates/telar-view/src/build/status.rs",
        additions: 424,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/lib.rs",
        additions: 32,
        deletions: 1,
      },
      {
        filename: "crates/telar-view/src/doc/mod.rs",
        additions: 10,
        deletions: 4,
      },
      {
        filename: "crates/telar-view/src/doc/show.rs",
        additions: 22,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/doc/status.rs",
        additions: 230,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/render/lib.rs",
        additions: 74,
        deletions: 3,
      },
      {
        filename: "crates/telar-view/src/render/mod.rs",
        additions: 2,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/src/render/show.rs",
        additions: 98,
        deletions: 6,
      },
      {
        filename: "crates/telar-view/src/render/status.rs",
        additions: 581,
        deletions: 0,
      },
      {
        filename: "crates/telar-view/tests/suite/both_ways.rs",
        additions: 417,
        deletions: 9,
      },
      {
        filename: "docs/design/telar.case.v1.schema.json",
        additions: 25,
        deletions: 0,
      },
      {
        filename: "docs/design/telar.show.v1.schema.json",
        additions: 4,
        deletions: 17,
      },
      {
        filename: "docs/design/telar.show.v2.schema.json",
        additions: 18,
        deletions: 0,
      },
      {
        filename: "docs/design/telar.status.v2.schema.json",
        additions: 227,
        deletions: 0,
      },
      {
        filename: "docs/guides/give-a-seat-a-git-workspace.md",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "docs/guides/write-a-runner.md",
        additions: 3,
        deletions: 2,
      },
      {
        filename: "docs/quickstart/run-an-installation.md",
        additions: 10,
        deletions: 7,
      },
      {
        filename: "docs/reference/actions.md",
        additions: 0,
        deletions: 4,
      },
      {
        filename: "docs/reference/cli.md",
        additions: 47,
        deletions: 44,
      },
      {
        filename: "docs/reference/host.md",
        additions: 2,
        deletions: 8,
      },
      {
        filename: "docs/reference/observers.md",
        additions: 3,
        deletions: 3,
      },
      {
        filename: "packages/telar/tests/guild-conversation.test.ts",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "packages/telar/tests/outside-check.test.ts",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "packages/telar/tests/std-outside-check.test.ts",
        additions: 1,
        deletions: 1,
      },
      {
        filename: "packages/telar/tests/std-protocols.test.ts",
        additions: 2,
        deletions: 2,
      },
      {
        filename: "skills/telar/SKILL.md",
        additions: 12,
        deletions: 12,
      },
    ],
  },
];
