import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { excludeNotebooks, normalizeOrigin, readSyncConfig } from "./sync-dev-from-production.mjs";

const env = {
  EDGE_EVER_SYNC_SOURCE_URL: "https://edgeever.example.workers.dev/",
  EDGE_EVER_SYNC_SOURCE_TOKEN: " token ",
  EDGE_EVER_SYNC_TARGET_URL: "https://edgeever-dev.example.workers.dev",
  EDGE_EVER_SYNC_TARGET_PASSWORD: "secret",
};

describe("sync dev from production", () => {
  test("reads a complete configuration", () => {
    const config = readSyncConfig({ ...env, EDGE_EVER_SYNC_EXCLUDE_NOTEBOOKS: " nb_a, ,nb_b " });
    expect(config.sourceUrl).toBe("https://edgeever.example.workers.dev");
    expect(config.sourceToken).toBe("token");
    expect(config.targetUsername).toBe("admin");
    expect([...config.excludeNotebookIds]).toEqual(["nb_a", "nb_b"]);
  });

  test("refuses to write into the source instance", () => {
    expect(() => readSyncConfig({ ...env, EDGE_EVER_SYNC_TARGET_URL: "https://edgeever.example.workers.dev/path" }))
      .toThrow("same instance");
  });

  test("requires https origins, the source token and the target password", () => {
    expect(() => normalizeOrigin("http://edgeever.example", "X")).toThrow("https://");
    expect(() => normalizeOrigin("https://user:pass@edgeever.example", "X")).toThrow("https://");
    expect(() => readSyncConfig({ ...env, EDGE_EVER_SYNC_SOURCE_TOKEN: " " })).toThrow("SOURCE_TOKEN");
    expect(() => readSyncConfig({ ...env, EDGE_EVER_SYNC_TARGET_PASSWORD: "" })).toThrow("TARGET_PASSWORD");
  });

  test("skips excluded notebooks with their sub-notebooks, notes and tables", () => {
    const memo = (id, notebookId) => ({ memo: { id, notebookId }, revisions: [], resources: [] });
    const backup = {
      notebooks: [
        { id: "nb_keep", parentId: null },
        { id: "nb_demo", parentId: null },
        { id: "nb_demo_child", parentId: "nb_demo" },
      ],
      memos: [memo("m_keep", "nb_keep"), memo("m_demo", "nb_demo"), memo("m_child", "nb_demo_child")],
      prompts: [],
      tableSnapshots: new Map([["m_keep", []], ["m_child", []]]),
    };
    const result = excludeNotebooks(backup, new Set(["nb_demo"]));
    expect(result.backup.notebooks.map((item) => item.id)).toEqual(["nb_keep"]);
    expect(result.backup.memos.map((item) => item.memo.id)).toEqual(["m_keep"]);
    expect([...result.backup.tableSnapshots.keys()]).toEqual(["m_keep"]);
    expect(result).toMatchObject({ skippedNotebooks: 2, skippedMemos: 2 });
    expect(excludeNotebooks(backup, new Set()).backup).toBe(backup);
  });

  test("the nightly workflow runs only in this fork and keeps secrets out of the file", () => {
    const workflow = readFileSync(new URL("../.github/workflows/sync-dev-from-production.yml", import.meta.url), "utf8");
    expect(workflow).toContain("github.repository == 'rizfahma/edgeever'");
    expect(workflow).toContain("${{ secrets.EDGE_EVER_SYNC_SOURCE_TOKEN }}");
    expect(workflow).toContain("${{ secrets.EDGE_EVER_SYNC_TARGET_PASSWORD }}");
    expect(workflow).toContain("ref: dev");
    expect(workflow).not.toContain("bun-version:");
  });
});
