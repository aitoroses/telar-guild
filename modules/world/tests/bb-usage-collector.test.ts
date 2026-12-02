import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  collectTranscriptUsage,
  findTranscriptFile,
  isSafeProviderThreadId,
  resolveTranscriptProvider,
  resolveTranscriptRoots,
  roundUsd,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const USAGE_CLI_PATH = path.join(REPO_ROOT, "modules/world/runners/usage-cli.ts");
const ROLLDOWN_BIN = path.join(REPO_ROOT, "node_modules/.bin/rolldown");

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(os.tmpdir(), "guild-bb-usage-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("usage-transcripts discovery, safety, and CLI", () => {
  it("maps providerId strings and rejects unsafe or path-traversal providerThreadId values", () => {
    expect(resolveTranscriptProvider("acp-claude")).toBe("claude");
    expect(resolveTranscriptProvider("claude-code")).toBe("claude");
    expect(resolveTranscriptProvider("acp-codex")).toBe("codex");
    expect(resolveTranscriptProvider("openai-codex")).toBe("codex");
    expect(resolveTranscriptProvider("acp-antigravity")).toBe("antigravity");
    expect(resolveTranscriptProvider("unknown-provider")).toBeUndefined();

    expect(isSafeProviderThreadId("sess-123_abc.45:6")).toBe(true);
    expect(isSafeProviderThreadId("")).toBe(false);
    expect(isSafeProviderThreadId("../../etc/passwd")).toBe(false);
    expect(isSafeProviderThreadId("../secret")).toBe(false);
    expect(isSafeProviderThreadId("nested/path")).toBe(false);
    expect(isSafeProviderThreadId("a..b")).toBe(false);

    withTempDir((root) => {
      const roots = { claudeDir: root, codexDir: root, antigravityDir: root };
      expect(findTranscriptFile("claude", "../../etc/passwd", roots)).toBeUndefined();
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-1",
            providerId: "acp-claude",
            providerThreadId: "../escape",
            turns: [
              {
                id: "t1",
                startedAt: "2026-12-01T10:00:00.000Z",
                endedAt: "2026-12-01T10:00:10.000Z",
              },
            ],
          },
          roots,
        ),
      ).toEqual({});
    });
  });

  it("resolves transcript roots from explicit overrides, env vars, and homeDir without hardcoding personal paths", () => {
    const fakeHome = path.join(os.tmpdir(), "neutral-home");
    expect(resolveTranscriptRoots(undefined, {}, fakeHome)).toEqual({
      claudeDir: path.join(fakeHome, ".claude"),
      codexDir: path.join(fakeHome, ".codex"),
      antigravityDirs: [
        path.join(fakeHome, ".gemini", "antigravity-cli"),
        path.join(fakeHome, ".gemini", "antigravity"),
      ],
    });
    expect(
      resolveTranscriptRoots(
        undefined,
        {
          CLAUDE_CONFIG_DIR: "/tmp/env-claude",
          CODEX_HOME: "/tmp/env-codex",
          ANTIGRAVITY_DIR: "/tmp/env-agy",
        },
        fakeHome,
      ),
    ).toEqual({
      claudeDir: "/tmp/env-claude",
      codexDir: "/tmp/env-codex",
      antigravityDirs: ["/tmp/env-agy"],
    });
  });

  it("reads only the target providerThreadId transcript across Claude, Codex, and Antigravity and ignores decoys", () => {
    withTempDir((root) => {
      const claudeDir = path.join(root, "claude");
      const codexDir = path.join(root, "codex");
      const agyDir = path.join(root, "antigravity");
      const turns = [
        {
          id: "t1",
          startedAt: "2026-12-01T10:00:00.000Z",
          endedAt: "2026-12-01T10:00:20.000Z",
        },
      ];

      // Claude target + decoy in sibling project dir
      const claudeProjA = path.join(claudeDir, "projects", "-tmp-proj-a");
      const claudeProjB = path.join(claudeDir, "projects", "-tmp-proj-b");
      mkdirSync(claudeProjA, { recursive: true });
      mkdirSync(claudeProjB, { recursive: true });
      writeFileSync(
        path.join(claudeProjA, "decoy-thread.jsonl"),
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-01T10:00:05.000Z",
          message: {
            id: "decoy_msg",
            model: "claude-opus-4-6",
            usage: { input_tokens: 999_999, output_tokens: 99_999 },
          },
        }),
      );
      writeFileSync(
        path.join(claudeProjB, "target-claude-1.jsonl"),
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-01T10:00:05.000Z",
          message: {
            id: "real_msg",
            model: "claude-opus-4-6",
            usage: { input_tokens: 2_000, output_tokens: 500, cache_read_input_tokens: 10_000 },
          },
        }),
      );

      // Codex target in YYYY/MM/DD folder + decoy
      const codexDayDir = path.join(codexDir, "sessions", "2026", "12", "01");
      mkdirSync(codexDayDir, { recursive: true });
      writeFileSync(
        path.join(codexDayDir, "rollout-2026-12-01T10-00-00-decoy-codex.jsonl"),
        JSON.stringify({
          type: "session_meta",
          payload: { model: "gpt-5.3-codex" },
        }) +
          "\n" +
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-12-01T10:00:05.000Z",
            payload: {
              type: "token_count",
              info: { last_token_usage: { input_tokens: 888_888, output_tokens: 88_888 } },
            },
          }),
      );
      writeFileSync(
        path.join(codexDayDir, "rollout-2026-12-01T10-00-00-target-codex-1.jsonl"),
        [
          JSON.stringify({ type: "session_meta", payload: { model: "gpt-5.3-codex" } }),
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-12-01T10:00:10.000Z",
            payload: {
              type: "token_count",
              info: {
                last_token_usage: {
                  input_tokens: 10_000,
                  cached_input_tokens: 6_000,
                  output_tokens: 1_000,
                },
              },
            },
          }),
        ].join("\n"),
      );

      // Antigravity target + decoy
      const agyTargetDir = path.join(agyDir, "brain", "target-agy-1", ".system_generated", "logs");
      const agyDecoyDir = path.join(agyDir, "brain", "decoy-agy", ".system_generated", "logs");
      mkdirSync(agyTargetDir, { recursive: true });
      mkdirSync(agyDecoyDir, { recursive: true });
      writeFileSync(
        path.join(agyDecoyDir, "transcript.jsonl"),
        JSON.stringify({
          timestamp: "2026-12-01T10:00:05.000Z",
          model: "gemini-2.5-pro",
          usageMetadata: { promptTokenCount: 777_777, candidatesTokenCount: 77_777 },
        }),
      );
      writeFileSync(
        path.join(agyTargetDir, "transcript.jsonl"),
        JSON.stringify({
          responseId: "r-agy-1",
          timestamp: "2026-12-01T10:00:12.000Z",
          model: "gemini-3-flash",
          usageMetadata: {
            promptTokenCount: 8_000,
            cachedContentTokenCount: 2_000,
            candidatesTokenCount: 600,
            thoughtsTokenCount: 400,
          },
        }),
      );

      const roots = { claudeDir, codexDir, antigravityDir: agyDir };

      const claudeOut = collectTranscriptUsage(
        {
          thread: "thread-c",
          providerId: "acp-claude",
          providerThreadId: "target-claude-1",
          turns,
        },
        roots,
      );
      expect(claudeOut).toEqual({
        holder: { model: "claude-opus-4-6", runtime: "claude-code" },
        turns: [
          {
            id: "t1",
            readings: {
              usd: roundUsd((2_000 * 5 + 500 * 25 + 10_000 * 0.5) / 1_000_000),
              "tokens.input": 2_000,
              "tokens.output": 500,
              "tokens.cacheRead": 10_000,
            },
          },
        ],
      });

      const codexOut = collectTranscriptUsage(
        { thread: "thread-x", providerId: "acp-codex", providerThreadId: "target-codex-1", turns },
        roots,
      );
      expect(codexOut).toEqual({
        holder: { model: "gpt-5.3-codex", runtime: "codex" },
        turns: [
          {
            id: "t1",
            readings: {
              usd: roundUsd((4_000 * 1.75 + 6_000 * 0.175 + 1_000 * 14) / 1_000_000),
              "tokens.input": 4_000,
              "tokens.output": 1_000,
              "tokens.cacheRead": 6_000,
            },
          },
        ],
      });

      const agyOut = collectTranscriptUsage(
        {
          thread: "thread-a",
          providerId: "acp-antigravity",
          providerThreadId: "target-agy-1",
          turns,
        },
        roots,
      );
      expect(agyOut).toEqual({
        holder: { model: "gemini-3-flash", runtime: "antigravity" },
        turns: [
          {
            id: "t1",
            readings: {
              usd: roundUsd((6_000 * 0.5 + 2_000 * 0.05 + 1_000 * 3) / 1_000_000),
              "tokens.input": 6_000,
              "tokens.output": 1_000,
              "tokens.cacheRead": 2_000,
            },
          },
        ],
      });
    });
  });

  it("runs usage-cli.ts via node and executes cleanly as a standalone zero-dependency rolldown bundle", () => {
    withTempDir((root) => {
      const claudeDir = path.join(root, "claude");
      const projDir = path.join(claudeDir, "projects", "-tmp-cli-test");
      mkdirSync(projDir, { recursive: true });
      writeFileSync(
        path.join(projDir, "cli-sess-1.jsonl"),
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-01T10:00:05.000Z",
          message: {
            id: "m-cli-1",
            model: "claude-haiku-4-5",
            usage: { input_tokens: 4_000, output_tokens: 1_000, cache_read_input_tokens: 5_000 },
          },
        }),
      );

      const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir };
      const validStdin = JSON.stringify({
        thread: "thread-cli",
        providerId: "acp-claude",
        providerThreadId: "cli-sess-1",
        turns: [
          {
            id: "t-cli",
            startedAt: "2026-12-01T10:00:00.000Z",
            endedAt: "2026-12-01T10:00:10.000Z",
          },
        ],
      });

      const expectedOutput = {
        holder: { model: "claude-haiku-4-5", runtime: "claude-code" },
        turns: [
          {
            id: "t-cli",
            readings: {
              usd: roundUsd((4_000 * 1 + 1_000 * 5 + 5_000 * 0.1) / 1_000_000),
              "tokens.input": 4_000,
              "tokens.output": 1_000,
              "tokens.cacheRead": 5_000,
            },
          },
        ],
      };

      // Direct node execution of usage-cli.ts
      const direct = spawnSync(process.execPath, [USAGE_CLI_PATH], {
        input: validStdin,
        encoding: "utf8",
        env,
      });
      expect(direct.status, direct.stderr).toBe(0);
      expect(JSON.parse(direct.stdout)).toEqual(expectedOutput);

      // Fail-soft on invalid JSON stdin and missing transcript
      const badJson = spawnSync(process.execPath, [USAGE_CLI_PATH], {
        input: "not-json",
        encoding: "utf8",
        env,
      });
      expect(badJson.status).toBe(0);
      expect(JSON.parse(badJson.stdout)).toEqual({});

      const missing = spawnSync(process.execPath, [USAGE_CLI_PATH], {
        input: JSON.stringify({
          thread: "thread-missing",
          providerId: "acp-claude",
          providerThreadId: "does-not-exist",
          turns: [
            {
              id: "t1",
              startedAt: "2026-12-01T10:00:00.000Z",
              endedAt: "2026-12-01T10:00:10.000Z",
            },
          ],
        }),
        encoding: "utf8",
        env,
      });
      expect(missing.status).toBe(0);
      expect(JSON.parse(missing.stdout)).toEqual({});

      // Standalone zero-dependency rolldown bundle
      const bundlePath = path.join(root, "guild-bb-usage.mjs");
      const build = spawnSync(
        ROLLDOWN_BIN,
        [
          USAGE_CLI_PATH,
          "--file",
          bundlePath,
          "--format",
          "esm",
          "--platform",
          "node",
          "--banner",
          "#!/usr/bin/env node",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      expect(build.status, build.stderr).toBe(0);
      chmodSync(bundlePath, 0o755);

      const bundleSource = readFileSync(bundlePath, "utf8");
      expect(bundleSource.startsWith("#!/usr/bin/env node\n")).toBe(true);
      const importMatches = Array.from(bundleSource.matchAll(/from\s+["']([^"']+)["']/g)).map(
        (m) => m[1],
      );
      expect(importMatches.length).toBeGreaterThan(0);
      for (const spec of importMatches) {
        expect(spec?.startsWith("node:")).toBe(true);
      }

      const bundledRun = spawnSync(bundlePath, [], {
        input: validStdin,
        encoding: "utf8",
        env,
      });
      expect(bundledRun.status, bundledRun.stderr).toBe(0);
      expect(JSON.parse(bundledRun.stdout)).toEqual(expectedOutput);
    });
  });
});
