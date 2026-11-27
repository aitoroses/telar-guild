// `just viz`: runs scenarios on the real engine and writes one self-contained page to step through them.
// Each step shows who acted, every case's state on its protocol's graph, what op did and who owes what.
import { readFileSync, writeFileSync } from "node:fs";
import { instance } from "@viz-js/viz";
import type { Engine } from "telar-proto/op/engine.ts";
import type { Owed } from "telar-proto/op/trail.ts";
import operator from "../spec/operator.ts";
import { world, type World } from "../scenarios/world.ts";
import { toDot } from "telar-proto/viz/graph.ts";

interface CaseView {
  id: string;
  protocol: string;
  parent: string | null;
  name: string;
  state: string;
  ended: boolean;
  owes: string[];
  seats: string[];
}
interface Frame {
  actor: string;
  text: string;
  focus: string;
  fired: string[]; // `${case} ${from} ${to}`
  log: string[];
  cases: CaseView[];
}
interface Story {
  title: string;
  summary: string;
  frames: Frame[];
}
/** The page's data: each case's fixed facts once, and per step only what changes. */
function pack(s: Story) {
  const cases: Record<string, [string, string | null, string]> = {};
  for (const f of s.frames) for (const c of f.cases) cases[c.id] = [c.protocol, c.parent, c.name];
  return {
    title: s.title,
    summary: s.summary,
    cases,
    frames: s.frames.map((f) => ({
      ...f,
      cases: f.cases.map((c) => [c.id, c.state, c.ended ? 1 : 0, c.owes, c.seats]),
    })),
  };
}

const owedText = (o: Owed) =>
  o.what === "verdict"
    ? `un veredicto: ${o.values.join(" | ")}`
    : o.what === "message"
      ? `${o.contract} (${o.fields.join(", ")})`
      : "una respuesta a ti";

function snapshot(e: Engine): CaseView[] {
  const seats = new Map<string, { case: string; role: string; op: string }>();
  for (const x of e.trail) if (x.kind === "seat") seats.set(x.seat, { case: x.case, role: x.role, op: x.op });
  return e.trail.flatMap((x) => {
    if (x.kind !== "opened") return [];
    const data = x.data as Record<string, unknown>;
    const name =
      x.protocol === "delivery"
        ? `${String(data.key)} · ${String(data.title)}`
        : x.protocol === "reading"
          ? `lectura del ${String(x.for)}`
          : x.protocol === "plan"
            ? `plan de ${String(data.spec)}`
            : `lane de ${String(data.repo)}`;
    const state = e.stateOf(x.case);
    const p = operator.protocols.find((q) => q.name === x.protocol)!;
    const cancelled = e.trail.some((y) => y.kind === "cancelled" && y.case === x.case);
    const ended = cancelled || p.final.includes(state);
    const owes = ended
      ? []
      : [...e.owed(x.case)].map(([role, o]) => `${role === "user" ? "tú" : role} debe ${owedText(o)}`);
    const here = [...seats.values()].filter((s) => s.case === x.case && s.op !== "close");
    return [
      {
        id: x.case,
        protocol: x.protocol,
        parent: x.parent,
        name,
        state: cancelled ? "cancelled" : state,
        ended,
        owes,
        seats: here.map((s) => `${s.role}: ${s.op === "park" ? "aparcado" : "despierto"}`),
      },
    ];
  });
}

/** Records one move: who acts, what they do, and what follows from it. */
function recorder(t: World) {
  const frames: Frame[] = [];
  return {
    frames,
    move(actor: string, text: string, at: string, act: () => unknown) {
      const from = t.e.log.length;
      const result = act() as { ok?: boolean; reason?: string } | undefined;
      if (result && result.ok === false) throw new Error(`${text}: ${result.reason}`);
      const log = t.e.log.slice(from);
      const fired = log.flatMap((l) => {
        const m = /^op\s+(\S+): (\S+) → (\S+)$/.exec(l);
        return m ? [`${m[1]} ${m[2]} ${m[3]}`] : [];
      });
      const moved = fired.map((f) => f.split(" ")[0]!).filter((id) => !id.startsWith("r-"));
      frames.push({ actor, text, focus: moved.at(-1) ?? at, fired, log, cases: snapshot(t.e) });
    },
  };
}

function readings(t: World, change: string) {
  return t.children(change, "reading").slice(-3);
}
function readOne(t: World, r: ReturnType<typeof recorder>, reading: string, verdict: string) {
  const opened = t.e.trail.find((x) => x.kind === "opened" && x.case === reading);
  const role = opened && opened.kind === "opened" ? opened.for! : "";
  r.move(role, `El ${role} lee el resultado a ciegas y da «${verdict}»`, reading, () =>
    t.answer(role, reading, { verdict, notes: `notes/${reading}.md` }),
  );
}

