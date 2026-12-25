import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as docs from "../lint/check-docs.ts";

type Files = Readonly<Record<string, string>>;
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const expectMsgs = (findings: readonly docs.DocsFinding[], needles: string): void => {
  const text = findings.map((f) => `${f.file}:${f.message}`).join("\n");
  for (const n of needles.split("|")) expect(text).toContain(n);
};
function writeFiles(dir: string, files: Files): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}
function withFixture(overrides: Files, run: (dir: string) => void): void {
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
const withExtra = (extra: string): string =>
  `{"packages":{".":{"extra-files":[{"type":"generic","path":"docs/learn/intro.md"},${extra}]}}}\n`;
function gitCommitAll(dir: string, message: string): void {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...a: readonly string[]): void => {
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", ...a], {
      cwd: dir,
      env,
      stdio: "pipe",
    });
  };
  if (!fs.existsSync(path.join(dir, ".git"))) git("init", "-q");
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
}

describe("lint/check-docs", () => {
  it("passes on a valid fixture and on the repository via CLI", () => {
    withFixture({}, (dir) => expect(docs.checkDocs({ rootDir: dir, docsBase: "" })).toEqual([]));
    const out = execFileSync(process.execPath, ["lint/check-docs.ts", "--check"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(out).toContain("check-docs: ok");
  });

  it("enforces examples, fence tags, unclosed EOF fences, tsrs, and release-pin sync", () => {
    const badIntro = `# Intro\n\`\`\`\nunlabeled\n\`\`\`\n\`\`\`python\nprint(1)\n\`\`\`\n\`\`\`ts\nimport { guild } from "github:aitoroses/telar-guild@v0.14.0";\nexport const bad: string = guild.config({ wrong: 1 });\n\`\`\`\n`;
    const badGuide = `# Guide\nRead [Intro](../learn/intro.md).\n<!-- x-release-please-start-version -->\n\`\`\`ts\nimport { guild, helper } from "github:aitoroses/telar-guild@v0.15.0";\nexport const bad: string = guild.config({ name: 123 }) + String(helper());\n\`\`\`\n<!-- x-release-please-end -->\n`;
    withFixture(
      {
        "README.md": "# Repo\n\n```ts\nconst bad: string = 42;\n",
        "docs/learn/intro.md": badIntro,
        "docs/how-to/guide.md": badGuide,
      },
      (dir) =>
        expectMsgs(
          docs.checkExamples(dir),
          'README.md:Unclosed code fence|README.md:error TS2322|Unlabeled code fence|Unchecked fence language "python"|Pin @v0.14.0 != manifest @v0.15.0|Release pin outside x-release-please markers|release-please-config.json extra-files|TS2307|TS2322',
        ),
    );
  });

  it("refuses release rewrites that reformat an extra-file at another version length", () => {
    const longImport = `import { guild as guildReleasedUnderLongAlias, helper } from "github:aitoroses/telar-guild@v0.15.0";`;
    expect(longImport).toHaveLength(100);
    const exportsDoc = `# Exports\n\n<!-- x-release-please-start-version -->\n\n## guild\n\n\`\`\`ts\n${longImport}\nexport const g = guildReleasedUnderLongAlias;\nexport const h = helper;\n\`\`\`\n\n<!-- x-release-please-end -->\n`;
    withFixture({ "docs/reference/exports.md": exportsDoc }, (dir) =>
      expect(docs.checkReleaseFormat(dir)).toEqual([
        {
          check: "release-format",
          file: "docs/reference/exports.md",
          line: 8,
          message:
            "Release rewrite to v999.999.999 reformats this line; keep version-bearing lines formatted the same at every version length.",
        },
      ]),
    );
    const firstMatch = `export const versions = ["0.15.0", "123.456.789+abcdefghijklmn", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"];`;
    expect(firstMatch).toHaveLength(100);
    const firstMatchDoc = `# Exports\n\n<!-- x-release-please-start-version -->\n\n\`\`\`ts\n${firstMatch}\n\`\`\`\n\n<!-- x-release-please-end -->\n`;
    withFixture({ "docs/reference/exports.md": firstMatchDoc }, (dir) =>
      expect(docs.checkReleaseFormat(dir)).toEqual([
        {
          check: "release-format",
          file: "docs/reference/exports.md",
          line: 6,
          message:
            "Release rewrite to v999.999.999 reformats this line; keep version-bearing lines formatted the same at every version length.",
        },
      ]),
    );
    withFixture({}, (dir) => expect(docs.checkReleaseFormat(dir)).toEqual([]));
    withFixture(
      {
        "release-please-config.json": withExtra(
          '{"type":"json","path":"package.json","jsonpath":"$.version"}',
        ),
        "package.json": '{"name":"fixture","version":"0.15.0","private":true}\n',
      },
      (dir) => expect(docs.checkReleaseFormat(dir)).toEqual([]),
    );
    withFixture(
      {
        "release-please-config.json": withExtra(
          '{"type":"yaml","path":"chart.yaml","jsonpath":"$.version"}',
        ),
        "chart.yaml": "version: 0.15.0\n",
      },
      (dir) =>
        expectMsgs(
          docs.checkReleaseFormat(dir),
          "release-please-config.json:Unsupported extra-file type: chart.yaml",
        ),
    );
    withFixture(
      { "docs/learn/intro.md": "# Intro\n\nv0.15.0 <!-- x-release-please-major -->\n" },
      (dir) =>
        expectMsgs(
          docs.checkReleaseFormat(dir),
          'docs/learn/intro.md:Unsupported release-please marker "x-release-please-major"',
        ),
    );
  });

  it("rewrites versions the way release-please's generic updater does", () => {
    const src = [
      "keep 1.2.3",
      "<!-- x-release-please-start-version -->",
      "pin @v1.0.0-rc.1+build.5 and 0.15.0",
      "inline 0.15.0 and 0.15.0 # x-release-please-version",
      "<!-- x-release-please-end 0.15.0 -->",
      "outside 0.15.0 <!-- x-release-please-end -->",
      "inline 0.15.0-beta.2 # x-release-please-version",
    ].join("\n");
    expect(docs.rewriteRelease(src, "2.0.0").split("\n")).toEqual([
      "keep 1.2.3",
      "<!-- x-release-please-start-version -->",
      "pin @v2.0.0 and 0.15.0",
      "inline 2.0.0 and 0.15.0 # x-release-please-version",
      "<!-- x-release-please-end 2.0.0 -->",
      "outside 0.15.0 <!-- x-release-please-end -->",
      "inline 2.0.0 # x-release-please-version",
    ]);
  });

  it("enforces 1-to-1 export coverage with docs/reference/exports.md", () => {
    const exp = "# Exports\n## guild\nLearn: [Intro](../learn/intro.md).\n## guild\n## Ghost\n";
    withFixture({ "docs/reference/exports.md": exp }, (dir) =>
      expectMsgs(
        docs.checkCoverage(dir),
        'Duplicate entry "## guild"|"Ghost" not in|Missing "## helper"',
      ),
    );
  });

  it("enforces cross-links including rendered reference links and unused definitions", () => {
    withFixture(
      {
        "docs/learn/intro.md": "# Intro\n\nUnlinked `guild.config` and `helper()`.\n",
        "docs/how-to/guide.md": "# Guide\n\nNo learn link and unlinked `guild`.\n",
        "docs/reference/exports.md":
          "# Exports\n\n## guild\n\n[unused]: ../learn/intro.md#intro\n\n## helper\n\nLearn: [Intro](../learn/intro.md).\n",
        "docs/reference/other.md": "# Other\n\nNo learn link.\n",
      },
      (dir) =>
        expectMsgs(
          docs.checkCrossLinks(dir),
          'docs/learn/intro.md:`guild.config` must link|docs/learn/intro.md:`helper()` must link|docs/how-to/guide.md:Guide must link to docs/learn/|docs/reference/exports.md:Entry "## guild" must link|docs/reference/other.md:Reference page must link',
        ),
    );
    const refGuide =
      "# Guide\n\nRead [Intro][i], call [`guild`][g] and [`helper`][].\n\n[i]: ../learn/intro.md\n[g]: ../reference/exports.md#guild\n[`helper`]: ../reference/exports.md#helper\n";
    const refExports =
      "# Exports\n\n## guild\n\nLearn: [Intro][i].\n\n## helper\n\nLearn: [Intro](../learn/intro.md).\n\n[i]: ../learn/intro.md\n";
    withFixture(
      { "docs/how-to/guide.md": refGuide, "docs/reference/exports.md": refExports },
      (dir) => expect(docs.checkCrossLinks(dir)).toEqual([]),
    );
  });

  it("resolves links inside the installed skill without the repository", () => {
    withFixture(
      {
        "skills/guild/SKILL.md":
          "[guide](guide.md#start) [missing](guide.md#later) [web](https://example.org)",
        "skills/guild/guide.md": "# Start\n\n[repo](../../README.md)\n",
      },
      (dir) => {
        const findings = docs.checkLinks(dir);
        expect(findings).toHaveLength(2);
        expectMsgs(findings, 'Broken anchor "guide.md#later"|outside the installed skill');
      },
    );
  });

  it("enforces internal file links, balanced-paren destinations, and Setext headings", () => {
    const badReadme =
      "[missing](docs/nope.md) [bad-anchor](docs/learn/intro.md#missing) [paren](docs/missing(file).md)\n";
    withFixture({ "README.md": badReadme, "docs/missing(file": "truncated\n" }, (dir) =>
      expectMsgs(
        docs.checkLinks(dir),
        'Broken link "docs/nope.md"|Broken anchor "docs/learn/intro.md#missing"|Broken link "docs/missing(file).md"',
      ),
    );
    const okReadme =
      "[paren](docs/missing(file).md) [s1](docs/learn/intro.md#setext-one) [s2](docs/learn/intro.md#setext-two)\n";
    const setext =
      "Setext One\n==========\n\nSetext Two\n----------\n\nUse [`guild`](../reference/exports.md#guild).\n";
    withFixture(
      {
        "README.md": okReadme,
        "docs/missing(file).md": "# Paren\n",
        "docs/learn/intro.md": setext,
      },
      (dir) => {
        expect(docs.checkLinks(dir)).toEqual([]);
        const anchors = docs.generateUrlManifest(dir).anchors;
        expect(anchors).toContain("docs/learn/intro.md#setext-one");
        expect(anchors).toContain("docs/learn/intro.md#setext-two");
      },
    );
  });

  it("enforces URL manifest parity, redirect targets/loops/aliases, and DOCS_BASE diffs", () => {
    const badRedir =
      '{"pages":{"docs/a.md":"docs/b.md","docs/b.md":"docs/a.md","docs/old.md":"docs/gone.md"},"anchors":{"docs/learn/intro.md#old":"docs/learn/intro.md#repeat","docs/learn/intro.md#gone":"docs/learn/intro.md"}}\n';
    withFixture(
      { "docs/urls.json": '{"pages":[],"anchors":[]}\n', "docs/redirects.json": badRedir },
      (dir) =>
        expectMsgs(
          docs.checkRedirects(dir, ""),
          'out of date|pages redirect loop|Dangling pages redirect|needs <a id="old"></a>|needs <a id="gone"></a>',
        ),
    );
    withFixture({}, (dir) => {
      const intro = "docs/learn/intro.md";
      const body = "Use [`guild`](../reference/exports.md#guild).\n";
      gitCommitAll(dir, "base");
      fs.rmSync(path.join(dir, "docs/reference/other.md"));
      writeFiles(dir, { [intro]: `# Intro\n\n${body}` });
      docs.writeUrlManifest(dir);
      gitCommitAll(dir, "remove page and anchor");
      expectMsgs(
        docs.checkRedirects(dir, "HEAD^1"),
        'Removed page "docs/reference/other.md"|Removed anchor "docs/learn/intro.md#repeat"',
      );
      const redir =
        '{"pages":{"docs/reference/other.md":"docs/reference/exports.md"},"anchors":{"docs/reference/other.md#other":"docs/reference/exports.md","docs/learn/intro.md#repeat":"docs/learn/intro.md#intro","docs/learn/intro.md#repeat-1":"docs/learn/intro.md"}}\n';
      writeFiles(dir, {
        [intro]: `# Intro\n\n<a id="repeat"></a>\n\n\`<a id="repeat-1"></a>\`\n\n${body}`,
        "docs/redirects.json": redir,
      });
      docs.writeUrlManifest(dir);
      expectMsgs(docs.checkRedirects(dir, "HEAD^1"), 'needs <a id="repeat-1"></a>');
      writeFiles(dir, {
        [intro]: `# Intro\n\n<a id="repeat"></a><a id="repeat-1"></a>\n\n${body}`,
      });
      docs.writeUrlManifest(dir);
      expect(docs.checkRedirects(dir, "HEAD^1")).toEqual([]);
      gitCommitAll(dir, "add redirects");
      writeFiles(dir, { "docs/redirects.json": '{"pages":{},"anchors":{}}\n' });
      gitCommitAll(dir, "delete redirects");
      expectMsgs(
        docs.checkRedirects(dir, "HEAD^1"),
        'Deleted prior pages redirect "docs/reference/other.md"|Deleted prior anchors redirect "docs/learn/intro.md#repeat"',
      );
    });
  });
});
