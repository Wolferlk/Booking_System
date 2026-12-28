#!/usr/bin/env node
/**
 * Daily filing — runs at 17:45 from Windows Task Scheduler (see register-task.ps1).
 *
 *   1. Collects the day's git commits from the workspace repos (read-only git log/status).
 *   2. Claude (headless, NO tools) writes DAILY_TASK_LIST_<date>.md from that history.
 *   3. Claude (headless, NO tools) turns it into Reports_<date>/uploadtext.md (TASK N format).
 *   4. Parses the TASK blocks, marks every task Done, and saves the day in Online Work
 *      through the Connect API (filings.save) — as a draft or submitted (config "intent").
 *
 * Private things live in %USERPROFILE%\.daily-filing (never in a repo):
 *   config.json        settings (created on first run)
 *   connect-key.dpapi  the Connect API key, DPAPI-encrypted for this Windows user (set-key.ps1)
 *   logs\<date>.log    one log per run day
 *
 * Usage:
 *   node daily-filing.mjs                 full run: today from 17:40, before that the last working day
 *   node daily-filing.mjs --date 2026-12-17
 *   node daily-filing.mjs --skip-generate use the existing report/uploadtext files
 *   node daily-filing.mjs --dry-run       Online Work checks everything but saves nothing
 *   node daily-filing.mjs --no-upload     only write the two .md files
 *   node daily-filing.mjs --force         rewrite an existing report / replace an existing draft (never a submitted day)
 *   node daily-filing.mjs --out <dir>     write the .md files to another folder (testing)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPORT_DIR = path.resolve(HERE, "..");
const WORKSPACE = path.resolve(REPORT_DIR, "..", "..");
const HOME_DIR = path.join(os.homedir(), ".daily-filing");
const CONFIG_PATH = path.join(HOME_DIR, "config.json");
const KEY_PATH = path.join(HOME_DIR, "connect-key.dpapi");

const DEFAULT_CONFIG = {
  ownerName: "Sasindu Diluranga",
  ownerEmail: "sasindu@aahaas.com",
  // EMP ID or UUID in Online Work. Empty: looked up from ownerEmail (needs employees:read on the key).
  employeeId: "",
  baseUrl: "https://online-work.aahaas.com/api/integrations/connect/v1",
  // "draft" while checking the automation; switch to "submitted" to auto-submit.
  intent: "draft",
  // Empty: the newest Claude Code binary from the VS Code extension.
  claudePath: "",
  claudeModel: "",
  memoryDir: path.join(os.homedir(), ".claude", "projects", "c--Users-Sasindu-Desktop-Sasindu-Project", "memory"),
  repos: [
    { name: "Booking System / OPS", dir: "OPS System" },
    { name: "Accounts System", dir: "ERP System" },
    { name: "AI Quotation / TE service (n8n-project)", dir: "n8n-project" },
    { name: "Aahaas Flow (n8n)", dir: "Aahaasflow-n8nproject" },
    { name: "Online Work", dir: "Online-Work" },
    { name: "Online Work mobile app", dir: "Online-work-mobile" },
    { name: "Admin Dashboard", dir: "AdminDashboard" },
  ],
};

/* ------------------------------------------------------------ helpers --- */

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nextDay(date) {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return localDate(d);
}
function prettyDate(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

/**
 * Without --date: today, once the 17:45 run is due. Earlier than that, this is a
 * missed run that Windows started late (laptop was off), so it belongs to the last
 * working day. Filing today in the morning would close the day with half its commits.
 */
function pickDate(now = new Date()) {
  if (now.getHours() * 60 + now.getMinutes() >= 17 * 60 + 40) return localDate(now);
  const d = new Date(now);
  d.setDate(d.getDate() - (d.getDay() === 1 ? 2 : 1)); // Monday goes back to Saturday
  return localDate(d);
}

const DATE = argValue("--date") ?? pickDate();
if (!/^\d{4}-\d{2}-\d{2}$/.test(DATE)) {
  console.error(`--date must be YYYY-MM-DD, got ${DATE}`);
  process.exit(2);
}

fs.mkdirSync(path.join(HOME_DIR, "logs"), { recursive: true });
const LOG_PATH = path.join(HOME_DIR, "logs", `${DATE}.log`);
function log(...parts) {
  const line = `[${new Date().toLocaleTimeString("en-GB")}] ${parts.join(" ")}`;
  console.log(line);
  fs.appendFileSync(LOG_PATH, line + os.EOL);
}

function notify(title, message) {
  // A tray balloon; best effort, never fails the run.
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
    "$n = New-Object System.Windows.Forms.NotifyIcon",
    "$n.Icon = [System.Drawing.SystemIcons]::Information",
    "$n.Visible = $true",
    "$n.ShowBalloonTip(15000, $env:DF_TITLE, $env:DF_MSG, 'Info')",
    "Start-Sleep -Seconds 16",
    "$n.Dispose()",
  ].join("; ");
  try {
    spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, DF_TITLE: title, DF_MSG: message.slice(0, 250) },
      timeout: 30_000,
      windowsHide: true,
    });
  } catch { /* ignore */ }
}

