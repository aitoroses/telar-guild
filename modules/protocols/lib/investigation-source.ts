import { t, type TypeDef } from "telar/spec";

type InvestigationSource = {
  readonly revision: string;
  readonly files: readonly { readonly path: string; readonly line: number }[];
};

// The chief fixes the revision. The worker checks every location, whoever picks it.
export const investigationSource: TypeDef<InvestigationSource> = t.struct({
  revision: t.string({
    nonEmpty: true,
    audience: "agent",
    description:
      "Full commit id reachable from a named ref in Garden's repository. After a squash, use the integrated commit with its own measurements.",
  }),
  files: t.array(
    t.struct({
      path: t.string({
        nonEmpty: true,
        audience: "agent",
        description:
          "Repository-relative code or test path. Check worker support before including other files.",
      }),
      line: t.int({ min: 1, audience: "agent", description: "First line of the relevant excerpt" }),
    }),
    {
      description:
        "Use [] to let a catalog worker choose. Otherwise specify one to five locations. Never credentials or logs.",
    },
  ),
});
