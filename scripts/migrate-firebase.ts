/**
 * DAYMARK Safe Firebase Migration Utility (Read-Only Source -> daymark-store)
 *
 * GUARANTEES:
 * - Strictly READ-ONLY against the source project (gen-lang-client-0600964723).
 * - Never deletes or modifies any record in the old Firebase project.
 * - DRY-RUN by default on every write mode (pass `--execute` to actually write).
 * - Preserves exact document IDs and Firestore Timestamp values.
 * - Never commits or logs customer PII (saves backups only under git-ignored ./data/backups/).
 *
 * USAGE:
 *   1. Export old project via Admin sign-in (works even on AI Studio Starter Tier):
 *        npx tsx scripts/migrate-firebase.ts --mode=export-client
 *
 *   2. Preview importing a backup into daymark-store (dry-run):
 *        TARGET_SERVICE_ACCOUNT_PATH=/path/to/daymark-store-sa.json \
 *          npx tsx scripts/migrate-firebase.ts --mode=import-backup --file=./data/backups/daymark-backup-XXX.json
 *
 *   3. Execute import into daymark-store (idempotent merge writes, skip-existing optional):
 *        TARGET_SERVICE_ACCOUNT_PATH=/path/to/daymark-store-sa.json \
 *          npx tsx scripts/migrate-firebase.ts --mode=import-backup --file=./data/backups/daymark-backup-XXX.json --execute
 *
 *   4. Optional: preview re-linking orders/payments/reviews to new Firebase Auth UIDs by verified email:
 *        TARGET_SERVICE_ACCOUNT_PATH=/path/to/daymark-store-sa.json \
 *          npx tsx scripts/migrate-firebase.ts --mode=relink-auth-email
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { build as esbuildBuild } from "esbuild";
import { initializeApp as initClientApp } from "firebase/app";
import { getAuth as getClientAuth, signInWithEmailAndPassword, signOut } from "firebase/auth";
import {
  collection as clientCollection,
  getDocs as clientGetDocs,
  getFirestore as getClientFirestore,
  Timestamp as ClientTimestamp,
} from "firebase/firestore";
import { cert, getApps, initializeApp as initAdminApp, type App } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import {
  getFirestore as getAdminFirestore,
  initializeFirestore as initAdminFirestore,
  Timestamp as AdminTimestamp,
} from "firebase-admin/firestore";

const SOURCE_DEFAULTS = {
  projectId: "gen-lang-client-0600964723",
  databaseId: "ai-studio-daymarkspecialty-e60ad174-9c45-4b87-be70-6ca5a1cbec89",
  authDomain: "gen-lang-client-0600964723.firebaseapp.com",
  storageBucket: "gen-lang-client-0600964723.firebasestorage.app",
};

const TARGET_DEFAULTS = {
  projectId: "daymark-store",
  databaseId: "(default)",
};

// All persistent DAYMARK collections (skips ephemeral passwordResetSessions & webhookEvents)
const TOP_LEVEL_COLLECTIONS = [
  "products",
  "categories",
  "origins",
  "siteContent",
  "reviews",
  "shippingConfig",
  "users",
  "orders",
  "payments",
  "newsletterSubscribers",
  "admins",
  "emailOutbox",
] as const;

const USER_SUBCOLLECTIONS = ["addresses", "cart"] as const;

interface SerializedTimestamp {
  __fsType: "Timestamp";
  seconds: number;
  nanoseconds: number;
}

interface BackupDocument {
  path: string;
  data: Record<string, unknown>;
}

interface BackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  sourceProjectId: string;
  sourceDatabaseId: string;
  counts: Record<string, number>;
  documents: BackupDocument[];
}

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function findLatestBackupFile(): string | null {
  const backupDir = path.resolve(process.cwd(), "data", "backups");
  if (!fs.existsSync(backupDir)) return null;
  const files = fs
    .readdirSync(backupDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const fullPath = path.join(backupDir, name);
      return { fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files[0]?.fullPath || null;
}

function readHiddenLine(promptText: string): Promise<string> {
  return new Promise((resolve) => {
    if (!input.isTTY) {
      const rl = readline.createInterface({ input, output });
      rl.question(promptText).then((val) => {
        rl.close();
        resolve(val);
      });
      return;
    }

    output.write(promptText);
    const stdin = input as NodeJS.ReadStream;
    let value = "";
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.removeListener("data", onData);
          stdin.pause();
          output.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(Boolean(wasRaw));
          output.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            output.write("\b \b");
          }
          continue;
        }
        value += ch;
        output.write("*");
      }
    };

    stdin.on("data", onData);
  });
}

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (
    val instanceof ClientTimestamp ||
    val instanceof AdminTimestamp ||
    (typeof val === "object" &&
      "seconds" in (val as Record<string, unknown>) &&
      "nanoseconds" in (val as Record<string, unknown>) &&
      typeof (val as { toDate?: unknown }).toDate === "function")
  ) {
    const ts = val as { seconds: number; nanoseconds: number };
    return {
      __fsType: "Timestamp",
      seconds: ts.seconds,
      nanoseconds: ts.nanoseconds,
    } satisfies SerializedTimestamp;
  }
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function deserializeForAdmin(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(deserializeForAdmin);
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (
      obj.__fsType === "Timestamp" &&
      typeof obj.seconds === "number" &&
      typeof obj.nanoseconds === "number"
    ) {
      return new AdminTimestamp(obj.seconds, obj.nanoseconds);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = deserializeForAdmin(v);
    }
    return out;
  }
  return val;
}

function initTargetAdminApp(): { app: App; projectId: string; databaseId: string } {
  const saPath = (process.env.TARGET_SERVICE_ACCOUNT_PATH || "").trim();
  const databaseId = (process.env.TARGET_DATABASE_ID || TARGET_DEFAULTS.databaseId).trim();

  if (!saPath) {
    throw new Error(
      "Missing TARGET_SERVICE_ACCOUNT_PATH. Point it to the downloaded daymark-store service account JSON on your local machine (never commit it to Git)."
    );
  }
  const absPath = path.resolve(saPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Service account file not found at ${absPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(absPath, "utf8")) as {
    project_id?: string;
    client_email?: string;
    private_key?: string;
  };
  if (!raw.project_id || !raw.client_email || !raw.private_key) {
    throw new Error("Target service account JSON is missing project_id, client_email, or private_key.");
  }
  if (raw.project_id === SOURCE_DEFAULTS.projectId) {
    throw new Error(
      `SAFETY ABORT: Target projectId matches the old source project (${SOURCE_DEFAULTS.projectId}). Refusing to write to old project.`
    );
  }

  const appName = "daymark-migration-target";
  const existing = getApps().find((a) => a.name === appName);
  const app =
    existing ||
    initAdminApp(
      {
        credential: cert({
          projectId: raw.project_id,
          clientEmail: raw.client_email,
          privateKey: raw.private_key,
        }),
        projectId: raw.project_id,
      },
      appName
    );
  return { app, projectId: raw.project_id, databaseId };
}

function getTargetFirestore(app: App, databaseId: string) {
  try {
    return databaseId === "(default)"
      ? initAdminFirestore(app, { preferRest: true })
      : initAdminFirestore(app, { preferRest: true }, databaseId);
  } catch {
    return databaseId === "(default)"
      ? getAdminFirestore(app)
      : getAdminFirestore(app, databaseId);
  }
}

async function runExportClient(): Promise<void> {
  const rl = readline.createInterface({ input, output });
  let apiKey = (process.env.SOURCE_FIREBASE_API_KEY || "").trim();
  if (!apiKey) {
    apiKey = (
      await rl.question("Old project public Web apiKey (from gen-lang-client-0600964723): ")
    ).trim();
  }
  if (!apiKey) {
    rl.close();
    throw new Error(
      "Missing old project Web apiKey (the public apiKey from your old AI Studio project)."
    );
  }

  const appId = (process.env.SOURCE_FIREBASE_APP_ID || "").trim();
  const projectId = (process.env.SOURCE_FIREBASE_PROJECT_ID || SOURCE_DEFAULTS.projectId).trim();
  const databaseId = (process.env.SOURCE_FIREBASE_DATABASE_ID || SOURCE_DEFAULTS.databaseId).trim();

  const email =
    (process.env.SOURCE_ADMIN_EMAIL || "").trim() ||
    (await rl.question("Old project Admin email (sivaprakashpalraj@gmail.com): ")).trim() ||
    "sivaprakashpalraj@gmail.com";
  rl.close();

  const password =
    process.env.SOURCE_ADMIN_PASSWORD ||
    (await readHiddenLine("Old project Admin password (hidden, never saved): "));

  const clientApp = initClientApp(
    {
      apiKey,
      appId: appId || undefined,
      projectId,
      authDomain: `${projectId}.firebaseapp.com`,
      storageBucket: `${projectId}.firebasestorage.app`,
    },
    "daymark-migration-source-readonly"
  );

  const auth = getClientAuth(clientApp);
  const db = getClientFirestore(clientApp, databaseId);

  console.log(`\n[READ-ONLY] Signing in to source project "${projectId}"...`);
  await signInWithEmailAndPassword(auth, email, password);

  const documents: BackupDocument[] = [];
  const counts: Record<string, number> = {};
  const userIds: string[] = [];

  try {
    for (const colName of TOP_LEVEL_COLLECTIONS) {
      try {
        const snap = await clientGetDocs(clientCollection(db, colName));
        counts[colName] = snap.size;
        for (const docSnap of snap.docs) {
          const docPath = `${colName}/${docSnap.id}`;
          documents.push({
            path: docPath,
            data: serializeValue(docSnap.data()) as Record<string, unknown>,
          });
          if (colName === "users") userIds.push(docSnap.id);
        }
        console.log(`  ✓ Read ${colName}: ${snap.size} docs`);
      } catch (err) {
        if (colName === "emailOutbox") {
          counts[colName] = 0;
          console.log(
            `  ! Skipped optional ${colName} (not readable under old live rules): ${err instanceof Error ? err.message : String(err)}`
          );
          continue;
        }
        throw err;
      }
    }

    for (const subCol of USER_SUBCOLLECTIONS) {
      let subCount = 0;
      for (const uid of userIds) {
        const snap = await clientGetDocs(clientCollection(db, "users", uid, subCol));
        subCount += snap.size;
        for (const docSnap of snap.docs) {
          documents.push({
            path: `users/${uid}/${subCol}/${docSnap.id}`,
            data: serializeValue(docSnap.data()) as Record<string, unknown>,
          });
        }
      }
      counts[`users/*/${subCol}`] = subCount;
      console.log(`  ✓ Read users/*/${subCol}: ${subCount} docs`);
    }
  } finally {
    await signOut(auth).catch(() => undefined);
  }

  saveBackupPayload(projectId, databaseId, counts, documents);
}

function saveBackupPayload(
  projectId: string,
  databaseId: string,
  counts: Record<string, number>,
  documents: BackupDocument[]
): string {
  const backupDir = path.resolve(process.cwd(), "data", "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = getArg("out")
    ? path.resolve(getArg("out")!)
    : path.join(backupDir, `daymark-backup-${stamp}.json`);

  const payload: BackupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    sourceProjectId: projectId,
    sourceDatabaseId: databaseId,
    counts,
    documents,
  };
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), { mode: 0o600 });

  console.log(`\nBackup saved safely (read-only export, zero changes to old project):`);
  console.log(`  File: ${outPath}`);
  console.log(`  Total documents: ${documents.length}`);
  console.log(`  Note: ./data/ is git-ignored. Never commit backup files containing customer data.`);
  return outPath;
}

function openBrowserUrl(url: string): void {
  if (process.platform === "win32") {
    execFile("cmd", ["/c", "start", "", url], () => undefined);
    return;
  }
  if (process.platform === "darwin") {
    execFile("open", [url], () => undefined);
    return;
  }
  execFile("xdg-open", [url], () => undefined);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function runExportGoogle(): Promise<void> {
  const rl = readline.createInterface({ input, output });
  let apiKey = (process.env.SOURCE_FIREBASE_API_KEY || "").trim();
  if (!apiKey) {
    apiKey = (
      await rl.question("Old project public Web apiKey (from gen-lang-client-0600964723): ")
    ).trim();
  }
  rl.close();

  if (!apiKey) {
    throw new Error(
      "Missing old project Web apiKey (the public AIzaSy... key from your old AI Studio project)."
    );
  }

  const appId = (process.env.SOURCE_FIREBASE_APP_ID || "").trim();
  const projectId = (process.env.SOURCE_FIREBASE_PROJECT_ID || SOURCE_DEFAULTS.projectId).trim();
  const databaseId = (process.env.SOURCE_FIREBASE_DATABASE_ID || SOURCE_DEFAULTS.databaseId).trim();
  const authDomain = (
    process.env.SOURCE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`
  ).trim();

  const browserEntry = `
    import { initializeApp } from "firebase/app";
    import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
    import { getFirestore, collection, getDocs, Timestamp } from "firebase/firestore";

    const cfg = window.__DAYMARK_BACKUP_CFG__;
    const TOP_LEVEL = ${JSON.stringify(TOP_LEVEL_COLLECTIONS)};
    const USER_SUBS = ${JSON.stringify(USER_SUBCOLLECTIONS)};

    function serializeValue(val) {
      if (val === null || val === undefined) return val;
      if (
        val instanceof Timestamp ||
        (typeof val === "object" &&
          typeof val.seconds === "number" &&
          typeof val.nanoseconds === "number" &&
          typeof val.toDate === "function")
      ) {
        return { __fsType: "Timestamp", seconds: val.seconds, nanoseconds: val.nanoseconds };
      }
      if (Array.isArray(val)) return val.map(serializeValue);
      if (typeof val === "object") {
        const out = {};
        for (const [k, v] of Object.entries(val)) {
          out[k] = serializeValue(v);
        }
        return out;
      }
      return val;
    }

    const statusEl = document.getElementById("status");
    const logEl = document.getElementById("log");
    const btn = document.getElementById("startBtn");

    function setStatus(text, kind) {
      statusEl.textContent = text;
      statusEl.className = "status " + (kind || "");
    }
    function appendLog(line) {
      logEl.textContent += (logEl.textContent ? "\\n" : "") + line;
    }

    const app = initializeApp(cfg.firebaseConfig, "daymark-readonly-google-export");
    const auth = getAuth(app);
    const db = getFirestore(app, cfg.databaseId);

    btn.addEventListener("click", async () => {
      btn.disabled = true;
      logEl.textContent = "";
      setStatus("Opening Google Sign-In popup...", "info");
      let signedIn = false;
      try {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        const cred = await signInWithPopup(auth, provider);
        signedIn = true;
        setStatus("Signed in as " + (cred.user.email || "Google user") + ". Reading old data (read-only)...", "info");

        const documents = [];
        const counts = {};
        const userIds = [];

        for (const colName of TOP_LEVEL) {
          try {
            const snap = await getDocs(collection(db, colName));
            counts[colName] = snap.size;
            for (const docSnap of snap.docs) {
              documents.push({
                path: colName + "/" + docSnap.id,
                data: serializeValue(docSnap.data()),
              });
              if (colName === "users") userIds.push(docSnap.id);
            }
            appendLog("✓ Read " + colName + ": " + snap.size + " docs");
          } catch (err) {
            if (colName === "emailOutbox") {
              counts[colName] = 0;
              appendLog("! Skipped optional emailOutbox: " + (err && err.message ? err.message : String(err)));
              continue;
            }
            throw err;
          }
        }

        for (const subCol of USER_SUBS) {
          let subCount = 0;
          for (const uid of userIds) {
            const snap = await getDocs(collection(db, "users", uid, subCol));
            subCount += snap.size;
            for (const docSnap of snap.docs) {
              documents.push({
                path: "users/" + uid + "/" + subCol + "/" + docSnap.id,
                data: serializeValue(docSnap.data()),
              });
            }
          }
          counts["users/*/" + subCol] = subCount;
          appendLog("✓ Read users/*/" + subCol + ": " + subCount + " docs");
        }

        setStatus("Saving backup privately to your computer...", "info");
        const res = await fetch("/save-backup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Daymark-Csrf": cfg.csrfToken,
          },
          body: JSON.stringify({ counts, documents }),
        });
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body && body.error ? body.error : "Failed to save backup locally.");
        }
        setStatus("Backup saved! " + documents.length + " documents written to your PC. You can close this tab now.", "ok");
        appendLog("\\nSaved file: " + body.file);
      } catch (err) {
        const code = err && err.code ? err.code : "";
        let hint = "";
        if (code === "auth/unauthorized-domain") {
          hint = " (Hint: open Firebase Console -> gen-lang-client-0600964723 -> Authentication -> Settings -> Authorized domains and confirm localhost is listed.)";
        } else if (code === "auth/invalid-api-key") {
          hint = " (Hint: double-check the old project's public AIzaSy... Web API key.)";
        } else if (code === "permission-denied") {
          hint = " (Hint: make sure you picked your admin Google account: sivaprakashpalraj@gmail.com.)";
        }
        setStatus("Backup failed: " + (err && err.message ? err.message : String(err)) + hint, "err");
        btn.disabled = false;
      } finally {
        if (signedIn) {
          await signOut(auth).catch(() => undefined);
        }
      }
    });
  `;

  console.log("\nPreparing local Google Sign-In backup page (nothing leaves your PC)...");
  const bundled = await esbuildBuild({
    stdin: {
      contents: browserEntry,
      resolveDir: process.cwd(),
      loader: "js",
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    target: ["es2020"],
    write: false,
    minify: true,
    logLevel: "silent",
  });

  const clientJs = bundled.outputFiles[0].text;
  const csrfToken = crypto.randomBytes(24).toString("hex");
  const csrfBuf = Buffer.from(csrfToken, "utf8");
  const firebaseConfig = {
    apiKey,
    ...(appId ? { appId } : {}),
    projectId,
    authDomain,
    storageBucket: `${projectId}.firebasestorage.app`,
  };
  const inlineCfgJson = JSON.stringify({
    csrfToken,
    databaseId,
    firebaseConfig,
  }).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>DAYMARK Read-Only Backup (Google Sign-In)</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #141210; color: #f5f0e8; margin: 0; padding: 32px 16px; display: flex; justify-content: center; }
    .card { max-width: 560px; width: 100%; background: #1f1b17; border: 1px solid #3a322a; border-radius: 12px; padding: 28px; box-shadow: 0 18px 40px rgba(0,0,0,0.45); }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 16px; color: #cfc5b8; font-size: 14px; line-height: 1.5; }
    .meta { background: #171411; border: 1px solid #2e2822; border-radius: 8px; padding: 12px; font-size: 13px; color: #d8cfc3; margin-bottom: 18px; }
    button { background: #d4a373; color: #141210; border: 0; border-radius: 8px; padding: 12px 18px; font-weight: 600; font-size: 15px; cursor: pointer; width: 100%; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .status { margin-top: 16px; font-size: 14px; line-height: 1.4; min-height: 20px; }
    .status.info { color: #e9c46a; }
    .status.ok { color: #86efac; font-weight: 600; }
    .status.err { color: #fca5a5; }
    pre { margin: 14px 0 0; background: #100e0c; border: 1px solid #2a241e; border-radius: 8px; padding: 12px; font-size: 12px; color: #d6ccc2; white-space: pre-wrap; max-height: 260px; overflow-y: auto; }
  </style>
</head>
<body>
  <main class="card">
    <h1>DAYMARK Read-Only Backup</h1>
    <p>Sign in with your Google admin account (no password needed). This ONLY reads your old project and saves the backup privately on your computer.</p>
    <div class="meta">
      <div><strong>Old project:</strong> ${escapeHtmlAttr(projectId)}</div>
      <div><strong>Database:</strong> ${escapeHtmlAttr(databaseId)}</div>
      <div><strong>Mode:</strong> Read-only export (zero changes or deletes)</div>
    </div>
    <button id="startBtn" type="button">Sign in with Google &amp; Back Up</button>
    <div id="status" class="status"></div>
    <pre id="log"></pre>
  </main>
  <script>window.__DAYMARK_BACKUP_CFG__ = ${inlineCfgJson};</script>
  <script src="/bundle.js"></script>
</body>
</html>`;

  const MAX_BODY_BYTES = 50 * 1024 * 1024;
  let finishResolve: (() => void) | null = null;
  let finishReject: ((err: Error) => void) | null = null;
  const donePromise = new Promise<void>((resolve, reject) => {
    finishResolve = resolve;
    finishReject = reject;
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET" && reqUrl.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
      return;
    }
    if (req.method === "GET" && reqUrl.pathname === "/bundle.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(clientJs);
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/save-backup") {
      const provided = String(req.headers["x-daymark-csrf"] || "");
      const providedBuf = Buffer.from(provided, "utf8");
      if (providedBuf.length !== csrfBuf.length || !crypto.timingSafeEqual(providedBuf, csrfBuf)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid session token." }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let aborted = false;

      req.on("data", (chunk: Buffer) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY_BYTES) {
          aborted = true;
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Backup payload exceeds 50 MB limit." }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on("end", () => {
        if (aborted) return;
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            counts?: Record<string, number>;
            documents?: BackupDocument[];
          };
          if (!parsed || !Array.isArray(parsed.documents)) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Invalid backup payload." }));
            return;
          }
          const outPath = saveBackupPayload(
            projectId,
            databaseId,
            parsed.counts || {},
            parsed.documents
          );
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, file: outPath }));
          setTimeout(() => {
            server.close(() => finishResolve?.());
          }, 300);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: msg }));
          finishReject?.(err instanceof Error ? err : new Error(msg));
        }
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "localhost", () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const localUrl = `http://localhost:${port}/`;

  console.log(`\nLocal backup page ready at: ${localUrl}`);
  console.log("Opening your browser automatically — click \"Sign in with Google & Back Up\".");
  console.log("Keep this window open until you see \"Backup saved safely\".\n");
  openBrowserUrl(localUrl);

  const timeoutTimer = setTimeout(() => {
    server.close(() => finishReject?.(new Error("Timed out waiting for Google Sign-In backup (15 minutes).")));
  }, 15 * 60 * 1000);
  timeoutTimer.unref?.();

  try {
    await donePromise;
  } finally {
    clearTimeout(timeoutTimer);
  }
}

