import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as docs from "../lint/check-docs.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const expectMsgs = (findings: readonly docs.DocsFinding[], needles: readonly string[]): void => {
  const text = findings.map((f) => `${f.file}:${f.message}`).join("\n");
  for (const n of needles) expect(text).toContain(n);
};

function writeFiles(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

function withFixture(
  overrides: Readonly<Record<string, string>>,
  run: (dir: string) => void,
): void {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "guild-docs-test-"));
  try {
    writeFiles(dir, {
      ".release-please-manifest.json": '{"." : "0.15.0"}\n',
      "release-please-config.json":
        '{"packages":{".":{"extra-files":[{"type":"generic","path":"docs/learn/intro.md"},{"type":"generic","path":"docs/reference/exports.md"}]}}}\n',
      "installation/installation.d.mts":
        "export declare const guild: { readonly config: (x: { readonly name: string }) => string };\nexport declare function helper(): number;\n",
      "README.md":
        "# Repo\n\nSee [docs](docs/README.md) and [intro](docs/learn/intro.md#repeat-1).\n",
      "GLOSSARY.md": '# Glossary\n\n<a id="term"></a>\n\n## Term\n',
      "docs/README.md": "# Docs\n\n- [Intro](learn/intro.md)\n",
      "docs/learn/intro.md": `# Intro\n\nUse [\`guild.config\`](../reference/exports.md#guild) and [\`helper()\`](../reference/exports.md#helper).\nSee [term](../../GLOSSARY.md#term).\n\n## Repeat\n\n## Repeat\n\n<!-- x-release-please-start-version -->\n\`\`\`ts\nimport { guild, helper } from "github:aitoroses/telar-guild@v0.15.0";\nexport const out: string = guild.config({ name: "a" }) + String(helper());\n\`\`\`\n<!-- x-release-please-end -->\n\n\`\`\`sh\necho ok\n\`\`\`\n`,
      "docs/how-to/guide.md":
        "# Guide\n\nRead [Intro](../learn/intro.md) and call [`guild`](../reference/exports.md#guild).\n",
      "docs/reference/exports.md": `# Exports\n\n<!-- x-release-please-start-version -->\n## guild\n\n\`\`\`typescript\nimport { guild } from "github:aitoroses/telar-guild@v0.15.0";\nexport const g = guild;\n\`\`\`\n\nLearn: [Intro](../learn/intro.md).\n\n## helper\n\n\`\`\`ts\nimport { helper } from "github:aitoroses/telar-guild@v0.15.0";\nexport const h: () => number = helper;\n\`\`\`\n\nLearn: [Intro](../learn/intro.md).\n<!-- x-release-please-end -->\n`,
      "docs/reference/other.md": "# Other\n\nLearn: [Intro](../learn/intro.md).\n",
      "docs/redirects.json": '{"pages":{},"anchors":{}}\n',
      ...overrides,
    });
    if (!Object.hasOwn(overrides, "docs/urls.json")) docs.writeUrlManifest(dir);
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function gitCommitAll(dir: string, message: string): void {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "T",
    GIT_AUTHOR_EMAIL: "t@e.invalid",
    GIT_COMMITTER_NAME: "T",
    GIT_COMMITTER_EMAIL: "t@e.invalid",
  };
  const git = (...args: readonly string[]): void => {
    execFileSync("git", [...args], { cwd: dir, env, stdio: "pipe" });
  };
  if (!fs.existsSync(path.join(dir, ".git"))) git("init", "-q");
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
}

