#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const SEATS_CTE = `seats AS (
  SELECT json_extract(s.payload, '$.seat_id') AS seat_id,
         json_extract(s.payload, '$.role') AS role,
         CASE json_extract(s.payload, '$.binding.kind')
           WHEN 'scope' THEN 'field' ELSE json_extract(s.payload, '$.binding.kind')
         END AS key_kind,
         CASE json_extract(s.payload, '$.binding.kind')
           WHEN 'case' THEN json_extract(s.payload, '$.binding.case_id')
           WHEN 'ancestor' THEN json_extract(s.payload, '$.binding.case_id')
           WHEN 'field' THEN json_extract(s.payload, '$.binding.field') || '=' || json_extract(s.payload, '$.binding.value')
           WHEN 'scope' THEN 'scope=' || json_extract(s.payload, '$.binding.scope')
         END AS seat_key,
         json_extract(s.payload, '$.holder.model') AS model,
         json_extract(s.payload, '$.holder.account') AS account,
         json_extract(s.payload, '$.holder.runtime') AS runtime,
         s.seq AS from_seq,
         LEAD(s.seq) OVER (PARTITION BY json_extract(s.payload, '$.seat_id') ORDER BY s.seq) AS until_seq
  FROM facts s WHERE s.kind = 'seat-bound'
)`;

const seatAsOf = (alias, seat, seq) =>
  `${alias}.seat_id = ${seat} AND ${alias}.from_seq <= ${seq} AND (${alias}.until_seq IS NULL OR ${seq} < ${alias}.until_seq)`;

const compactSql = (sql) => sql.replaceAll(/\s+/g, " ").trim();

const CASE_PROJECT_CTES = `
  case_own AS (
    SELECT o.case_id,
           o.at_ms AS opened_at,
           json_extract(o.payload, '$.protocol') AS protocol,
           json_extract(o.payload, '$.parent') AS parent_id,
           COALESCE(
             NULLIF(json_extract(o.payload, '$.data.project'), ''),
             NULLIF(json_extract(o.payload, '$.scope'), '')
           ) AS project,
           COALESCE(
             (SELECT NULLIF(json_extract(r.payload, '$.value'), '')
              FROM facts r
              WHERE r.case_id = o.case_id
                AND r.kind = 'case-data-recorded'
                AND json_extract(r.payload, '$.field') = 'title'
              ORDER BY r.seq DESC LIMIT 1),
             NULLIF(json_extract(o.payload, '$.data.title'), '')
           ) AS title
    FROM facts o
    WHERE o.kind = 'case-opened'
  ),
  case_lineage(case_id, ancestor_id, depth, project) AS (
    SELECT case_id, parent_id, 0, project FROM case_own
    UNION ALL
    SELECT cl.case_id, p.parent_id, cl.depth + 1, COALESCE(cl.project, p.project)
    FROM case_lineage cl
    JOIN case_own p ON p.case_id = cl.ancestor_id
    WHERE cl.depth < 16
  ),
  case_project AS (
    SELECT case_id, project
    FROM (
      SELECT case_id, project,
             ROW_NUMBER() OVER (PARTITION BY case_id ORDER BY depth DESC) AS rn
      FROM case_lineage
    )
    WHERE rn = 1
  )`;

export const FED_DAILY_STATUS_SQL = compactSql(`
  WITH RECURSIVE
    ${SEATS_CTE},
    ${CASE_PROJECT_CTES},
    outcome_subtree(case_id, outcome_id, depth) AS (
      SELECT case_id, case_id, 0 FROM case_own WHERE protocol = 'outcome'
      UNION ALL
      SELECT c.case_id, os.outcome_id, os.depth + 1
      FROM case_own c
      JOIN outcome_subtree os ON c.parent_id = os.case_id
      WHERE os.depth < 16
    ),
    outcome_descendants AS (
      SELECT DISTINCT outcome_id, case_id FROM outcome_subtree
    ),
    open_cases AS (
      SELECT co.case_id,
             co.protocol,
             cp.project,
             co.title,
             COALESCE(
               (SELECT json_extract(st.payload, '$.to')
                FROM facts st
                WHERE st.case_id = co.case_id AND st.kind = 'step-taken'
                ORDER BY st.seq DESC LIMIT 1),
               CASE co.protocol WHEN 'outcome' THEN 'ordered' ELSE 'open' END
             ) AS state,
             COALESCE(
               (SELECT st.at_ms
                FROM facts st
                WHERE st.case_id = co.case_id AND st.kind = 'step-taken'
                ORDER BY st.seq DESC LIMIT 1),
               co.opened_at
             ) AS state_at
      FROM case_own co
      LEFT JOIN case_project cp ON cp.case_id = co.case_id
      WHERE NOT EXISTS (
        SELECT 1 FROM facts cl
        WHERE cl.case_id = co.case_id AND cl.kind IN ('case-closed', 'case-cancelled')
      )
    ),
    work_usd AS (
      SELECT w.seq,
             w.at_ms,
             json_extract(w.payload, '$.seat_id') AS seat_id,
             CAST(
               COALESCE(
                 json_extract(w.payload, '$.evidence.readings.usd'),
                 json_extract(w.payload, '$.readings.usd')
               ) AS REAL
             ) AS usd
      FROM facts w
      WHERE w.kind = 'work-recorded'
        AND typeof(
          COALESCE(
            json_extract(w.payload, '$.evidence.readings.usd'),
            json_extract(w.payload, '$.readings.usd')
          )
        ) IN ('integer', 'real')
    ),
    work_attributed AS (
      SELECT wu.at_ms,
             wu.usd,
             CASE WHEN s.key_kind = 'case' THEN s.seat_key ELSE NULL END AS case_id,
             CASE
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'project=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 9), '')
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'scope=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 7), '')
               WHEN s.key_kind = 'case' THEN cp.project
               ELSE NULL
             END AS project
      FROM work_usd wu
      LEFT JOIN seats s ON ${seatAsOf("s", "wu.seat_id", "wu.seq")}
      LEFT JOIN case_project cp ON s.key_kind = 'case' AND cp.case_id = s.seat_key
    ),
    outcome_usd AS (
      SELECT od.outcome_id, ROUND(SUM(wa.usd), 10) AS usd
      FROM outcome_descendants od
      JOIN work_attributed wa ON wa.case_id = od.case_id
      GROUP BY od.outcome_id
    ),
    project_usd AS (
      SELECT project, MAX(at_ms) AS at_ms, ROUND(SUM(usd), 10) AS usd
      FROM work_attributed
      GROUP BY project
    )
  SELECT section, "case", protocol, project, state, title, at, usd
  FROM (
    SELECT 1 AS ord,
           'needs-user' AS section,
           oc.case_id AS "case",
           oc.protocol,
           oc.project,
           oc.state,
           oc.title,
           oc.state_at AS at,
           NULL AS usd
    FROM open_cases oc
    WHERE (oc.protocol IN ('conversation', 'escalation') AND oc.state = 'waiting-on-you')
       OR (oc.protocol = 'outcome' AND oc.state = 'escalated')
    UNION ALL
    SELECT 2 AS ord,
           'open-outcome' AS section,
           oc.case_id AS "case",
           oc.protocol,
           oc.project,
           oc.state,
           oc.title,
           oc.state_at AS at,
           ROUND(COALESCE(ou.usd, 0.0), 10) AS usd
    FROM open_cases oc
    LEFT JOIN outcome_usd ou ON ou.outcome_id = oc.case_id
    WHERE oc.protocol = 'outcome'
    UNION ALL
    SELECT 3 AS ord,
           'spend-by-project' AS section,
           NULL AS "case",
           NULL AS protocol,
           pu.project,
           NULL AS state,
           NULL AS title,
           pu.at_ms AS at,
           pu.usd
    FROM project_usd pu
  )
  ORDER BY ord, COALESCE(at, 0) DESC, COALESCE("case", ''), COALESCE(project, '')