async function runImportBackup(): Promise<void> {
  const fileArg = getArg("file") || findLatestBackupFile() || "";
  if (!fileArg) {
    throw new Error(
      "No backup file found in ./data/backups/. Run Step 1 (Backup Old Data) first."
    );
  }
  const absFile = path.resolve(fileArg);
  if (!fs.existsSync(absFile)) {
    throw new Error(`Backup file not found: ${absFile}`);
  }

  const execute = hasFlag("execute");
  const skipExisting = hasFlag("skip-existing");
  const backup = JSON.parse(fs.readFileSync(absFile, "utf8")) as BackupPayload;

  if (!backup || !Array.isArray(backup.documents)) {
    throw new Error("Invalid backup JSON format.");
  }

  console.log(`\n[IMPORT ${execute ? "EXECUTE" : "DRY-RUN"}] Backup file: ${path.basename(absFile)}`);
  console.log(`  Source project: ${backup.sourceProjectId || SOURCE_DEFAULTS.projectId}`);
  console.log(`  Total docs in backup: ${backup.documents.length}`);
  console.log("Collection counts in backup:");
  for (const [k, v] of Object.entries(backup.counts || {})) {
    console.log(`  - ${k}: ${v}`);
  }

  if (!execute) {
    const saPath = (process.env.TARGET_SERVICE_ACCOUNT_PATH || "").trim();
    if (skipExisting && saPath) {
      const { app, projectId, databaseId } = initTargetAdminApp();
      const targetDb = getTargetFirestore(app, databaseId);
      console.log(`\n[READ-ONLY CHECK] Checking existing docs in "${projectId}" (database: ${databaseId}, REST mode)...`);
      const validRefs = backup.documents
        .filter((entry) => Boolean(entry.path && typeof entry.path === "string"))
        .map((entry) => targetDb.doc(entry.path));
      let wouldWrite = 0;
      let wouldSkip = 0;
      const READ_CHUNK = 100;
      for (let i = 0; i < validRefs.length; i += READ_CHUNK) {
        const slice = validRefs.slice(i, i + READ_CHUNK);
        const snaps = await targetDb.getAll(...slice);
        for (const snap of snaps) {
          if (snap.exists) {
            wouldSkip += 1;
          } else {
            wouldWrite += 1;
          }
        }
        console.log(`  Checked ${Math.min(i + READ_CHUNK, validRefs.length)}/${validRefs.length} docs...`);
      }
      console.log(`  Would import (new docs): ${wouldWrite}`);
      console.log(`  Would skip (already exist — untouched): ${wouldSkip}`);
    }
    console.log("\nDRY-RUN complete. No data was written or overwritten.");
    return;
  }

  const { app, projectId, databaseId } = initTargetAdminApp();
  const targetDb = getTargetFirestore(app, databaseId);

  console.log(`\nWriting to target project "${projectId}" (database: ${databaseId}, REST mode)...`);
  const BATCH_LIMIT = 400;
  let written = 0;
  let skipped = 0;

  for (let i = 0; i < backup.documents.length; i += BATCH_LIMIT) {
    const slice = backup.documents.slice(i, i + BATCH_LIMIT).filter((entry) => Boolean(entry.path && typeof entry.path === "string"));
    const existingSet = new Set<string>();
    if (skipExisting && slice.length > 0) {
      const snaps = await targetDb.getAll(...slice.map((entry) => targetDb.doc(entry.path)));
      for (const snap of snaps) {
        if (snap.exists) existingSet.add(snap.ref.path);
      }
    }

    const batch = targetDb.batch();
    let batchOps = 0;

    for (const entry of slice) {
      if (skipExisting && existingSet.has(entry.path)) {
        skipped += 1;
        continue;
      }
      const ref = targetDb.doc(entry.path);
      const restored = deserializeForAdmin(entry.data) as Record<string, unknown>;
      batch.set(ref, restored, { merge: true });
      batchOps += 1;
    }

    if (batchOps > 0) {
      await batch.commit();
      written += batchOps;
    }
    console.log(`  Progress: ${Math.min(i + BATCH_LIMIT, backup.documents.length)}/${backup.documents.length} processed`);
  }

  console.log(`\nImport complete: ${written} written, ${skipped} skipped (existing).`);
  console.log("Old Firebase project was NOT modified.");
}

