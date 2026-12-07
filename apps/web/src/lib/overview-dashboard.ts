// Overview dashboards (fork customization).
//
// An overview is an ordinary note whose body carries a marker with a small
// JSON config: a list of widgets, each pointing at a view of a table note.
// The web app renders the note as one dashboard that reads those tables; other
// clients see the readable fallback list above the marker.

export const OVERVIEW_MARKER_PREFIX = "<!-- edgeever-overview-v1:";
const MARKER_PATTERN = /<!-- edgeever-overview-v1:([A-Za-z0-9_-]+) -->/;

export const OVERVIEW_WIDGET_KINDS = ["auto", "metric", "followups", "summary", "list"] as const;
export type OverviewWidgetKind = (typeof OVERVIEW_WIDGET_KINDS)[number];
export const OVERVIEW_WIDGET_SIZES = ["s", "m", "l"] as const;
export type OverviewWidgetSize = (typeof OVERVIEW_WIDGET_SIZES)[number];

export type OverviewWidget = {
  id: string;
  memoId: string;
  viewId: string;
  kind: OverviewWidgetKind;
  size: OverviewWidgetSize;
  title?: string;
};

export type OverviewDocument = {
  schemaVersion: 1;
  widgets: OverviewWidget[];
};

const MAX_WIDGETS = 40;

const toBase64Url = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (char) => char.charCodeAt(0)));
};

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const parseWidget = (value: unknown): OverviewWidget | null => {
  if (!isRecord(value)) return null;
  const { id, memoId, viewId, kind, size, title } = value;
  if (typeof id !== "string" || !id || id.length > 80) return null;
  if (typeof memoId !== "string" || !memoId || memoId.length > 120) return null;
  if (typeof viewId !== "string" || !viewId || viewId.length > 120) return null;
  return {
    id, memoId, viewId,
    kind: OVERVIEW_WIDGET_KINDS.includes(kind as OverviewWidgetKind) ? kind as OverviewWidgetKind : "auto",
    size: OVERVIEW_WIDGET_SIZES.includes(size as OverviewWidgetSize) ? size as OverviewWidgetSize : "m",
    ...(typeof title === "string" && title.trim() ? { title: title.trim().slice(0, 120) } : {}),
  };
};

export const hasOverviewMarker = (markdown: string | null | undefined) => Boolean(markdown && MARKER_PATTERN.test(markdown));

export const parseOverviewDocument = (markdown: string | null | undefined): OverviewDocument | null => {
  const match = markdown?.match(MARKER_PATTERN);
  if (!match) return null;
  try {
    const value = JSON.parse(fromBase64Url(match[1]!)) as unknown;
    if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.widgets)) return null;
    const widgets: OverviewWidget[] = [];
    for (const item of value.widgets.slice(0, MAX_WIDGETS)) {
      const widget = parseWidget(item);
      if (widget && !widgets.some((current) => current.id === widget.id)) widgets.push(widget);
    }
    return { schemaVersion: 1, widgets };
  } catch {
    return null;
  }
};

/** Readable body for clients that do not render overviews, followed by the marker. */
export const serializeOverviewDocument = (document: OverviewDocument, labels: Array<{ id: string; label: string }> = []) => {
  const label = (widget: OverviewWidget) => labels.find((item) => item.id === widget.id)?.label ?? widget.title ?? "Table view";
  const lines = [
    "This note is an EdgeEver overview dashboard. Open it in the EdgeEver web app to see the live widgets.",
    "",
    ...document.widgets.map((widget) => `- [${label(widget).replace(/[[\]]/g, "")}](#memo=${widget.memoId})`),
  ];
  return `${lines.join("\n")}\n\n${OVERVIEW_MARKER_PREFIX}${toBase64Url(JSON.stringify({ schemaVersion: 1, widgets: document.widgets.slice(0, MAX_WIDGETS) }))} -->\n`;
};

export const overviewFallbackText = (document: OverviewDocument) => serializeOverviewDocument(document).split(OVERVIEW_MARKER_PREFIX)[0]!.trim();

/** One-shot request for a table note to open a record when it mounts. */
export const OPEN_RECORD_REQUEST_KEY = "edgeever.openRecordRequest";

export const requestOpenRecord = (memoId: string, recordId: string) => {
  try { window.sessionStorage.setItem(OPEN_RECORD_REQUEST_KEY, JSON.stringify({ memoId, recordId, at: Date.now() })); } catch { /* storage unavailable */ }
};

export const takeOpenRecordRequest = (memoId: string) => {
  try {
    const raw = window.sessionStorage.getItem(OPEN_RECORD_REQUEST_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { memoId?: string; recordId?: string; at?: number };
    if (value.memoId !== memoId || typeof value.recordId !== "string") return null;
    window.sessionStorage.removeItem(OPEN_RECORD_REQUEST_KEY);
    return typeof value.at === "number" && Date.now() - value.at < 60_000 ? value.recordId : null;
  } catch {
    return null;
  }
};

export const selectTableView = (memoId: string, viewId: string) => {
  try { window.localStorage.setItem(`edgeever.table-view.v1:${memoId}`, viewId); } catch { /* storage unavailable */ }
};
