import { describe, expect, test } from "bun:test";
import { hasOverviewMarker, overviewFallbackText, parseOverviewDocument, serializeOverviewDocument } from "./overview-dashboard.ts";

describe("overview dashboards", () => {
  const document = {
    schemaVersion: 1,
    widgets: [
      { id: "w1", memoId: "memo_a", viewId: "v_online", kind: "auto", size: "s" },
      { id: "w2", memoId: "memo_b", viewId: "v_actions", kind: "followups", size: "l", title: "Follow-ups" },
    ],
  };

  test("round-trips widgets through the note body and keeps a readable list", () => {
    const markdown = serializeOverviewDocument(document, [{ id: "w1", label: "Platform KPIs · Online users" }]);
    expect(hasOverviewMarker(markdown)).toBe(true);
    expect(parseOverviewDocument(markdown)).toEqual(document);
    expect(markdown).toContain("[Platform KPIs · Online users](#memo=memo_a)");
    expect(overviewFallbackText(document)).not.toContain("edgeever-overview-v1");
  });

  test("drops malformed widgets and rejects unknown versions", () => {
    const bad = serializeOverviewDocument({ schemaVersion: 1, widgets: [{ id: "", memoId: "x", viewId: "y" }, { ...document.widgets[0], kind: "nope", size: "xl" }] });
    expect(parseOverviewDocument(bad)?.widgets).toEqual([{ ...document.widgets[0], kind: "auto", size: "m" }]);
    expect(parseOverviewDocument("plain note")).toBeNull();
    expect(parseOverviewDocument("<!-- edgeever-overview-v1:e30 -->")).toBeNull();
  });
});
