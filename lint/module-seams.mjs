import path from "node:path";
import { fileURLToPath } from "node:url";

const SURFACE_RE = /^index\.ts$/;
const MODULE_RANK = {
  primitives: 0,
  config: 1,
  messages: 2,
  world: 3,
  protocols: 4,
  queries: 5,
  scenarios: 6,
};

const FORBIDDEN_PROCESS_MODULES = new Set([
  "child_process",
  "node:child_process",
  "os",
  "node:os",
  "worker_threads",
  "node:worker_threads",
]);
const TEST_FILE_RE = /\.(?:test|spec)\.[^/]+$/;

function toPosix(filePath) {
  return filePath.split(path.sep).join("/");
}

function classifyPath(relPath) {
  const normalized = relPath.replace(/\/+$/, "");
  const moduleMatch = /^modules\/([^/]+)(?:\/(.*))?$/.exec(normalized);
  if (moduleMatch) {
    const name = moduleMatch[1];
    const rest = moduleMatch[2] ?? "";
    let zone = "internal";
    if (SURFACE_RE.test(rest)) {
      zone = "surface";
    } else if (rest === "lib" || rest.startsWith("lib/")) {
      zone = "lib";
    } else if (rest === "tests" || rest.startsWith("tests/")) {
      zone = "tests";
    }
    return {
      relPath: normalized,
      module: name,
      zone,
      testsRoot: zone === "tests" ? `modules/${name}/tests` : null,
    };
  }
  const testsMatch = /^(?:(.+)\/)?tests(?:\/|$)/.exec(normalized);
  return {
    relPath: normalized,
    module: null,
    zone: testsMatch ? "tests" : "outside",
    testsRoot: testsMatch ? (testsMatch[1] ? `${testsMatch[1]}/tests` : "tests") : null,
  };
}

function resolveImportPath(cwd, filename, specifier) {
  const clean = specifier.replace(/[?#].*$/, "");
  if (clean.startsWith("file://")) {
    try {
      const relTarget = toPosix(path.relative(cwd, fileURLToPath(clean)));
      return relTarget.startsWith("..") ? null : relTarget;
    } catch {
      return null;
    }
  }
  if (clean.startsWith(".") || path.isAbsolute(clean)) {
    const absTarget = path.isAbsolute(clean)
      ? path.resolve(clean)
      : path.resolve(path.dirname(filename), clean);
    const relTarget = toPosix(path.relative(cwd, absTarget));
    return relTarget.startsWith("..") ? null : relTarget;
  }
  if (clean.startsWith("modules/")) {
    const normalized = path.posix.normalize(clean);
    return normalized.startsWith("..") ? null : normalized;
  }
  return null;
}

function checkSpecifier(context, node, fromInfo, specifier, resolved) {
  if (!resolved) {
    return;
  }
  const targetInfo = classifyPath(resolved);

  if (targetInfo.testsRoot !== null && fromInfo.testsRoot !== targetInfo.testsRoot) {
    context.report({
      node,
      message: `Cannot import from private test directory '${targetInfo.testsRoot}' via '${specifier}'.`,
    });
    return;
  }

  if (targetInfo.module === null || targetInfo.zone === "surface") {
    return;
  }

  const sameModule = fromInfo.module === targetInfo.module;
  if (
    sameModule &&
    (fromInfo.zone === "surface" || fromInfo.zone === "lib" || fromInfo.zone === "internal")
  ) {
    return;
  }

  if (sameModule && fromInfo.zone === "tests" && targetInfo.zone === "tests") {
    return;
  }

  context.report({
    node,
    message: `Deep import '${specifier}' into 'modules/${targetInfo.module}' is forbidden; import through 'modules/${targetInfo.module}/index.ts'.`,
  });
}

function createImportRule(check, options) {
  const rejectNonLiteralDynamic = options?.rejectNonLiteralDynamic === true;
  return {
    create(context) {
      const cwd = context.cwd ?? process.cwd();
      const fromRel = toPosix(path.relative(cwd, context.filename));
      const fromInfo = classifyPath(fromRel);

      const inspect = (sourceNode) => {
        if (!sourceNode) {
          return;
        }
        let value = null;
        if (sourceNode.type === "Literal" && typeof sourceNode.value === "string") {
          value = sourceNode.value;
        } else if (
          sourceNode.type === "TemplateLiteral" &&
          sourceNode.expressions.length === 0 &&
          sourceNode.quasis.length === 1
        ) {
          value = sourceNode.quasis[0]?.value?.cooked ?? null;
        }
        if (value === null) {
          return;
        }
        const resolved = resolveImportPath(cwd, context.filename, value);
        check(context, sourceNode, fromInfo, value, resolved);
      };

      return {
        ImportDeclaration(node) {
          inspect(node.source);
        },
        ExportNamedDeclaration(node) {
          inspect(node.source);
        },
        ExportAllDeclaration(node) {
          inspect(node.source);
        },
        ImportExpression(node) {
          if (
            rejectNonLiteralDynamic &&
            (!node.source ||
              node.source.type !== "Literal" ||
              typeof node.source.value !== "string")
          ) {
            context.report({
              node: node.source ?? node,
              message:
                "Dynamic import() source must be a string literal so module seams can be checked.",
            });
            return;
          }
          inspect(node.source);
        },
        TSImportType(node) {
          inspect(node.source ?? node.argument?.literal);
        },
        TSExternalModuleReference(node) {
          inspect(node.expression);
        },
      };
    },
  };
}

function checkDependencyDirection(context, node, fromInfo, specifier, resolved) {
  if (!resolved || fromInfo.module === null) {
    return;
  }
  const targetInfo = classifyPath(resolved);
  if (targetInfo.module === null || fromInfo.module === targetInfo.module) {
    return;
  }
  const fromRank = MODULE_RANK[fromInfo.module];
  const targetRank = MODULE_RANK[targetInfo.module];
  if (fromRank !== undefined && targetRank !== undefined && targetRank > fromRank) {
    context.report({
      node,
      message: `Module '${fromInfo.module}' cannot import from higher-layer module '${targetInfo.module}' via '${specifier}'; allowed direction is primitives <- config <- messages <- protocols <- queries <- scenarios.`,
    });
  }
}

function checkNoProcessOutsideRunner(context, node, fromInfo, specifier) {
  if (fromInfo.module === null || fromInfo.zone === "tests") {
    return;
  }
  if (
    fromInfo.relPath.startsWith("modules/world/runners/") ||
    TEST_FILE_RE.test(fromInfo.relPath)
  ) {
    return;
  }
  const clean = specifier.replace(/[?#].*$/, "");
  if (FORBIDDEN_PROCESS_MODULES.has(clean)) {
    context.report({
      node,
      message: `Process/OS module '${specifier}' is forbidden outside 'modules/world/runners/' and tests.`,
    });
  }
}

export default {
  meta: {
    name: "module-seams",
  },
  rules: {
    "no-deep-import": createImportRule(checkSpecifier, { rejectNonLiteralDynamic: true }),
    "no-reverse-dependency": createImportRule(checkDependencyDirection),
    "no-process-outside-runner": createImportRule(checkNoProcessOutsideRunner),
  },
};