function fail(message) {
  log("FAILED:", message);
  notify("Daily filing — not filed", message);
  process.exit(1);
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2));
    log(`Created ${CONFIG_PATH} with defaults.`);
  }
  return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) };
}

function git(dir, gitArgs) {
  const r = spawnSync("git", ["-C", dir, ...gitArgs], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return r.status === 0 ? r.stdout : "";
}

/* ------------------------------------------------ 1. collect the day --- */

function collectContext(config) {
  const since = `${DATE}T00:00:00`;
  const until = `${nextDay(DATE)}T00:00:00`;
  let total = 0;
  const sections = [];
  for (const repo of config.repos) {
    const dir = path.join(WORKSPACE, repo.dir);
    if (!fs.existsSync(path.join(dir, ".git"))) continue;
    const branch = git(dir, ["branch", "--show-current"]).trim();
    const hashes = git(dir, ["log", "--all", `--since=${since}`, `--until=${until}`, "--format=%h"])
      .split("\n").filter(Boolean);
    // Commits that only touch DailyUpdated are this report itself, auto-pushed.
    const real = hashes.filter((h) => {
      const files = git(dir, ["show", "--name-only", "--format=", h]).split("\n").filter(Boolean);
      return files.length === 0 || files.some((f) => !f.startsWith("DailyUpdated/"));
    });
    total += real.length;
    let body = `## ${repo.name} — folder "${repo.dir}", current branch \`${branch}\`\n`;
    if (real.length === 0) {
      body += "No commits on this day.\n";
    } else {
      body += `${real.length} commit(s):\n\n`;
      let text = "";
      for (const h of real) {
        text += git(dir, [
          "show", "--no-patch", "--date=format:%H:%M", "--format=### %h  %ad  by %an  (%D)%n%B", h,
        ]);
        text += git(dir, ["show", "--format=", "--shortstat", h]);
        text += git(dir, ["show", "--format=", "--stat=140", "--stat-count=20", h]).split("\n").slice(0, -2).join("\n");
        text += "\n\n";
      }
      body += text.length > 60_000 ? text.slice(0, 60_000) + "\n[…cut, too long…]\n" : text;
    }
    const dirty = git(dir, ["status", "--short"]).split("\n").filter((l) => l && !l.includes("DailyUpdated/"));
    if (dirty.length && DATE === localDate()) {
      body += `\nUncommitted files now (${dirty.length}):\n${dirty.slice(0, 30).join("\n")}\n`;
    }
    sections.push(body);
  }

  // Claude Code memory notes written that day: they describe the work in plain words.
  const notes = [];
  if (fs.existsSync(config.memoryDir)) {
    for (const f of fs.readdirSync(config.memoryDir)) {
      if (!f.endsWith(".md") || f === "MEMORY.md") continue;
      const full = path.join(config.memoryDir, f);
      if (localDate(fs.statSync(full).mtime) !== DATE) continue;
      notes.push(`### ${f}\n${fs.readFileSync(full, "utf8").slice(0, 4000)}`);
    }
  }
  if (notes.length) sections.push(`## Claude Code session notes changed on ${DATE}\n\n${notes.join("\n\n")}`);

  return { total, text: sections.join("\n\n---\n\n") };
}

/* -------------------------------------------------------- 2/3. Claude --- */

function claudeBinary(config) {
  if (config.claudePath) return config.claudePath;
  const ext = path.join(os.homedir(), ".vscode", "extensions");
  const found = fs.existsSync(ext)
    ? fs.readdirSync(ext)
        .filter((d) => d.startsWith("anthropic.claude-code-"))
        .map((d) => path.join(ext, d, "resources", "native-binary", "claude.exe"))
        .filter((p) => fs.existsSync(p))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    : [];
  return found[0] ?? "claude";
}

function askClaude(config, prompt, label) {
  // No tools, no MCP, run from the private folder: Claude can only read the prompt and write text back.
  const cliArgs = ["-p", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "text"];
  if (config.claudeModel) cliArgs.push("--model", config.claudeModel);
  log(`Claude: ${label} (${Math.round(prompt.length / 1024)} KB prompt)…`);
  const r = spawnSync(claudeBinary(config), cliArgs, {
    input: prompt,
    encoding: "utf8",
    cwd: HOME_DIR,
    timeout: 20 * 60_000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.error) fail(`Claude could not run (${label}): ${r.error.message}`);
  if (r.status !== 0) fail(`Claude exited ${r.status} (${label}): ${(r.stderr || r.stdout || "").slice(0, 300)}`);
  let out = r.stdout.trim();
  // Drop a ```markdown fence if the model added one.
  out = out.replace(/^```(?:markdown|md)?\s*\n/, "").replace(/\n```\s*$/, "");
  return out.trim() + "\n";
}

function latestReportSample() {
  const files = fs.readdirSync(REPORT_DIR)
    .filter((f) => /^DAILY_TASK_LIST_\d{4}-\d{2}-\d{2}\.md$/.test(f) && f !== `DAILY_TASK_LIST_${DATE}.md`)
    .sort();
  const last = files.at(-1);
  return last ? fs.readFileSync(path.join(REPORT_DIR, last), "utf8").slice(0, 9000) : "";
}

function uploadSample() {
  const p = path.join(HERE, "upload-example.md");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

function reportPrompt(config, context) {
  return `You write ${config.ownerName}'s end-of-day work report. Today is ${prettyDate(DATE)} (${DATE}).

Below is the raw material: every git commit made on ${DATE} in the workspace repositories (with author, time, files and the commit message, which is often a long plain-English summary of the work), any uncommitted files, and Claude Code session notes changed that day.

Write the report in Markdown, in the SAME structure and tone as the example report at the end:
- Title "# Daily Task List — ${prettyDate(DATE).replace(/^(\w+), (.*)$/, "$2 ($1)")}", then Owner, Date, and a "Written:" line saying it was generated automatically at about 17:45 from git history and session notes.
- The project table (Project | Branch | Work on <day>) with commit counts and rough +/− lines, "No commits" where none.
- A short status note (pushed / deployed / not deployed — only say deployed if the commits or notes say so).
- "## What was done" numbered list, then one "## N. <System> — <topic> (\`hash\`)" section per piece of work with [x] / [ ] checklist lines.
- "## Still to do" with open items the material mentions.

Rules:
- Use only facts in the material. Do not invent work, numbers, booking ids or deploys.
- Group related commits into one piece of work. Commits by other people (e.g. merged pull requests) are "reviewed / merged", not the owner's own work.
- Never include passwords, keys, tokens, connection strings or .env values, even if they appear in the material.
- Name systems as: Booking System / OPS, Accounts System, AI Quotation / TE service, Online Work.
- Output ONLY the Markdown of the report. No preamble, no code fence.

===== RAW MATERIAL FOR ${DATE} =====
${context}

===== EXAMPLE REPORT (style only — do not copy its content) =====
${latestReportSample()}
`;
}

function uploadPrompt(config, report) {
  return `Convert the daily work report below into the upload text format used for Online Work's "Import the day from text".

Format — exactly like the example at the end:
# Daily Task Report – <D Month YYYY> (<Weekday>)

**Owner:** ${config.ownerName}

---

**TASK 1: <System> – <Short task title>**

<One or two short paragraphs in formal, business English, past tense, describing what was done and why. No markdown lists inside.>

Kind of Work: <e.g. Backend Development / Agenda Automation>
Priority: <Critical | High | Medium | Low>
Status: <e.g. Completed – Deployed on 17 December, or Completed – Deployment Pending>
Reference: <commit hash(es), comma separated, at most 60 characters; use "References:" for more than one>

---

**TASK 2: …**

Rules:
- One TASK per distinct piece of work in the report (split big items into 2–3 tasks the way the example does). Between 3 and 30 tasks.
- Task title (after "TASK N:") at most 110 characters, formatted "<System> – <title>". Systems: Booking System, Accounts System, AI Quotation, Online Work, Development.
- End with a "Development – Code Validation and Version Control" task when the report mentions checks, tests or commits.
- Use only facts from the report. Never include passwords, keys or connection strings.
- Output ONLY the upload text. No preamble, no code fence.

===== REPORT =====
${report}

===== EXAMPLE UPLOAD TEXT (format only) =====
${uploadSample()}
`;
}

/* ---------------------------------------------- 4. parse + upload ------ */

const PRIORITY = { critical: "critical", high: "high", medium: "normal", normal: "normal", low: "low" };

function categoryOf(kind) {
  const s = kind.toLowerCase();
  const has = (...w) => w.some((x) => s.includes(x));
  if (has("bug", "fix")) return "bug_fix";
  if (has("deploy", "release")) return "deployment";
  if (has("test", "validation", "qa")) return "testing";
  if (has("research", "investigat", "analysis")) return "research";
  if (has("document")) return "documentation";
  if (has("meeting")) return "meeting";
  if (has("support")) return "support";
  if (has("maint", "refactor")) return "maintenance";
  if (has("admin")) return "admin";
  return "development";
}

function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const comma = cut.lastIndexOf(",");
  return (comma > max / 2 ? cut.slice(0, comma) : cut).trim();
}

export function parseUploadText(text) {
  const tasks = [];
  const blocks = text.split(/^\s*\*{0,2}\s*TASK\s+\d+\s*[:.–-]\s*/im).slice(1);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const title = lines.shift().replace(/\*+\s*$/, "").trim();
    const fields = {};
    const body = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (line === "---") break;
      const m = line.match(/^\**(Kind of Work|Priority|Status|References?|Time)\**\s*:\s*(.*)$/i);
      if (m) fields[m[1].toLowerCase().replace(/s$/, "")] = m[2].trim();
      else body.push(raw);
    }
    const description = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!title) continue;
    tasks.push({
      title: clip(title, 140),
      description: clip([description, fields.status ? `Status: ${fields.status}` : ""].filter(Boolean).join("\n\n"), 2000),
      category: categoryOf(fields["kind of work"] ?? ""),
      status: "done",
      priority: PRIORITY[(fields.priority ?? "").toLowerCase().split(/\W/)[0]] ?? "normal",
      minutes: 0,
      ref: clip((fields.reference ?? "").replace(/\s+/g, " "), 60),
    });
  }
  return tasks;
}

