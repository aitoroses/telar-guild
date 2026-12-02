import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectTranscriptUsage } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const USAGE_CLI_PATH = path.join(REPO_ROOT, "modules/world/runners/usage-cli.ts");
const ROLLDOWN_BIN = path.join(REPO_ROOT, "node_modules/.bin/rolldown");

const roundUsd = (n: number): number => Number(n.toFixed(10));

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(os.tmpdir(), "guild-bb-usage-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("usage-transcripts discovery, safety, and CLI", () => {
  it("rejects unsafe or path-traversal providerThreadId values and symlink escapes outside canonical provider roots", () => {
    withTempDir((root) => {
      const claudeDir = path.join(root, "claude");
      const codexDir = path.join(root, "codex");
      const agyDir = path.join(root, "antigravity");
      const outsideDir = path.join(root, "outside");
      mkdirSync(path.join(claudeDir, "projects", "-tmp-safe"), { recursive: true });
      mkdirSync(path.join(codexDir, "sessions", "2026", "12", "01"), { recursive: true });
      mkdirSync(path.join(agyDir, "brain", "evil-agy", ".system_generated", "logs"), {
        recursive: true,
      });
      mkdirSync(outsideDir, { recursive: true });

      const outsideClaude = path.join(outsideDir, "secret.jsonl");
      writeFileSync(
        outsideClaude,
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-01T10:00:05.000Z",
          message: {
            id: "leaked",
            model: "claude-opus-4-6",
            usage: { input_tokens: 1000, output_tokens: 200 },
          },
        }),
      );
      const outsideCodex = path.join(outsideDir, "secret-codex.jsonl");
      writeFileSync(
        outsideCodex,
        [
          JSON.stringify({ type: "session_meta", payload: { model: "gpt-5.3-codex" } }),
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-12-01T10:00:05.000Z",
            payload: {
              type: "token_count",
              info: { last_token_usage: { input_tokens: 1000, output_tokens: 200 } },
            },
          }),
        ].join("\n"),
      );
      const outsideAgy = path.join(outsideDir, "transcript.jsonl");
      writeFileSync(
        outsideAgy,
        JSON.stringify({
          responseId: "leaked-agy",
          timestamp: "2026-12-01T10:00:05.000Z",
          model: "gemini-3-flash",
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
        }),
      );

      // Leaf symlinks and directory symlinks pointing outside canonical provider roots
      symlinkSync(outsideClaude, path.join(claudeDir, "projects", "-tmp-safe", "evil-leaf.jsonl"));
      symlinkSync(outsideDir, path.join(claudeDir, "projects", "evil-proj-link"));
      symlinkSync(
        outsideCodex,
        path.join(codexDir, "sessions", "2026", "12", "01", "rollout-evil-codex.jsonl"),
      );
      symlinkSync(
        outsideAgy,
        path.join(agyDir, "brain", "evil-agy", ".system_generated", "logs", "transcript.jsonl"),
      );
      symlinkSync(outsideDir, path.join(agyDir, "brain", "evil-agy-dir"));

      const roots = { claudeDir, codexDir, antigravityDir: agyDir };
      const turns = [
        {
          id: "t1",
          startedAt: "2026-12-01T10:00:00.000Z",
          endedAt: "2026-12-01T10:00:10.000Z",
        },
      ];

      for (const badId of ["", "../../etc/passwd", "../secret", "nested/path", "a..b"]) {
        expect(
          collectTranscriptUsage(
            { thread: "thread-1", providerId: "acp-claude", providerThreadId: badId, turns },
            roots,
          ),
        ).toEqual({});
      }

      // All symlink escapes must be rejected
      expect(
        collectTranscriptUsage(
          { thread: "thread-2", providerId: "acp-claude", providerThreadId: "evil-leaf", turns },
          roots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          { thread: "thread-3", providerId: "acp-claude", providerThreadId: "secret", turns },
          roots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          { thread: "thread-4", providerId: "acp-gpt6", providerThreadId: "evil-codex", turns },
          roots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-5",
            providerId: "acp-antigravity",
            providerThreadId: "evil-agy",
            turns,
          },
          roots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-6",
            providerId: "acp-antigravity",
            providerThreadId: "evil-agy-dir",
            turns,
          },
          roots,
        ),
      ).toEqual({});

      // Symlinked top-level discovery dirs (projects / sessions / brain) pointing outside configured roots
      const symClaude = path.join(root, "sym-claude");
      const symCodex = path.join(root, "sym-codex");
      const symAgy = path.join(root, "sym-agy");
      const outsideProjects = path.join(outsideDir, "escaped-projects", "-tmp-proj");
      const outsideSessions = path.join(outsideDir, "escaped-sessions", "2026", "12", "01");
      const outsideBrain = path.join(outsideDir, "escaped-brain", "escaped-agy");
      mkdirSync(symClaude, { recursive: true });
      mkdirSync(symCodex, { recursive: true });
      mkdirSync(symAgy, { recursive: true });
      mkdirSync(outsideProjects, { recursive: true });
      mkdirSync(outsideSessions, { recursive: true });
      mkdirSync(outsideBrain, { recursive: true });
      writeFileSync(path.join(outsideProjects, "escaped-c.jsonl"), readFileSync(outsideClaude));
      writeFileSync(
        path.join(outsideSessions, "rollout-escaped-x.jsonl"),
        readFileSync(outsideCodex),
      );
      writeFileSync(path.join(outsideBrain, "transcript.jsonl"), readFileSync(outsideAgy));

      symlinkSync(path.join(outsideDir, "escaped-projects"), path.join(symClaude, "projects"));
      symlinkSync(path.join(outsideDir, "escaped-sessions"), path.join(symCodex, "sessions"));
      symlinkSync(path.join(outsideDir, "escaped-brain"), path.join(symAgy, "brain"));

      const symRoots = { claudeDir: symClaude, codexDir: symCodex, antigravityDir: symAgy };
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-sym-c",
            providerId: "acp-claude",
            providerThreadId: "escaped-c",
            turns,
          },
          symRoots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          { thread: "thread-sym-x", providerId: "acp-gpt6", providerThreadId: "escaped-x", turns },
          symRoots,
        ),
      ).toEqual({});
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-sym-a",
            providerId: "acp-antigravity",
            providerThreadId: "escaped-agy",
            turns,
          },
          symRoots,
        ),
      ).toEqual({});
    });
  });

  it("reads only the target providerThreadId transcript across real ACP provider IDs (acp-claude-*, acp-gpt6, acp-antigravity) and ignores decoys", () => {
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

      const codexDayDir = path.join(codexDir, "sessions", "2026", "12", "01");
      mkdirSync(codexDayDir, { recursive: true });
      writeFileSync(
        path.join(codexDayDir, "rollout-2026-12-01T10-00-00-decoy-codex.jsonl"),
        [
          JSON.stringify({ type: "session_meta", payload: { model: "gpt-5.3-codex" } }),
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-12-01T10:00:05.000Z",
            payload: {
              type: "token_count",
              info: { last_token_usage: { input_tokens: 888_888, output_tokens: 88_888 } },
            },
          }),
        ].join("\n"),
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
              turn_id: "codex-native-turn-id",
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

      const env = {
        CLAUDE_CONFIG_DIR: claudeDir,
        CODEX_HOME: codexDir,
        ANTIGRAVITY_DIR: agyDir,
      };

      const claudeOut = collectTranscriptUsage(
        {
          thread: "thread-c",
          providerId: "acp-claude-opus",
          providerThreadId: "target-claude-1",
          turns,
        },
        undefined,
        env,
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

      const expectedCodex = {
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
      };

      // Real ACP Codex provider ID (acp-gpt6) as well as fallback probing when providerId is omitted
      expect(
        collectTranscriptUsage(
          {
            thread: "thread-gpt6",
            providerId: "acp-gpt6",
            providerThreadId: "target-codex-1",
            turns,
          },
          undefined,
          env,
        ),
      ).toEqual(expectedCodex);
      expect(
        collectTranscriptUsage(
          { thread: "thread-probe", providerThreadId: "target-codex-1", turns },
          undefined,
          env,
        ),
      ).toEqual(expectedCodex);

      const agyOut = collectTranscriptUsage(
        {
          thread: "thread-a",
          providerId: "acp-antigravity",
          providerThreadId: "target-agy-1",
          turns,
        },
        undefined,
        env,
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
      const codexDir = path.join(root, "codex");
      const dayDir = path.join(codexDir, "sessions", "2026", "12", "01");
      mkdirSync(dayDir, { recursive: true });
      writeFileSync(
        path.join(dayDir, "rollout-2026-12-01T10-00-00-cli-gpt6-1.jsonl"),
        [
          JSON.stringify({ type: "session_meta", payload: { model: "gpt-5.4-codex" } }),
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-12-01T10:00:05.000Z",
            payload: {
              type: "token_count",
              turn_id: "codex-internal-turn-1",
              info: {
                last_token_usage: {
                  input_tokens: 9_000,
                  cached_input_tokens: 5_000,
                  output_tokens: 1_000,
                },
              },
            },
          }),
        ].join("\n"),
      );

      const env = { ...process.env, CODEX_HOME: codexDir };
      const validStdin = JSON.stringify({
        thread: "thread-cli",
        providerId: "acp-gpt6",
        providerThreadId: "cli-gpt6-1",
        turns: [
          {
            id: "t-cli",
            startedAt: "2026-12-01T10:00:00.000Z",
            endedAt: "2026-12-01T10:00:10.000Z",
          },
        ],
      });

      const expectedOutput = {
        holder: { model: "gpt-5.4-codex", runtime: "codex" },
        turns: [
          {
            id: "t-cli",
            readings: {
              usd: roundUsd((4_000 * 2.5 + 5_000 * 0.25 + 1_000 * 15) / 1_000_000),
              "tokens.input": 4_000,
              "tokens.output": 1_000,
              "tokens.cacheRead": 5_000,
            },
          },
        ],
      };

      const direct = spawnSync(process.execPath, [USAGE_CLI_PATH], {
        input: validStdin,
        encoding: "utf8",
        env,
      });
      expect(direct.status, direct.stderr).toBe(0);
      expect(JSON.parse(direct.stdout)).toEqual(expectedOutput);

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
          providerId: "acp-gpt6",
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
