import { t, type TypeDef } from "telar/spec";

type InvestigationSource = {
  readonly revision: string;
  readonly files: readonly { readonly path: string; readonly line: number }[];
};

// Only the chief requests excerpts. The host checks the commit and each file.
export const investigationSource: TypeDef<InvestigationSource> = t.struct({
  revision: t.string({
    nonEmpty: true,
    audience: "agent",
    description: "Full commit id of the measured revision in this repository",
  }),
  files: t.array(
    t.struct({
      path: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Repository-relative source file",
      }),
      line: t.int({ min: 1, audience: "agent", description: "First line of the relevant excerpt" }),
    }),
    { nonEmpty: true, description: "Up to five source locations, never credentials or logs" },
  ),
});
