// Copies a production EdgeEver workspace into a separate dev instance.
//
// Production is read with a read-only API token through the backup protocol.
// The dev instance is written through the same restore endpoints that
// Settings > Backup & Import uses, so dev keeps its own database, bucket and
// password. Production always wins: records with the same EdgeEver ID are
// overwritten on dev; records that exist only on dev are kept.
//
// Required environment:
//   EDGE_EVER_SYNC_SOURCE_URL       production origin (read only)
//   EDGE_EVER_SYNC_SOURCE_TOKEN     production API token: read:memos, read:resources, read:notebooks
//   EDGE_EVER_SYNC_TARGET_URL       dev origin (written)
//   EDGE_EVER_SYNC_TARGET_PASSWORD  dev administrator password
// Optional:
//   EDGE_EVER_SYNC_TARGET_USERNAME  dev administrator username (default: admin)
//   EDGE_EVER_SYNC_EXCLUDE_NOTEBOOKS comma-separated notebook IDs to skip, with their sub-notebooks

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SYNC_DEVICE_ID = "edgeever-nightly-dev-sync";

export const normalizeOrigin = (value, name) => {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`Missing ${name}.`);
  const url = new URL(trimmed);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(`${name} must be an https:// origin without credentials.`);
  }
  return url.origin;
};

export const readSyncConfig = (env = process.env) => {
  const sourceUrl = normalizeOrigin(env.EDGE_EVER_SYNC_SOURCE_URL, "EDGE_EVER_SYNC_SOURCE_URL");
  const targetUrl = normalizeOrigin(env.EDGE_EVER_SYNC_TARGET_URL, "EDGE_EVER_SYNC_TARGET_URL");
  if (sourceUrl === targetUrl) {
    throw new Error("The source and target are the same instance. Refusing to sync.");
  }
  const sourceToken = env.EDGE_EVER_SYNC_SOURCE_TOKEN?.trim();
  if (!sourceToken) throw new Error("Missing EDGE_EVER_SYNC_SOURCE_TOKEN.");
  const targetPassword = env.EDGE_EVER_SYNC_TARGET_PASSWORD;
  if (!targetPassword) throw new Error("Missing EDGE_EVER_SYNC_TARGET_PASSWORD.");
  return {
    sourceUrl,
    sourceToken,
    targetUrl,
    targetUsername: env.EDGE_EVER_SYNC_TARGET_USERNAME?.trim() || "admin",
    targetPassword,
    excludeNotebookIds: new Set(
      (env.EDGE_EVER_SYNC_EXCLUDE_NOTEBOOKS ?? "").split(",").map((id) => id.trim()).filter(Boolean),
    ),
  };
};

/** Removes excluded notebooks, their sub-notebooks, and everything stored in them. */
export const excludeNotebooks = (backup, excludeNotebookIds) => {
  if (!excludeNotebookIds.size) return { backup, skippedNotebooks: 0, skippedMemos: 0 };
  const parentById = new Map(backup.notebooks.map((notebook) => [notebook.id, notebook.parentId ?? null]));
  const isExcluded = (notebookId) => {
    const seen = new Set();
    for (let id = notebookId; id && !seen.has(id); id = parentById.get(id) ?? null) {
      if (excludeNotebookIds.has(id)) return true;
      seen.add(id);
    }
    return false;
  };
  const notebooks = backup.notebooks.filter((notebook) => !isExcluded(notebook.id));
  const memos = backup.memos.filter((item) => !isExcluded(item.memo.notebookId));
  const keptMemoIds = new Set(memos.map((item) => item.memo.id));
  const tableSnapshots = backup.tableSnapshots
    ? new Map([...backup.tableSnapshots].filter(([memoId]) => keptMemoIds.has(memoId)))
    : backup.tableSnapshots;
  return {
    backup: { ...backup, notebooks, memos, tableSnapshots },
    skippedNotebooks: backup.notebooks.length - notebooks.length,
    skippedMemos: backup.memos.length - memos.length,
  };
};

/** Headless copy of apps/web/src/lib/json-backup.ts createWorkspaceBackupSource. */
//
// A read-only API token cannot open the chunked protocol (/api/v1/backups/state
// requires a signed-in user because it covers private AI prompts), so the
// source then falls back to /api/v1/backups/json and skips the AI prompts.
const isAccessRefusal = (error) => error?.status === 401 || error?.status === 403 || error?.status === 404;