describe("lint/check-docs", () => {
  it("passes on a valid fixture and on the repository via CLI", () => {
    withFixture({}, (dir) => {
      expect(docs.checkDocs({ rootDir: dir, docsBase: "" })).toEqual([]);
    });
    const out = execFileSync(process.execPath, ["lint/check-docs.ts", "--check"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(out).toContain("check-docs: ok");
  });

  it("enforces examples, fence tags, tsrs typechecking, and release-pin sync", () => {
    withFixture(
      {
        "docs/learn/intro.md": `# Intro\n\`\`\`\nunlabeled\n\`\`\`\n\`\`\`python\nprint(1)\n\`\`\`\n\`\`\`ts\nimport { guild } from "github:aitoroses/telar-guild@v0.14.0";\nexport const bad: string = guild.config({ wrong: 1 });\n\`\`\`\n`,
        "docs/how-to/guide.md": `# Guide\nRead [Intro](../learn/intro.md).\n<!-- x-release-please-start-version -->\n\`\`\`ts\nimport { guild, helper } from "github:aitoroses/telar-guild@v0.15.0";\nexport const bad: string = guild.config({ name: 123 }) + String(helper());\n\`\`\`\n<!-- x-release-please-end -->\n`,
      },
      (dir) => {
        expectMsgs(docs.checkExamples(dir), [
          "Unlabeled code fence",
          'Unchecked fence language "python"',
          "Pin @v0.14.0 != manifest @v0.15.0",
          "Release pin outside x-release-please markers",
          "release-please-config.json extra-files",
          "TS2307",
          "TS2322",
        ]);
      },
    );
  });

  it("enforces 1-to-1 export coverage with docs/reference/exports.md", () => {
    withFixture(
      {
        "docs/reference/exports.md":
          "# Exports\n## guild\nLearn: [Intro](../learn/intro.md).\n## guild\n## Ghost\n",
      },
      (dir) => {
        expectMsgs(docs.checkCoverage(dir), [
          'Duplicate entry "## guild"',
          '"Ghost" not in',
          'Missing "## helper"',
        ]);
      },
    );
  });

  it("enforces cross-links from Learn, Guides, and Reference", () => {
    withFixture(
      {
        "docs/learn/intro.md": "# Intro\n\nUnlinked `guild.config` and `helper()`.\n",
        "docs/how-to/guide.md": "# Guide\n\nNo learn link and unlinked `guild`.\n",
        "docs/reference/exports.md":
          "# Exports\n\n## guild\n\nNo learn.\n\n## helper\n\nLearn: [Intro](../learn/intro.md).\n",
        "docs/reference/other.md": "# Other\n\nNo learn link.\n",
      },
      (dir) => {
        expectMsgs(docs.checkCrossLinks(dir), [
          "docs/learn/intro.md:`guild.config` must link",
          "docs/learn/intro.md:`helper()` must link",
          "docs/how-to/guide.md:Guide must link to docs/learn/",
          'docs/reference/exports.md:Entry "## guild" must link',
          "docs/reference/other.md:Reference page must link",
        ]);
      },
    );
  });

  it("enforces internal file links and heading anchors", () => {
    withFixture(
      { "README.md": "[missing](docs/nope.md) [bad-anchor](docs/learn/intro.md#missing)\n" },
      (dir) => {
        expectMsgs(docs.checkLinks(dir), [
          'Broken link "docs/nope.md"',
          'Broken anchor "docs/learn/intro.md#missing"',
        ]);
      },
    );
  });

  it("enforces URL manifest parity, redirect targets/loops/aliases, and DOCS_BASE diffs", () => {
    withFixture(
      {
        "docs/urls.json": '{"pages":[],"anchors":[]}\n',
        "docs/redirects.json":
          '{"pages":{"docs/a.md":"docs/b.md","docs/b.md":"docs/a.md","docs/old.md":"docs/gone.md"},"anchors":{"docs/learn/intro.md#old":"docs/learn/intro.md#repeat"}}\n',
      },
      (dir) => {
        expectMsgs(docs.checkRedirects(dir, ""), [
          "out of date",
          "pages redirect loop",
          "Dangling pages redirect",
          'needs <a id="old"></a>',
        ]);
      },
    );

    withFixture({}, (dir) => {
      gitCommitAll(dir, "base");
      fs.rmSync(path.join(dir, "docs/reference/other.md"));
      writeFiles(dir, {
        "docs/learn/intro.md": "# Intro\n\nUse [`guild`](../reference/exports.md#guild).\n",
      });
      docs.writeUrlManifest(dir);
      gitCommitAll(dir, "remove page and anchor");
      expectMsgs(docs.checkRedirects(dir, "HEAD^1"), [
        'Removed page "docs/reference/other.md"',
        'Removed anchor "docs/learn/intro.md#repeat"',
      ]);

      writeFiles(dir, {
        "docs/learn/intro.md":
          '# Intro\n\n<a id="repeat"></a>\n\nUse [`guild`](../reference/exports.md#guild).\n',
        "docs/redirects.json":
          '{"pages":{"docs/reference/other.md":"docs/reference/exports.md"},"anchors":{"docs/reference/other.md#other":"docs/reference/exports.md","docs/learn/intro.md#repeat":"docs/learn/intro.md#intro","docs/learn/intro.md#repeat-1":"docs/learn/intro.md"}}\n',
      });
      docs.writeUrlManifest(dir);
      expect(docs.checkRedirects(dir, "HEAD^1")).toEqual([]);

      gitCommitAll(dir, "add redirects");
      writeFiles(dir, { "docs/redirects.json": '{"pages":{},"anchors":{}}\n' });
      gitCommitAll(dir, "delete redirects");
      expectMsgs(docs.checkRedirects(dir, "HEAD^1"), [
        'Deleted prior pages redirect "docs/reference/other.md"',
        'Deleted prior anchors redirect "docs/learn/intro.md#repeat"',
      ]);
    });
  });
});