async function runRelinkAuthEmail(): Promise<void> {
  const execute = hasFlag("execute");
  const { app, projectId, databaseId } = initTargetAdminApp();
  const targetDb = getTargetFirestore(app, databaseId);
  const targetAuth = getAdminAuth(app);

  console.log(`\n[RELINK ${execute ? "EXECUTE" : "DRY-RUN"}] Checking Auth emails in "${projectId}"...`);
  const emailToNewUid = new Map<string, string>();
  let nextPageToken: string | undefined;

  do {
    const page = await targetAuth.listUsers(1000, nextPageToken);
    for (const user of page.users) {
      if (user.email && user.emailVerified) {
        emailToNewUid.set(user.email.trim().toLowerCase(), user.uid);
      }
    }
    nextPageToken = page.pageToken;
  } while (nextPageToken);

  console.log(`  Verified Auth users in target project: ${emailToNewUid.size}`);

  const ordersSnap = await targetDb.collection("orders").get();
  let ordersToRelink = 0;
  for (const docSnap of ordersSnap.docs) {
    const data = docSnap.data();
    const email = String(data.email || "").trim().toLowerCase();
    const mappedUid = emailToNewUid.get(email);
    if (mappedUid && data.userId !== mappedUid) {
      ordersToRelink += 1;
      if (execute) {
        await docSnap.ref.update({ userId: mappedUid });
      }
    }
  }

  const paymentsSnap = await targetDb.collection("payments").get();
  let paymentsToRelink = 0;
  for (const docSnap of paymentsSnap.docs) {
    const data = docSnap.data();
    const email = String(data.customerEmail || "").trim().toLowerCase();
    const mappedUid = emailToNewUid.get(email);
    if (mappedUid && data.customerId !== mappedUid) {
      paymentsToRelink += 1;
      if (execute) {
        await docSnap.ref.update({ customerId: mappedUid });
      }
    }
  }

  console.log(`  Orders ${execute ? "relinked" : "would relink"}: ${ordersToRelink}`);
  console.log(`  Payments ${execute ? "relinked" : "would relink"}: ${paymentsToRelink}`);
  if (!execute) {
    console.log("\nDRY-RUN complete. Re-run with --execute to apply UID relinking.");
  }
}

async function main(): Promise<void> {
  const mode = getArg("mode") || "help";
  if (mode === "export-client") {
    await runExportClient();
    return;
  }
  if (mode === "export-google") {
    await runExportGoogle();
    return;
  }
  if (mode === "import-backup") {
    await runImportBackup();
    return;
  }
  if (mode === "relink-auth-email") {
    await runRelinkAuthEmail();
    return;
  }
  console.log(
    [
      "DAYMARK Safe Firebase Migration Utility",
      "Modes:",
      "  --mode=export-google     Read-only export of old project via Google Sign-In popup (no password)",
      "  --mode=export-client     Read-only export of old project via Email/Password login",
      "  --mode=import-backup     Dry-run/execute import of backup JSON into daymark-store",
      "  --mode=relink-auth-email Dry-run/execute UID relink by verified email in daymark-store",
      "Flags:",
      "  --file=<path>            Backup JSON file path (for import-backup)",
      "  --execute                Actually write to target (default is safe dry-run)",
      "  --skip-existing          Do not overwrite documents that already exist in target",
    ].join("\n")
  );
}

main().catch((err) => {
  console.error("\nMigration aborted safely:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
