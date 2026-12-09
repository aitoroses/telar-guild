import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type TrailSeatBinding =
  | { readonly kind: "case"; readonly caseId: string }
  | { readonly kind: "ancestor"; readonly protocol: string; readonly caseId: string }
  | { readonly kind: "field"; readonly field: string; readonly value: string }
  | { readonly kind: "all" };

export interface TrailSeat {
  readonly seat: string;
  readonly role: string;
}

export interface TrailUnread {
  readonly seat: string;
  readonly messages: readonly { readonly case: string; readonly message: string }[];
}

export interface TrailSeatsState {
  readonly seats: readonly TrailSeat[];
  readonly closedSeats: readonly TrailSeat[];
  readonly endedSeats: readonly TrailSeat[];
  readonly holders: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly unreadSeats: readonly TrailUnread[];
}

export interface HostStatusView extends TrailSeatsState {
  readonly unseatedDebts: readonly { readonly case: string; readonly role: string }[];
}

export interface StatusRunInput {
  readonly stdout: string;
  readonly home: string;
  readonly env?: Readonly<Record<string, string>>;
}

function isJsonRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBinding(raw: unknown): TrailSeatBinding | undefined {
  if (!isJsonRecord(raw)) return undefined;
  const kind = raw["kind"];
  if (kind === "case" && typeof raw["case_id"] === "string") {
    return { kind: "case", caseId: raw["case_id"] };
  }
  if (
    kind === "ancestor" &&
    typeof raw["protocol"] === "string" &&
    typeof raw["case_id"] === "string"
  ) {
    return { kind: "ancestor", protocol: raw["protocol"], caseId: raw["case_id"] };
  }
  if (kind === "field" && typeof raw["field"] === "string" && typeof raw["value"] === "string") {
    return { kind: "field", field: raw["field"], value: raw["value"] };
  }
  if (kind === "scope" && typeof raw["scope"] === "string") {
    return { kind: "field", field: "scope", value: raw["scope"] };
  }
  if (kind === "all") {
    return { kind: "all" };
  }
  return undefined;
}

export function trailPathFor(
  home: string,
  instance: string,
  env?: Readonly<Record<string, string>>,
): string {
  const xdg = env?.["XDG_DATA_HOME"];
  const dataRoot = xdg !== undefined && xdg !== "" ? xdg : path.join(home, ".local", "share");
  return path.join(dataRoot, "telar", instance, "trail.sqlite");
}

