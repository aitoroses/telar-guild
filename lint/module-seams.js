// Oxlint JS plugin enforcing module boundaries for guild.
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const toPosix = (p) => p.split(path.sep).join("/");
const rel = (abs) => toPosix(path.relative(ROOT, abs));

const moduleOf = (p) => {
  const m = /^modules\/([^/]+)(?:\/(.*))?$/.exec(p);
  return m ? { root: "modules", name: m[1], key: `modules/${m[1]}`, rest: m[2] ?? "" } : null;
};

const testsDirOf = (p) => {
  const m = /^(?:(.+)\/)?tests(?:\/|$)/.exec(p);
  return m ? (m[1] ? `${m[1]}/tests` : "tests") : null;
};

const isLib = (mod) => mod !== null && (mod.rest === "lib" || mod.rest.startsWith("lib/"));

const resolveTarget = (filename, source) =>
  source.startsWith(".") ? rel(path.resolve(path.dirname(filename), source)) : null;

const visitImports = (check) => (context) => {
  const from = rel(context.filename);
  const run = (node) => {
    if (!node || node.type !== "Literal" || typeof node.value !== "string") return;
    check(context, node, from, node.value, resolveTarget(context.filename, node.value));
  };
  return {
    ImportDeclaration: (n) => run(n.source),
    ExportNamedDeclaration: (n) => run(n.source),
    ExportAllDeclaration: (n) => run(n.source),
    ImportExpression: (n) => run(n.source),
  };
};

export default {
  meta: { name: "module-seams" },
  rules: {
    "entry-points-only": {
      create: visitImports((context, node, from, source, to) => {
        if (source.startsWith("telar-proto/") && /(?:^|\/)lib(?:\/|$)/.test(source)) {
          context.report({
            node,
            message: `Import telar-proto through its public entry point instead of ${source}`,
          });
          return;
        }
        if (!to) return;
        const target = moduleOf(to);
        if (!isLib(target)) return;
        const owner = moduleOf(from);
        if (!owner || owner.key !== target.key) {
          context.report({
            node,
            message: `Import ${target.key} through its public entry point instead of ${source}`,
          });
        }
      }),
    },
    "tests-through-entry-points": {
      create: visitImports((context, node, from, source, to) => {
        if (!to) return;
        const target = moduleOf(to);
        const owner = moduleOf(from);
        if (
          isLib(target) &&
          owner &&
          owner.key === target.key &&
          (owner.rest === "tests" || owner.rest.startsWith("tests/"))
        ) {
          context.report({
            node,
            message: `Tests in ${owner.key} must import through its public entry point instead of ${source}`,
          });
        }
      }),
    },
    "tests-folder-is-private": {
      create: visitImports((context, node, from, source, to) => {
        if (!to) return;
        const targetDir = testsDirOf(to);
        if (targetDir && testsDirOf(from) !== targetDir) {
          context.report({
            node,
            message: `Cannot import from private tests directory ${targetDir} (${source})`,
          });
        }
      }),
    },
  },
};