function planStory(): Story {
  const t = world();
  const r = recorder(t);
  t.w.specs.set("specs/x.md", {
    tickets: [
      { key: "T1", title: "parser", branch: "feat/t1", blockedBy: [] },
      { key: "T2", title: "cli", branch: "feat/t2", blockedBy: ["T1"] },
    ],
    decisions: ["D1"],
  });
  let lane = "";
  r.move("tú", "Abres una lane para aitoroses/op", "", () => {
    lane = t.e.open("lane", { repo: "aitoroses/op" });
  });
  r.frames.at(-1)!.focus = lane;
  r.move("tú", "Le escribes al lead: «ejecuta la spec x»", lane, () => t.e.user(lane, { say: "ejecuta la spec x" }));
  r.move("lead", "El lead responde abriendo un plan con la spec", lane, () =>
    t.answer("lead", lane, { kind: "open", protocol: "plan", data: { spec: "specs/x.md" } }),
  );
  const plan = t.lastChild(lane, "plan");
  r.move("architect", "El architect revisa los tickets y da «keep»", plan, () =>
    t.answer("architect", plan, { verdict: "keep" }),
  );
  const [d1, d2] = t.children(plan, "delivery") as [string, string];
  change(t, r, d1, "T1", true);
  change(t, r, d2, "T2", false);
  return {
    title: "Un plan de dos tickets",
    summary:
      "Le pides al lead que ejecute una spec con dos tickets; T2 depende de T1. T1 tiene una ronda de findings del reviewer.",
    frames: r.frames,
  };
}

function change(t: World, r: ReturnType<typeof recorder>, d: string, key: string, findings: boolean) {
  r.move("architect", `El architect revisa el diseño de ${key} y da «keep»`, d, () =>
    t.answer("architect", d, { verdict: "keep" }),
  );
  r.move("builder", `El builder entrega ${key}: head ${key.toLowerCase()}-a`, d, () =>
    t.answer("builder", d, { head: `${key.toLowerCase()}-a`, title: key }),
  );
  if (findings) {
    const [a, v, w] = readings(t, d) as [string, string, string];
    readOne(t, r, a, "keep");
    readOne(t, r, v, "proved");
    readOne(t, r, w, "findings");
    r.move("builder", `Un builder nuevo corrige los findings y entrega ${key}: head ${key.toLowerCase()}-b`, d, () =>
      t.answer("builder", d, { head: `${key.toLowerCase()}-b`, title: key }),
    );
  }
  const [a, v, w] = readings(t, d) as [string, string, string];
  readOne(t, r, a, "keep");
  readOne(t, r, v, "proved");
  readOne(t, r, w, "ready");
  const { pr, head, repo } = t.e.dataOf(d) as { pr: number; head: string; repo: string };
  r.move("github", `El CI pasa en verde en el head ${head} del PR ${pr}`, d, () =>
    t.e.observe("github.pr.green", { pr, head }, true),
  );
  r.move("producción", `El cambio ${head} se ve en producción`, d, () =>
    t.e.observe("lane.seen-in-production", { repo, head }, true),
  );
}

function limitStory(): Story {
  const t = world();
  const r = recorder(t);
  t.w.specs.set("specs/y.md", {
    tickets: [{ key: "T1", title: "parser", branch: "feat/t1", blockedBy: [] }],
    decisions: [],
  });
  const lane = t.e.open("lane", { repo: "aitoroses/op" });
  t.e.user(lane, { say: "ejecuta la spec y" });
  t.answer("lead", lane, { kind: "open", protocol: "plan", data: { spec: "specs/y.md" } });
  const plan = t.lastChild(lane, "plan");
  t.answer("architect", plan, { verdict: "keep" });
  const d = t.children(plan, "delivery")[0]!;
  r.move("architect", "El architect revisa el diseño de T1 y da «keep»", d, () =>
    t.answer("architect", d, { verdict: "keep" }),
  );
  for (const round of [1, 2, 3]) {
    r.move("builder", `Ronda ${round}: el builder entrega T1`, d, () =>
      t.answer("builder", d, { head: `t1-${round}`, title: "T1" }),
    );
    const [a, v, w] = readings(t, d) as [string, string, string];
    readOne(t, r, a, "keep");
    readOne(t, r, v, "proved");
    readOne(t, r, w, "findings");
  }
  r.move("lead", "En el límite de rondas decide el lead: «cancel»", d, () =>
    t.answer("lead", lane, { verdict: "cancel" }, d),
  );
  return {
    title: "Límite de rondas",
    summary:
      "Un ticket que el reviewer rechaza tres veces. Tras dos vueltas a build, decide el lead; cancela y op deshace lo hecho.",
    frames: r.frames,
  };
}

const viz = await instance();
const graphs = Object.fromEntries(
  operator.protocols.map((p) => [
    p.name,
    viz
      .renderString(toDot(p), { format: "svg" })
      .replace(/^[\s\S]*?(<svg)/, "$1")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/>\s+</g, "><"),
  ]),
);
const stories = [planStory(), limitStory()];
const template = readFileSync(new URL("./story.html", import.meta.url), "utf8");
const page = template
  .replace(
    "<!--GRAPHS-->",
    Object.entries(graphs)
      .map(([n, svg]) => `<div class="graph" data-protocol="${n}" hidden>${svg}</div>`)
      .join("\n"),
  )
  .replace(/\/\*DATA\*\/\s*null/, () => JSON.stringify(stories.map(pack)).replaceAll("</", "<\\/"));
const out = process.argv[2] ?? "story.html";
writeFileSync(out, page);
console.log(`${out}: ${stories.map((s) => `${s.title} (${s.frames.length} steps)`).join(", ")}; ${page.length} bytes`);