function readKey() {
  if (!fs.existsSync(KEY_PATH)) fail(`No Connect API key. Run set-key.ps1 once (it saves ${KEY_PATH}).`);
  const script =
    "$s = (Get-Content -Raw $env:DF_KEY_PATH).Trim() | ConvertTo-SecureString; " +
    "[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, DF_KEY_PATH: KEY_PATH }, encoding: "utf8", windowsHide: true,
  });
  const key = (r.stdout ?? "").trim();
  if (r.status !== 0 || !key) fail("The saved Connect API key could not be read. Run set-key.ps1 again.");
  return key;
}

async function api(config, key, method, route, body, extraHeaders = {}) {
  const res = await fetch(config.baseUrl.replace(/\/$/, "") + route, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    const err = json?.error ? `${json.error.code}: ${json.error.message}` : `HTTP ${res.status}`;
    throw new Error(`${method} ${route} → ${err}`);
  }
  return json.data;
}

async function resolveEmployee(config, key) {
  if (config.employeeId) return config.employeeId;
  const data = await api(config, key, "GET", `/employees?q=${encodeURIComponent(config.ownerEmail)}`);
  const list = Array.isArray(data) ? data : data?.employees ?? data?.items ?? [];
  const me = list.find((e) => String(e.email ?? "").toLowerCase() === config.ownerEmail.toLowerCase());
  if (!me) throw new Error(`No Online Work employee with email ${config.ownerEmail}. Set employeeId in config.json.`);
  return me.employeeId ?? me.uuid ?? me.id;
}