const createClientBackupSource = (client, createBackupTableReaders, onSkippedPrompts = () => {}) => {
  let pending;
  const readState = () => pending ??= client.getJsonBackupState()
    .then((state) => state.tableChunks ? state : null)
    .catch((error) => { if (isAccessRefusal(error)) return null; throw error; });
  const read = async (query) => client.getJsonBackupData((await readState()), query);
  const catalog = async (kind) => {
    const items = [];
    let after = "";
    while (after !== null) {
      const page = await read({ kind, after });
      items.push(...page[kind]);
      after = page.nextCursor;
    }
    return items;
  };
  return {
    listNotebooks: async () => await readState() ? { notebooks: await catalog("notebooks") } : client.listNotebooks(),
    listPrompts: async () => {
      if (await readState()) return { prompts: await catalog("prompts") };
      return client.listAiPrompts().catch((error) => {
        if (!isAccessRefusal(error)) throw error;
        onSkippedPrompts();
        return { prompts: [] };
      });
    },
    getResourceResponse: client.getResourceResponse,
    getPage: async (offset, limit, cursor) => {
      const state = await readState();
      if (!state) return client.getJsonBackupPage(offset, limit, cursor);
      const page = await client.getJsonBackupData(state, { kind: "memos", after: cursor ?? "", tableChunks: "1" });
      return {
        ...page,
        totalCount: state.counts.memos,
        tableChunks: true,
        nextOffset: page.nextCursor == null ? null : offset + page.memos.length,
      };
    },
    readRevisions: (memoId, after) => read({ kind: "revisions", memoId, after }),
    ...createBackupTableReaders(read),
    verifyVersion: async () => { if (await readState()) await read({ kind: "check" }); },
  };
};

const logProgress = (label) => {
  let last = -1;
  return ({ completed, total }) => {
    const percent = total ? Math.floor((completed / total) * 100) : 0;
    if (percent >= last + 10 || completed === total) {
      last = percent;
      console.log(`${label}: ${completed}/${total} (${percent}%)`);
    }
  };
};

export const syncDevFromProduction = async (config) => {
  const { createEdgeEverClient } = await import("../packages/client/src/index.ts");
  const { createBackupTableReaders, createEdgeEverZipStream, parseEdgeEverZip, restoreEdgeEverZip } =
    await import("@edgeever/shared/backup-archive");

  const source = createEdgeEverClient({ baseUrl: config.sourceUrl, token: config.sourceToken });
  const sourceHealth = await source.getInstanceHealth();
  console.log(`Source ${config.sourceUrl}: build ${sourceHealth.build ?? "unknown"}, migration ${sourceHealth.migration ?? "unknown"}`);

  let targetToken = null;
  const target = createEdgeEverClient({ baseUrl: config.targetUrl, token: () => targetToken });
  const targetHealth = await target.getInstanceHealth();
  console.log(`Target ${config.targetUrl}: build ${targetHealth.build ?? "unknown"}, migration ${targetHealth.migration ?? "unknown"}`);
  if (sourceHealth.migration && targetHealth.migration && targetHealth.migration < sourceHealth.migration) {
    throw new Error("The target database is older than the source. Deploy the dev branch first.");
  }

  const workDirectory = await mkdtemp(join(tmpdir(), "edgeever-sync-"));
  const archivePath = join(workDirectory, "production.zip");
  try {
    const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    const stream = await createEdgeEverZipStream(
      createClientBackupSource(source, createBackupTableReaders, () => console.log("AI prompts skipped: the read-only token cannot read them.")),
      { edgeeverVersion: version, buildId: sourceHealth.build ?? "sync" },
      logProgress("Export"),
    );
    await Bun.write(archivePath, new Response(stream));
    const archive = Bun.file(archivePath);
    console.log(`Export size: ${(archive.size / 1024 / 1024).toFixed(1)} MB`);

    const parsed = await parseEdgeEverZip(archive);
    const { backup, skippedNotebooks, skippedMemos } = excludeNotebooks(parsed, config.excludeNotebookIds);
    console.log(
      `Backup: ${backup.notebooks.length} notebooks, ${backup.memos.length} notes, ${backup.prompts.length} prompts`
        + (skippedNotebooks ? ` (skipped ${skippedNotebooks} notebooks, ${skippedMemos} notes)` : ""),
    );

    const session = await target.login({
      username: config.targetUsername,
      password: config.targetPassword,
      // A fixed device ID replaces only this job's own earlier session.
      deviceId: SYNC_DEVICE_ID,
    });
    if (!session.sessionToken) throw new Error("The target login did not return a session.");
    targetToken = session.sessionToken;
    try {
      await restoreEdgeEverZip(backup, {
        restoreNotebooks: target.restoreJsonNotebooks,
        restoreMemos: target.restoreJsonMemos,
        tableRestore: target.jsonTableRestore,
        restorePrompts: target.restoreJsonAiPrompts,
        createResourceRestoreSink: target.createJsonResourceRestoreSink,
      }, logProgress("Import"));
    } finally {
      await target.logout().catch(() => undefined);
      targetToken = null;
    }
    console.log("Sync complete.");
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
};

if (import.meta.main) {
  try {
    await syncDevFromProduction(readSyncConfig());
  } catch (error) {
    console.error(`Sync failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