`);

const TODAY_SPEND_SQL = compactSql(`
  WITH RECURSIVE
    ${SEATS_CTE},
    ${CASE_PROJECT_CTES},
    work_usd AS (
      SELECT w.seq,
             w.at_ms,
             json_extract(w.payload, '$.seat_id') AS seat_id,
             CAST(
               COALESCE(
                 json_extract(w.payload, '$.evidence.readings.usd'),
                 json_extract(w.payload, '$.readings.usd')
               ) AS REAL
             ) AS usd
      FROM facts w
      WHERE w.kind = 'work-recorded'
        AND typeof(
          COALESCE(
            json_extract(w.payload, '$.evidence.readings.usd'),
            json_extract(w.payload, '$.readings.usd')
          )
        ) IN ('integer', 'real')
        AND COALESCE(
          CAST(ROUND((julianday(json_extract(w.payload, '$.ended_at')) - 2440587.5) * 86400000) AS INTEGER),
          w.at_ms
        ) >= ?
    ),
    work_attributed AS (
      SELECT wu.usd,
             CASE
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'project=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 9), '')
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'scope=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 7), '')
               WHEN s.key_kind = 'case' THEN cp.project
               ELSE NULL
             END AS project
      FROM work_usd wu
      LEFT JOIN seats s ON ${seatAsOf("s", "wu.seat_id", "wu.seq")}
      LEFT JOIN case_project cp ON s.key_kind = 'case' AND cp.case_id = s.seat_key
    )
  SELECT project, ROUND(SUM(usd), 10) AS usd
  FROM work_attributed
  GROUP BY project