async function upload(config, tasks) {
  const key = readKey();
  const employeeId = await resolveEmployee(config, key);

  // Only ever the owner's own day: refuse if the id belongs to anyone else.
  const current = await api(config, key, "GET", `/filings/${DATE}?employeeId=${encodeURIComponent(employeeId)}&draft=true`);
  const who = current.filing?.employee ?? current.draft?.employee;
  if (who && config.ownerName && !String(who.name ?? "").toLowerCase().includes(config.ownerName.split(" ")[0].toLowerCase())) {
    throw new Error(`employeeId ${employeeId} is ${who.name}, not ${config.ownerName}. Nothing filed.`);
  }
  if (current.filed && current.filing?.state === "submitted") {
    return { skipped: `the day is already submitted (${current.filing.tasks?.length ?? "?"} tasks); left as it is` };
  }
  if (current.filed && current.filing?.tasks?.length && !flag("--force")) {
    return { skipped: `a draft with ${current.filing.tasks.length} task(s) already exists; run with --force to replace it` };
  }
  const plan = current.draft ?? current.filing;
  if (plan && plan.dayStatus && !["working", "half_day"].includes(plan.dayStatus)) {
    return { skipped: `Online Work has ${DATE} as "${plan.dayStatus}"` };
  }

  const dryRun = flag("--dry-run");
  const saved = await api(
    config, key, "POST", "/filings",
    { employeeId, date: DATE, intent: config.intent === "submitted" ? "submitted" : "draft", mode: "replace", tasks },
    { "Idempotency-Key": `daily-filing-${employeeId}-${DATE}-${config.intent}-${tasks.length}`, ...(dryRun ? { "X-Dry-Run": "true" } : {}) },
  );
  return { saved, dryRun };
}