export function readTrailSeats(
  home: string,
  instance: string,
  env?: Readonly<Record<string, string>>,
): TrailSeatsState {
  const trailPath = trailPathFor(home, instance, env);
  if (!existsSync(trailPath)) {
    return {
      seats: [],
      closedSeats: [],
      endedSeats: [],
      holders: new Map(),
      unreadSeats: [],
    };
  }
  const db = new DatabaseSync(trailPath, { readOnly: true });
  let rows: readonly Readonly<Record<string, unknown>>[];
  try {
    rows = db
      .prepare(
        "SELECT seq, kind, case_id, payload FROM facts WHERE kind IN ('seat-bound', 'seat-closed', 'case-closed', 'case-cancelled', 'message-delivered', 'message-read') ORDER BY seq ASC",
      )
      .all();
  } finally {
    db.close();
  }

  const firstSeqBySeat = new Map<string, number>();
  const activeById = new Map<string, TrailSeat>();
  const closedById = new Map<string, TrailSeat>();
  const bindingsById = new Map<string, TrailSeatBinding>();
  const holders = new Map<string, Readonly<Record<string, string>>>();
  const endedCaseIds = new Set<string>();
  const unreadBySeat = new Map<
    string,
    Map<string, { readonly case: string; readonly message: string }>
  >();

  for (const row of rows) {
    const seq = typeof row["seq"] === "number" ? row["seq"] : 0;
    const kind = row["kind"];
    const raw = row["payload"];
    if (typeof kind !== "string" || typeof raw !== "string") continue;
    const p: unknown = JSON.parse(raw);
    if (!isJsonRecord(p)) continue;

    if (kind === "seat-bound") {
      const seat = typeof p["seat_id"] === "string" ? p["seat_id"] : undefined;
      const role = typeof p["role"] === "string" ? p["role"] : undefined;
      if (seat === undefined || role === undefined) continue;
      if (!firstSeqBySeat.has(seat)) {
        firstSeqBySeat.set(seat, seq);
      }
      closedById.delete(seat);
      activeById.set(seat, { seat, role });
      const binding = parseBinding(p["binding"]);
      if (binding !== undefined) {
        bindingsById.set(seat, binding);
      }
      const rawHolder = isJsonRecord(p["holder"]) ? p["holder"] : undefined;
      if (rawHolder !== undefined) {
        holders.set(
          seat,
          Object.fromEntries(
            Object.entries(rawHolder).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          ),
        );
      }
    } else if (kind === "seat-closed") {
      const seat = typeof p["seat_id"] === "string" ? p["seat_id"] : undefined;
      if (seat !== undefined) {
        const active = activeById.get(seat);
        if (active !== undefined) {
          closedById.set(seat, active);
        }
        activeById.delete(seat);
        bindingsById.delete(seat);
        holders.delete(seat);
        unreadBySeat.delete(seat);
      }
    } else if (kind === "case-closed" || kind === "case-cancelled") {
      const caseId =
        typeof p["case_id"] === "string"
          ? p["case_id"]
          : typeof row["case_id"] === "string"
            ? row["case_id"]
            : undefined;
      if (caseId !== undefined) {
        endedCaseIds.add(caseId);
      }
    } else if (kind === "message-delivered") {
      const seat = typeof p["seat_id"] === "string" ? p["seat_id"] : undefined;
      const message = typeof p["message"] === "string" ? p["message"] : undefined;
      const caseId = typeof p["case_id"] === "string" ? p["case_id"] : undefined;
      if (seat === undefined || message === undefined || caseId === undefined) continue;
      let byMsg = unreadBySeat.get(seat);
      if (byMsg === undefined) {
        byMsg = new Map();
        unreadBySeat.set(seat, byMsg);
      }
      byMsg.set(message, { case: caseId, message });
    } else if (kind === "message-read") {
      const seat = typeof p["seat_id"] === "string" ? p["seat_id"] : undefined;
      const message = typeof p["message"] === "string" ? p["message"] : undefined;
      if (seat !== undefined && message !== undefined) {
        unreadBySeat.get(seat)?.delete(message);
      }
    }
  }

  const byFirstSeq = (a: TrailSeat, b: TrailSeat): number =>
    (firstSeqBySeat.get(a.seat) ?? 0) - (firstSeqBySeat.get(b.seat) ?? 0);

  const seats = [...activeById.values()].toSorted(byFirstSeq);
  const closedSeats = [...closedById.values()].toSorted(byFirstSeq);
  const endedSeats = seats.filter((s) => {
    const binding = bindingsById.get(s.seat);
    return (
      (binding?.kind === "case" || binding?.kind === "ancestor") && endedCaseIds.has(binding.caseId)
    );
  });

  const unreadSeats: TrailUnread[] = [];
  for (const s of seats) {
    const msgs = unreadBySeat.get(s.seat);
    if (msgs !== undefined && msgs.size > 0) {
      unreadSeats.push({ seat: s.seat, messages: [...msgs.values()] });
    }
  }

  return { seats, closedSeats, endedSeats, holders, unreadSeats };
}

export function parseStatusView(run: StatusRunInput): HostStatusView {
  const view: unknown = JSON.parse(run.stdout);
  if (
    !isJsonRecord(view) ||
    view["format"] !== "telar.status/2" ||
    !Array.isArray(view["instances"]) ||
    view["instances"].length === 0
  ) {
    throw new Error(`not a telar.status/2 host view: ${run.stdout}`);
  }
  const inst: unknown = view["instances"][0];
  if (!isJsonRecord(inst) || typeof inst["name"] !== "string") {
    throw new Error(`invalid instance entry in telar.status/2: ${run.stdout}`);
  }
  const state = readTrailSeats(run.home, inst["name"], run.env);
  const seatKeyErrors = Array.isArray(inst["seatKeyErrors"]) ? inst["seatKeyErrors"] : [];
  const unseatedDebts = seatKeyErrors.filter(isJsonRecord).map((d) => ({
    case: typeof d["case"] === "string" ? d["case"] : "",
    role: typeof d["role"] === "string" ? d["role"] : "",
  }));
  return { ...state, unseatedDebts };
}

export function seatOfRole(seats: readonly TrailSeat[], role: string): string {
  const found = seats.find((s) => s.role === role);
  if (found === undefined) {
    throw new Error(`missing seat for role ${role}: ${JSON.stringify(seats)}`);
  }
  return found.seat;
}