`);

const FLOCK_PROBE_PY = [
  "import errno, fcntl, sys",
  "try:",
  "    f = open(sys.argv[1], 'rb')",
  "except OSError as e:",
  "    sys.stderr.write(f'open host.lock failed: {e.strerror or e}\\n')",
  "    sys.exit(1)",
  "with f:",
  "    try:",
  "        fcntl.flock(f.fileno(), fcntl.LOCK_SH | fcntl.LOCK_NB)",
  "        fcntl.flock(f.fileno(), fcntl.LOCK_UN)",
  "        sys.exit(0)",
  "    except OSError as e:",
  "        if e.errno in (errno.EAGAIN, errno.EACCES, errno.EWOULDBLOCK):",
  "            sys.exit(10)",
  "        sys.stderr.write(f'flock host.lock failed: {e.strerror or e}\\n')",
  "        sys.exit(1)",
].join("\n");

const roundUsd = (n) => Number(n.toFixed(10));

export function resolveXdgDirs(env = process.env) {
  const home = env["HOME"] || homedir();
  const configHome = env["XDG_CONFIG_HOME"] || path.join(home, ".config");
  const dataHome = env["XDG_DATA_HOME"] || path.join(home, ".local", "share");
  const stateHome = env["XDG_STATE_HOME"] || path.join(home, ".local", "state");
  return {
    configTelar: path.join(configHome, "telar"),
    dataTelar: path.join(dataHome, "telar"),
    stateTelar: path.join(stateHome, "telar"),
  };
}

export function probeHostLock(lockPath, options = {}) {
  try {
    statSync(lockPath);
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT") {
      return { status: "stopped" };
    }
    return {
      status: "unknown",
      reason: `stat host.lock failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const pythonBin = options.pythonBin ?? "python3";
  try {
    execFileSync(pythonBin, ["-I", "-c", FLOCK_PROBE_PY, lockPath], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 3000,
      encoding: "utf8",
      ...(options.env !== undefined ? { env: options.env } : {}),
    });
    return { status: "stopped" };
  } catch (err) {
    if (typeof err === "object" && err !== null) {
      if ("status" in err && err.status === 10) {
        return { status: "running" };
      }
      if ("code" in err && err.code === "ENOENT") {
        return {
          status: "unknown",
          reason: `${pythonBin} not found on PATH (needed to probe host.lock)`,
        };
      }
      if ("code" in err && err.code === "ETIMEDOUT") {
        return { status: "unknown", reason: "host.lock flock probe timed out" };
      }
      if ("stderr" in err && typeof err.stderr === "string" && err.stderr.trim().length > 0) {
        return { status: "unknown", reason: err.stderr.trim() };
      }
      if ("status" in err && typeof err.status === "number") {
        return { status: "unknown", reason: `host.lock flock probe exited with ${err.status}` };
      }
    }
    return { status: "unknown", reason: err instanceof Error ? err.message : String(err) };
  }
}