/* --------------------------------------------------------------- main --- */

async function main() {
  const config = loadConfig();
  log(`=== Daily filing for ${DATE} (intent: ${config.intent}${flag("--dry-run") ? ", dry run" : ""}) ===`);

  const outDir = argValue("--out") ? path.resolve(argValue("--out")) : REPORT_DIR;
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, `DAILY_TASK_LIST_${DATE}.md`);
  const uploadDir = path.join(outDir, `Reports_${DATE}`);
  const uploadPath = path.join(uploadDir, "uploadtext.md");

  if (!flag("--skip-generate")) {
    const ctx = collectContext(config);
    log(`Found ${ctx.total} commit(s) on ${DATE}.`);
    if (ctx.total === 0) {
      log("No commits — nothing to report, nothing filed.");
      notify("Daily filing — skipped", `No commits found for ${DATE}, so nothing was filed.`);
      return;
    }
    if (fs.existsSync(reportPath) && !flag("--force")) {
      log(`${path.basename(reportPath)} already exists — kept (use --force to rewrite).`);
    } else {
      const report = askClaude(config, reportPrompt(config, ctx.text), "write the daily report");
      if (report.length < 400 || !/^#\s/m.test(report)) fail("Claude's report looks empty or malformed; nothing filed.");
      fs.writeFileSync(reportPath, report, "utf8");
      log(`Wrote ${reportPath}`);
    }
    const report = fs.readFileSync(reportPath, "utf8");
    const uploadText = askClaude(config, uploadPrompt(config, report), "convert to upload text");
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(uploadPath, uploadText, "utf8");
    log(`Wrote ${uploadPath}`);
  }

  if (!fs.existsSync(uploadPath)) fail(`${uploadPath} does not exist.`);
  const tasks = parseUploadText(fs.readFileSync(uploadPath, "utf8"));
  log(`Parsed ${tasks.length} task(s) from uploadtext.md — all marked Done.`);
  if (tasks.length === 0) fail("No TASK blocks found in uploadtext.md; nothing filed.");
  if (tasks.length > 40) fail(`${tasks.length} tasks is over Online Work's 40-task limit; nothing filed.`);
  tasks.forEach((t, i) => log(`  ${i + 1}. [${t.category}/${t.priority}] ${t.title}  ${t.ref}`));

  if (flag("--no-upload")) {
    log("--no-upload: stopping before Online Work.");
    return;
  }

  try {
    const result = await upload(config, tasks);
    if (result.skipped) {
      log(`Not filed: ${result.skipped}`);
      notify("Daily filing — not filed", `${DATE}: ${result.skipped}`);
      return;
    }
    const state = result.dryRun ? "checked (dry run, not saved)" : config.intent === "submitted" ? "SUBMITTED" : "saved as a DRAFT";
    log(`Online Work: ${DATE} ${state} with ${result.saved?.filing?.tasks?.length ?? tasks.length} task(s).`);
    notify("Daily filing — done", `${DATE} ${state}: ${tasks.length} tasks, all Done.`);
  } catch (e) {
    fail(`Online Work refused: ${e.message}`);
  }
}

main().catch((e) => fail(e?.stack ?? String(e)));
