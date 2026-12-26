import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  acmeConfig,
  acpSeating,
  MANUAL_ROLES,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
  type TelarRun,
} from "./host-harness.ts";
import { parseStatusView } from "./trail-seats.ts";

const project = "storefront";
const repo = "storefront";
const order = { project, title: "Closed run fixture", doneWhen: "Closed", subtraction: "None" };
const AREA = "c-000001";

const must = (res: TelarRun, what: string): TelarRun => {
  if (res.status !== 0) throw new Error(`${what}: ${res.stdout}\n${res.stderr}`);
  return res;
};

export interface ClosedRunsWorld {
  readonly telar: (args: readonly string[], seat?: string) => Promise<TelarRun>;
  readonly chief: string;
  readonly blind: string;
  readonly closed: readonly string[];
  readonly open: string;
  readonly cachePath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly config: string;
  readonly home: string;
  readonly cancelled: string;
}

// One isolated team on the pinned telar. Every run is opened and closed by protocol answers from
// manual seats, so the trail holds only synthetic cases. `directed` Gardens end in the chief's
// report; a blind notifier seat bound to the first run sees only that run. Unless `extras` is false, a Retro and an undirected Garden close on their own, one Retro is
// cancelled and one Garden stays open. The blind seat sees no case.
export async function closeRuns(
  binPath: string,
  checkedRoot: string,
  scratch: string,
  tag: string,
  directed: number,
  extras = true,
): Promise<ClosedRunsWorld> {
  const world = openingWorld(scratch, tag, [order], checkedRoot);
  const xdg = (name: string): string => {
    const dir = path.join(world.root, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const env = {
    ...world.env,
    XDG_CONFIG_HOME: xdg("xdg-config"),
    XDG_DATA_HOME: xdg("xdg-data"),
    XDG_STATE_HOME: xdg("xdg-state"),
  };
  const manual = Object.fromEntries(
    [...Object.keys(MANUAL_ROLES), "area", "retro", "gardener", "investigation-notifier"].map(
      (role) => [role, { manual: true }],
    ),
  );
  writeFileSync(
    path.join(world.config, "telar.config.ts"),
    teamConfigSource({
      ...acmeConfig(world.origin),
      retro: { interviews: false },
      garden: true,
      initialCases: [order],
      seating: acpSeating(world.acp, manual),
    }),
  );
  const cachePath = path.join(env.XDG_STATE_HOME, "telar", "acme", "query-cache.sqlite");
  const telar = (args: readonly string[], seat?: string): Promise<TelarRun> =>
    runTelar(binPath, args, world.config, world.home, {
      ...env,
      ...(seat === undefined ? {} : { TELAR_SEAT: `acme/${seat}` }),
    });
  const answer = async (caseId: string, seat: string, payload: object): Promise<void> => {
    const file = path.join(world.root, `answer-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(file, JSON.stringify(payload), "utf8");
    must(await telar(["answer", caseId, file], seat), `answer ${caseId}`);
  };
  const seats = async (): Promise<ReturnType<typeof parseStatusView>> => {
    must(await telar(["host", "--once"]), "host");
    return parseStatusView(must(await telar(["status", "--json"]), "status"));
  };
  must(await telar(["check"]), "check");
  const chief = seatOf(await seats(), "chief-of-staff");
  let next = 3;
  const start = async (payload: object): Promise<string> => {
    const id = `c-${String(next++).padStart(6, "0")}`;
    await answer(AREA, chief, payload);
    return id;
  };
  const challenge = { _tag: "OpenChallenge", project, repo };
  const closed: string[] = [];
  let blind = chief;
  for (let i = 0; i < directed; i++) {
    const id = await start({ ...challenge, prompt: `Measure import cost ${i}` });
    if (i === 0) {
      const note = path.join(world.root, "note.json");
      const due = { project, repo: "", mode: "retro" };
      const message = { to: "chief-of-staff", kind: "investigation-due", payload: due };
      writeFileSync(note, JSON.stringify(message));
      must(await telar(["send", id, note, "--as", "investigation-notifier"]), "send");
      blind = seatOf(await seats(), "investigation-notifier");
    }
    await answer(id, seatOf(await seats(), "gardener"), { _tag: "Clean", summary: "No change" });
    await answer(id, chief, { _tag: "Report", conclusion: "Measured" });
    closed.push(id);
  }
  if (!extras) {
    must(await telar(["replay"]), "replay");
    return {
      telar,
      chief,
      blind,
      closed,
      open: "",
      cancelled: "",
      cachePath,
      env,
      config: world.config,
      home: world.home,
    };
  }
  const retro = await start({ _tag: "OpenRetro", project });
  await answer(retro, seatOf(await seats(), "retro"), { _tag: "Clean", summary: "No findings" });
  closed.push(retro);
  const general = await start({ _tag: "OpenGarden", project, repo, mode: "garden" });
  await answer(general, seatOf(await seats(), "gardener"), { _tag: "Clean", summary: "Clear" });
  closed.push(general);
  const cancelled = await start({ _tag: "OpenRetro", project });
  await answer(cancelled, chief, { _tag: "Cancel", reason: "Not needed" });
  const open = await start({ ...challenge, prompt: "Still reading" });
  must(await telar(["replay"]), "replay");
  return {
    telar,
    chief,
    blind,
    closed,
    open,
    cancelled,
    cachePath,
    env,
    config: world.config,
    home: world.home,
  };
}