function readJsonFile(filePath) {
  if (!existsSync(filePath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

export function discoverInstallations(dirs) {
  if (!existsSync(dirs.configTelar)) return [];
  let entries;
  try {
    entries = readdirSync(dirs.configTelar, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const hostJsonPath = path.join(dirs.configTelar, entry.name, "host.json");
    if (!existsSync(hostJsonPath)) continue;
    const meta = readJsonFile(hostJsonPath);
    const name =
      meta !== undefined && typeof meta["name"] === "string" && meta["name"].trim().length > 0
        ? meta["name"].trim()
        : entry.name;
    const configDir =
      meta !== undefined &&
      typeof meta["configDir"] === "string" &&
      meta["configDir"].trim().length > 0
        ? meta["configDir"].trim()
        : null;
    found.push({
      id: entry.name,
      name,
      configDir,
      trailPath: path.join(dirs.dataTelar, entry.name, "trail.sqlite"),
      lockPath: path.join(dirs.stateTelar, entry.name, "host.lock"),
      lastPassPath: path.join(dirs.stateTelar, entry.name, "last-pass.json"),
    });
  }
  return found.toSorted((a, b) => a.name.localeCompare(b.name));
}

export function utcDayStartMs(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function collectFederatedStatus(options = {}) {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const probeLock = options.probeHostLock ?? probeHostLock;
  const dayStartMs = utcDayStartMs(nowMs);
  const dirs = resolveXdgDirs(env);
  const installations = discoverInstallations(dirs);

  const needsUser = [];
  const flowing = [];
  const hosts = [];
  const spend = [];
  let totalTodayUsd = 0;
  let totalAllTimeUsd = 0;

  for (const inst of installations) {
    const liveness = probeLock(inst.lockPath, { env });
    const lastPassMeta = readJsonFile(inst.lastPassPath);
    const rawLastPass = lastPassMeta?.["lastPassAt"];
    const lastPassAt =
      typeof rawLastPass === "number" && Number.isFinite(rawLastPass) ? rawLastPass : null;

    let trailStatus = "ok";
    let trailError = null;
    let instNeedsCount = 0;
    let instOutcomeCount = 0;
    const waitingCaseIds = new Set();

    if (!existsSync(inst.trailPath)) {
      trailStatus = "missing";
      trailError = "trail.sqlite not found";
    } else {
      let db;
      try {
        db = new DatabaseSync(inst.trailPath, { readOnly: true });
        const rows = db.prepare(FED_DAILY_STATUS_SQL).all();
        const todayRows = db.prepare(TODAY_SPEND_SQL).all(dayStartMs);
        const todayByProject = new Map();
        for (const r of todayRows) {
          const proj = typeof r["project"] === "string" ? r["project"] : null;
          const usd = typeof r["usd"] === "number" && Number.isFinite(r["usd"]) ? r["usd"] : 0;
          todayByProject.set(proj, roundUsd(usd));
        }
        const totalByProject = new Map();

        for (const row of rows) {
          const section = row["section"];
          const caseId = typeof row["case"] === "string" ? row["case"] : null;
          const protocol = typeof row["protocol"] === "string" ? row["protocol"] : null;
          const project = typeof row["project"] === "string" ? row["project"] : null;
          const state = typeof row["state"] === "string" ? row["state"] : null;
          const title = typeof row["title"] === "string" ? row["title"] : null;
          const at = typeof row["at"] === "number" && Number.isFinite(row["at"]) ? row["at"] : null;
          const usd =
            typeof row["usd"] === "number" && Number.isFinite(row["usd"])
              ? roundUsd(row["usd"])
              : null;

          if (section === "needs-user" && caseId !== null) {
            instNeedsCount += 1;
            waitingCaseIds.add(caseId);
            needsUser.push({
              installation: inst.name,
              case: caseId,
              protocol,
              project,
              state,
              title,
              at,
            });
          } else if (section === "open-outcome" && caseId !== null) {
            instOutcomeCount += 1;
            waitingCaseIds.add(caseId);
            flowing.push({
              installation: inst.name,
              project,
              case: caseId,
              state,
              title,
              at,
              usd: usd ?? 0,
            });
          } else if (section === "spend-by-project") {
            totalByProject.set(project, roundUsd(usd ?? 0));
          }
        }

        const projectKeys = new Set([...totalByProject.keys(), ...todayByProject.keys()]);
        const sortedKeys = [...projectKeys].toSorted((a, b) => {
          if (a === null && b === null) return 0;
          if (a === null) return 1;
          if (b === null) return -1;
          return a.localeCompare(b);
        });
        for (const project of sortedKeys) {
          const todayUsd = todayByProject.get(project) ?? 0;
          const totalUsd = totalByProject.get(project) ?? 0;
          totalTodayUsd = roundUsd(totalTodayUsd + todayUsd);
          totalAllTimeUsd = roundUsd(totalAllTimeUsd + totalUsd);
          spend.push({
            installation: inst.name,
            project,
            todayUsd,
            totalUsd,
          });
        }
      } catch (err) {
        trailStatus = "error";
        trailError = err instanceof Error ? err.message : String(err);
      } finally {
        db?.close();
      }
    }

    const waitingWorkCount = waitingCaseIds.size;
    const alert =
      liveness.status === "stopped" && waitingWorkCount > 0
        ? `stopped host has ${waitingWorkCount} waiting item${waitingWorkCount === 1 ? "" : "s"} (${instNeedsCount} needs-user, ${instOutcomeCount} open-outcome)`
        : null;

    hosts.push({
      installation: inst.name,
      configDir: inst.configDir,
      status: liveness.status,
      ...(liveness.reason !== undefined ? { livenessReason: liveness.reason } : {}),
      lastPassAt,
      trailStatus,
      ...(trailError !== null ? { trailError } : {}),
      waitingWorkCount,
      alert,
    });
  }

  const sortedNeedsUser = needsUser.toSorted(
    (a, b) => (b.at ?? 0) - (a.at ?? 0) || a.installation.localeCompare(b.installation),
  );
  const sortedFlowing = flowing.toSorted(
    (a, b) => (b.at ?? 0) - (a.at ?? 0) || a.installation.localeCompare(b.installation),
  );

  return {
    format: "guild.fed-status/1",
    generatedAt: new Date(nowMs).toISOString(),
    utcDayStart: new Date(dayStartMs).toISOString(),
    needsUser: sortedNeedsUser,
    flowing: sortedFlowing,
    hosts,
    spend,
    totals: {
      todayUsd: totalTodayUsd,
      totalUsd: totalAllTimeUsd,
    },
  };
}

const fmtUsd = (n) => `$${n.toFixed(2)}`;
const fmtIso = (ms) => (ms === null ? "never" : new Date(ms).toISOString());
const mdCell = (v) =>
  String(v ?? "-")
    .replaceAll("|", "\\|")
    .replaceAll(/\s+/g, " ")
    .trim();

export function formatFederatedStatusMarkdown(report) {
  const lines = [];
  lines.push(`# Federated Guild Status (${report.generatedAt})`);
  lines.push("");

  lines.push("## Needs you");
  if (report.needsUser.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Installation | Project | Case | Protocol | State | Title |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const item of report.needsUser) {
      lines.push(
        `| ${mdCell(item.installation)} | ${mdCell(item.project)} | ${mdCell(item.case)} | ${mdCell(item.protocol)} | ${mdCell(item.state)} | ${mdCell(item.title)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Flowing");
  if (report.flowing.length === 0) {
    lines.push("No open outcomes.");
  } else {
    lines.push("| Installation | Project | Case | State | Title | USD |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const item of report.flowing) {
      lines.push(
        `| ${mdCell(item.installation)} | ${mdCell(item.project)} | ${mdCell(item.case)} | ${mdCell(item.state)} | ${mdCell(item.title)} | ${fmtUsd(item.usd)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Hosts");
  if (report.hosts.length === 0) {
    lines.push("No registered installations found.");
  } else {
    lines.push("| Installation | Status | Last pass (UTC) | Trail | Alert |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const host of report.hosts) {
      const status =
        host.status === "unknown" && host.livenessReason
          ? `unknown (${host.livenessReason})`
          : host.status;
      const trail = host.trailError ? `${host.trailStatus}: ${host.trailError}` : host.trailStatus;
      const alert = host.alert ? `ALERT: ${host.alert}` : "-";
      lines.push(
        `| ${mdCell(host.installation)} | ${mdCell(status)} | ${fmtIso(host.lastPassAt)} | ${mdCell(trail)} | ${mdCell(alert)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## Spend");
  if (report.spend.length === 0) {
    lines.push("No spend recorded.");
  } else {
    lines.push("| Installation | Project | Today (UTC) | Total |");
    lines.push("| --- | --- | --- | --- |");
    for (const row of report.spend) {
      lines.push(
        `| ${mdCell(row.installation)} | ${mdCell(row.project ?? "(installation)")} | ${fmtUsd(row.todayUsd)} | ${fmtUsd(row.totalUsd)} |`,
      );
    }
    lines.push(
      `| **Total** | | **${fmtUsd(report.totals.todayUsd)}** | **${fmtUsd(report.totals.totalUsd)}** |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let json = false;
  for (const arg of argv) {
    if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        [
          "Usage: guild-fed-status [--json]",
          "Read-only status across all registered telar installations under XDG.",
          "Host liveness checks host.lock via non-blocking flock (using python3 when host.lock exists;",
          "reports status=unknown without stopped-host alerts if host.lock cannot be probed).",
          "",
        ].join("\n"),
      );
      return 0;
    } else {
      process.stderr.write(`guild-fed-status: unknown argument: ${arg}\n`);
      return 2;
    }
  }
  const report = collectFederatedStatus({ env });
  process.stdout.write(
    json ? `${JSON.stringify(report, null, 2)}\n` : formatFederatedStatusMarkdown(report),
  );
  return 0;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined) {
  let isMain = false;
  try {
    isMain = import.meta.url === pathToFileURL(realpathSync(invokedPath)).href;
  } catch {
    isMain = false;
  }
  if (isMain) {
    process.exitCode = main();
  }
}
