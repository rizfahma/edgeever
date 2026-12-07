import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, LayoutDashboard, LoaderCircle, Plus, RefreshCw, Search, Settings2, Table2, Trash2, X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  applyTableView, getTableViews, markdownToDoc, parseTableDocument,
  type MemoDetail, type MemoEditSession, type NamedTableView, type TableDocument, type TableField, type TableRecord,
} from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createLocalEditSession, requiresLocalEditSession } from "@/components/editor/editor-pane-helpers";
import { fromIso, isIsoDate, layoutStatusTone, recordTitle, todayIso } from "@/components/table-layouts/layout-helpers";
import { api } from "@/lib/api";
import {
  overviewFallbackText, parseOverviewDocument, requestOpenRecord, selectTableView, serializeOverviewDocument,
  type OverviewDocument, type OverviewWidget, type OverviewWidgetKind, type OverviewWidgetSize,
} from "@/lib/overview-dashboard";
import type { EdgeEverRepository } from "@/lib/repository";

// One page that brings dashboards from several tables together (fork
// customization). Each widget points at a saved view of a table note; the
// pane reads those tables, applies the view and draws a compact card.

type Props = {
  memo: MemoDetail;
  repository: EdgeEverRepository;
  readOnly: boolean;
  onBackToList: () => void;
  onSaved: (memo: MemoDetail) => Promise<void>;
  onOpenNote: (memoId: string, notebookId: string) => void;
};

type Source = { memo: MemoDetail; document: TableDocument | null };

const DONE = /done|complete|closed|resolved|selesai|deployed|finished/i;
const PARKED = /noted|info|fyi|archiv|cancel|reject|duplicate/i;
const ACCENT = { blue: "var(--edgeever-chart-1, #2563EB)", orange: "var(--edgeever-chart-2, #EA7A12)", green: "var(--edgeever-chart-3, #16A34A)" };
const SIZE_CLASS: Record<OverviewWidgetSize, string> = { s: "md:col-span-1", m: "md:col-span-2", l: "md:col-span-2 xl:col-span-4" };
const KIND_LABEL: Record<OverviewWidgetKind, string> = { auto: "Auto", metric: "Number trend", followups: "Follow-ups", summary: "Status summary", list: "Latest records" };

const textOf = (record: TableRecord, field: TableField | undefined) => {
  const value = field ? record.cells[field.id] : undefined;
  return typeof value === "string" ? value : "";
};
const isOpenStatus = (status: string) => !DONE.test(status) && !PARKED.test(status);
const newId = () => `w_${Math.random().toString(36).slice(2, 10)}`;

const resolveKind = (widget: OverviewWidget, view: NamedTableView | undefined): Exclude<OverviewWidgetKind, "auto"> => {
  if (widget.kind !== "auto") return widget.kind;
  if (view?.valueFieldId) return "metric";
  if (view?.layout === "dashboard" && view.groupFieldId) return "summary";
  if (view?.groupFieldId) return "followups";
  return "list";
};

const formatNumber = (value: number, locale: string) => value.toLocaleString(locale, { maximumFractionDigits: 2 });

// Trend line with a soft area under it; colours follow the chart style (lib/chart-style.ts).
function Sparkline({ values }: { values: number[] }) {
  const id = useId().replace(/:/g, "");
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((value, index) => [(index / (values.length - 1)) * 100, 36 - ((value - min) / span) * 30 - 3] as const);
  const points = coords.map(([x, y]) => `${x},${y}`).join(" ");
  const [lastX, lastY] = coords.at(-1)!;
  return (
    <svg viewBox="0 0 100 36" preserveAspectRatio="none" className="h-12 w-full overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`l${id}`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: "var(--ee-line-from, var(--edgeever-chart-1, #2563EB))" }} />
          <stop offset="1" style={{ stopColor: "var(--ee-line-to, var(--edgeever-chart-1, #2563EB))" }} />
        </linearGradient>
        <linearGradient id={`a${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: "var(--ee-line-to, var(--edgeever-chart-1, #2563EB))", stopOpacity: "var(--ee-area-opacity, 0.22)" }} />
          <stop offset="1" style={{ stopColor: "var(--ee-line-to, var(--edgeever-chart-1, #2563EB))", stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <polygon points={`0,36 ${points} 100,36`} fill={`url(#a${id})`} />
      <polyline points={points} fill="none" stroke={`url(#l${id})`} strokeWidth="2.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="1.8" style={{ fill: "var(--ee-line-to, var(--edgeever-chart-1, #2563EB))" }} />
    </svg>
  );
}

export function OverviewDashboardPane({ memo, repository, readOnly, onBackToList, onSaved, onOpenNote }: Props) {
  const { t, i18n } = useTranslation();
  const saved = useMemo(() => parseOverviewDocument(memo.contentMarkdown) ?? { schemaVersion: 1 as const, widgets: [] }, [memo.contentMarkdown]);
  const [draft, setDraft] = useState<OverviewDocument>(saved);
  const [title, setTitle] = useState(memo.title ?? "");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<Record<string, Source | { error: string }>>({});
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const sessionRef = useRef<MemoEditSession | null>(null);
  const memoRef = useRef(memo);
  memoRef.current = memo;
  const widgets = editing ? draft.widgets : saved.widgets;

  useEffect(() => { if (!editing) { setDraft(saved); setTitle(memo.title ?? ""); } }, [saved, memo.title, editing]);

  const memoIds = useMemo(() => [...new Set(widgets.map((widget) => widget.memoId))], [widgets]);
  const load = useCallback(async (ids: string[]) => {
    setLoading(true);
    const entries = await Promise.all(ids.map(async (id) => {
      try {
        const result = await api.getMemo(id).catch(() => repository.getMemo(id));
        return [id, { memo: result.memo, document: parseTableDocument(result.memo.contentMarkdown) }] as const;
      } catch (caught) {
        return [id, { error: caught instanceof Error ? caught.message : "Not found" }] as const;
      }
    }));
    setSources((current) => ({ ...current, ...Object.fromEntries(entries) }));
    setLoadedAt(new Date());
    setLoading(false);
  }, [repository]);
  useEffect(() => { void load(memoIds); }, [load, memoIds.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const openView = (source: Source, viewId: string) => {
    selectTableView(source.memo.id, viewId);
    onOpenNote(source.memo.id, source.memo.notebookId ?? "");
  };
  const openRecord = (source: Source, viewId: string, recordId: string) => {
    selectTableView(source.memo.id, viewId);
    requestOpenRecord(source.memo.id, recordId);
    onOpenNote(source.memo.id, source.memo.notebookId ?? "");
  };

  const startEditing = async () => {
    setError(null);
    const current = memoRef.current;
    try {
      sessionRef.current = requiresLocalEditSession(current)
        ? createLocalEditSession(current)
        : (await api.createMemoEditSession(current.id)).editSession;
      setDraft(saved);
      setTitle(current.title ?? "");
      setEditing(true);
    } catch {
      setError(t("overview.sessionError", { defaultValue: "Could not start editing. Check the connection and try again." }));
    }
  };

  const save = async () => {
    if (!sessionRef.current) return;
    const current = memoRef.current;
    setSaving(true);
    setError(null);
    try {
      const labels = draft.widgets.map((widget) => {
        const source = sources[widget.memoId];
        const document = source && "memo" in source ? source.document : null;
        const view = document ? getTableViews(document).find((item) => item.id === widget.viewId) : undefined;
        const tableTitle = source && "memo" in source ? source.memo.title ?? "" : "";
        return { id: widget.id, label: widget.title ?? [tableTitle, view?.name].filter(Boolean).join(" · ") };
      });
      const markdown = serializeOverviewDocument(draft, labels);
      const result = await repository.updateMemo(current, {
        expectedRevision: current.revision,
        expectedContentHash: current.contentHash,
        editSessionId: sessionRef.current.id,
        title: title.trim() || current.title || "Overview",
        contentJson: markdownToDoc(overviewFallbackText(draft)),
        contentMarkdown: markdown,
        tags: current.tags,
      });
      await onSaved({ ...result.memo, id: current.id });
      setEditing(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("overview.saveError", { defaultValue: "Could not save the dashboard." }));
    } finally {
      setSaving(false);
    }
  };

  const updateWidget = (id: string, change: Partial<OverviewWidget>) =>
    setDraft((current) => ({ ...current, widgets: current.widgets.map((widget) => (widget.id === id ? { ...widget, ...change } : widget)) }));
  const moveWidget = (id: string, step: -1 | 1) => setDraft((current) => {
    const index = current.widgets.findIndex((widget) => widget.id === id);
    const target = index + step;
    if (index < 0 || target < 0 || target >= current.widgets.length) return current;
    const next = [...current.widgets];
    [next[index], next[target]] = [next[target]!, next[index]!];
    return { ...current, widgets: next };
  });

  const today = todayIso();
  const locale = i18n.language;
  const formatDate = (iso: string) => fromIso(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: iso.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });

  const renderWidget = (widget: OverviewWidget) => {
    const source = sources[widget.memoId];
    if (!source) return <p className="py-6 text-center text-sm text-muted-foreground">{t("overview.loading", { defaultValue: "Loading…" })}</p>;
    if ("error" in source || !source.document) {
      return (
        <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <AlertTriangle className="size-4 shrink-0" style={{ color: ACCENT.orange }} />
          {t("overview.missingTable", { defaultValue: "This table could not be opened. It may be in Trash, or it is not a table." })}
        </p>
      );
    }
    const document = source.document;
    const view = getTableViews(document).find((item) => item.id === widget.viewId);
    if (!view) return <p className="py-4 text-sm text-muted-foreground">{t("overview.missingView", { defaultValue: "This view no longer exists. Pick another view in Customize." })}</p>;
    const records = applyTableView(document, document.records, view);
    const kind = resolveKind(widget, view);
    const dateField = document.fields.find((field) => field.id === view.dateFieldId && field.type === "date") ?? document.fields.find((field) => field.type === "date");
    const statusField = document.fields.find((field) => field.id === view.groupFieldId && field.type === "select");
    const dateOf = (record: TableRecord) => { const value = dateField ? record.cells[dateField.id] : undefined; return isIsoDate(value) ? value : null; };

    if (kind === "metric") {
      const valueField = document.fields.find((field) => field.id === view.valueFieldId && field.type === "number")
        ?? document.fields.find((field) => field.type === "number");
      const byDate = new Map<string, { total: number; count: number }>();
      for (const record of records) {
        const value = valueField ? record.cells[valueField.id] : undefined;
        const date = dateOf(record);
        if (typeof value !== "number" || !Number.isFinite(value) || !date) continue;
        const point = byDate.get(date) ?? { total: 0, count: 0 };
        point.total += value; point.count += 1; byDate.set(date, point);
      }
      const points = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, point]) => ({ date, value: point.total / point.count }));
      const latest = points.at(-1);
      const previous = points.at(-2);
      const delta = latest && previous ? latest.value - previous.value : null;
      return (
        <button type="button" onClick={() => openView(source, view.id)} className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg">
          <p className="truncate text-xs text-muted-foreground">{valueField?.name}</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="edgeever-display text-[26px] font-semibold leading-none tabular-nums text-foreground">{latest ? formatNumber(latest.value, locale) : "–"}</span>
            {delta !== null && (
              <span className="text-xs font-medium tabular-nums" style={{ color: delta >= 0 ? ACCENT.green : ACCENT.orange }}>
                {delta >= 0 ? "▲" : "▼"} {formatNumber(Math.abs(delta), locale)}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{latest ? formatDate(latest.date) : t("overview.noValues", { defaultValue: "No values yet" })}</p>
          <div className="mt-2"><Sparkline values={points.slice(-16).map((point) => point.value)} /></div>
        </button>
      );
    }

    if (kind === "summary") {
      const statuses = new Map<string, number>((statusField?.options ?? []).map((option) => [option, 0]));
      for (const record of records) { const status = textOf(record, statusField); if (status) statuses.set(status, (statuses.get(status) ?? 0) + 1); }
      const open = records.filter((record) => isOpenStatus(textOf(record, statusField)));
      const overdue = open.filter((record) => { const date = dateOf(record); return date !== null && date < today; }).length;
      const done = records.filter((record) => DONE.test(textOf(record, statusField))).length;
      const next = open.map((record) => ({ record, date: dateOf(record) })).filter((item) => item.date && item.date >= today).sort((a, b) => a.date!.localeCompare(b.date!))[0];
      const stats = [
        { label: t("overview.records", { defaultValue: "Records" }), value: records.length },
        { label: t("overview.open", { defaultValue: "Open" }), value: open.length },
        { label: t("overview.overdue", { defaultValue: "Past date" }), value: overdue, color: overdue ? ACCENT.orange : undefined },
        { label: t("overview.done", { defaultValue: "Done" }), value: done, color: ACCENT.green },
      ];
      return (
        <div>
          <div className="grid grid-cols-4 gap-2">
            {stats.map((stat) => (
              <div key={stat.label} className="min-w-0 rounded-lg bg-muted/40 px-2.5 py-2">
                <p className="truncate text-[11px] text-muted-foreground">{stat.label}</p>
                <p className="edgeever-display text-lg font-semibold tabular-nums" style={stat.color ? { color: stat.color } : undefined}>{stat.value}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[...statuses.entries()].filter(([, count]) => count > 0).map(([label, count]) => (
              <span key={label} className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${layoutStatusTone(label)}`}>{label} · {count}</span>
            ))}
          </div>
          {next && (
            <button type="button" onClick={() => openRecord(source, view.id, next.record.id)} className="mt-3 flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-muted/50">
              <span className="shrink-0 text-xs text-muted-foreground">{t("overview.next", { defaultValue: "Next" })} · {formatDate(next.date!)}</span>
              <span className="min-w-0 truncate font-medium">{recordTitle(document, next.record)}</span>
            </button>
          )}
        </div>
      );
    }

    const ownerField = document.fields.find((field) => field.type === "text" && /owner|pic|party|assignee/i.test(field.name));
    const groupField = document.fields.find((field) => field.type === "select" && field.id !== statusField?.id && /workstream|project|stream|category/i.test(field.name));
    const limit = widget.size === "l" ? 10 : 6;
    let items: Array<{ record: TableRecord; date: string | null }>;
    if (kind === "followups") {
      items = records.filter((record) => isOpenStatus(textOf(record, statusField)))
        .map((record) => ({ record, date: dateOf(record) }))
        .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
    } else {
      // Latest first, from today backwards: planned future dates belong in follow-ups.
      items = records.map((record) => ({ record, date: dateOf(record) }))
        .filter((item) => !item.date || item.date <= today)
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    }
    const shown = items.slice(0, limit);
    if (!shown.length) return <p className="py-6 text-center text-sm text-muted-foreground">{kind === "followups" ? t("overview.allClear", { defaultValue: "Nothing open. Good work." }) : t("overview.empty", { defaultValue: "No records in this view." })}</p>;
    return (
      <div>
        <ol className="-mx-1 flex flex-col">
          {shown.map(({ record, date }) => {
            const status = textOf(record, statusField);
            const late = kind === "followups" && date !== null && date < today;
            const facts = [textOf(record, groupField), textOf(record, ownerField)].filter(Boolean).join(" · ");
            return (
              <li key={record.id}>
                <button type="button" onClick={() => openRecord(source, view.id, record.id)}
                  className="flex w-full min-w-0 items-center gap-3 rounded-md px-1 py-1.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="flex w-11 shrink-0 flex-col items-center rounded-md border border-border bg-background py-1 leading-none"
                    style={late ? { borderColor: ACCENT.orange } : undefined}>
                    <span className="text-[10px] uppercase text-muted-foreground">{date ? fromIso(date).toLocaleDateString(locale, { month: "short" }) : "—"}</span>
                    <span className="mt-0.5 text-sm font-semibold tabular-nums" style={late ? { color: ACCENT.orange } : undefined}>{date ? Number(date.slice(8, 10)) : ""}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{recordTitle(document, record) || t("pmViews.untitled", { defaultValue: "Untitled" })}</span>
                    {facts && <span className="block truncate text-xs text-muted-foreground">{facts}</span>}
                  </span>
                  {late && <span className="shrink-0 text-[11px] font-medium" style={{ color: ACCENT.orange }}>{t("overview.late", { defaultValue: "Late" })}</span>}
                  {status && <span className={`hidden shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:inline ${layoutStatusTone(status)}`}>{status}</span>}
                </button>
              </li>
            );
          })}
        </ol>
        {items.length > shown.length && (
          <Button type="button" variant="ghost" size="sm" className="mt-1 w-full" onClick={() => openView(source, view.id)}>
            {t("overview.openAll", { defaultValue: "Open all {{count}}", count: items.length })}
          </Button>
        )}
      </div>
    );
  };

  const widgetHeading = (widget: OverviewWidget) => {
    const source = sources[widget.memoId];
    const document = source && "memo" in source ? source.document : null;
    const view = document ? getTableViews(document).find((item) => item.id === widget.viewId) : undefined;
    const tableTitle = source && "memo" in source ? source.memo.title ?? "" : "";
    return { title: widget.title ?? view?.name ?? tableTitle, subtitle: tableTitle, source, view };
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-muted/20">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2 sm:px-5">
        <Button type="button" variant="ghost" size="icon" className="size-8 md:hidden" onClick={onBackToList} aria-label={t("overview.back", { defaultValue: "Back to note list" })}>
          <ChevronLeft className="size-4" />
        </Button>
        <LayoutDashboard className="size-4 text-muted-foreground" aria-hidden="true" />
        {editing ? (
          <Input value={title} onChange={(event) => setTitle(event.target.value)} className="h-8 max-w-sm" aria-label={t("overview.title", { defaultValue: "Dashboard title" })} />
        ) : (
          <h1 className="edgeever-display min-w-0 truncate text-lg font-semibold text-foreground">{memo.title || "Overview"}</h1>
        )}
        <span className="text-xs text-muted-foreground">
          {loadedAt ? t("overview.updated", { defaultValue: "Updated {{time}}", time: loadedAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) }) : ""}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {editing ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setEditing(false); setDraft(saved); }} disabled={saving}>{t("overview.cancel", { defaultValue: "Cancel" })}</Button>
              <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>
                {saving && <LoaderCircle className="size-3.5 animate-spin" />} {t("overview.save", { defaultValue: "Save" })}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => void load(memoIds)} disabled={loading}>
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> {t("overview.refresh", { defaultValue: "Refresh" })}
              </Button>
              {!readOnly && (
                <Button type="button" variant="outline" size="sm" onClick={() => void startEditing()}>
                  <Settings2 className="size-3.5" /> {t("overview.customize", { defaultValue: "Customize" })}
                </Button>
              )}
            </>
          )}
        </div>
      </header>
      {error && <p className="border-b border-border bg-background px-5 py-2 text-sm" style={{ color: ACCENT.orange }}>{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-4 p-4 sm:p-5 md:grid-cols-2 xl:grid-cols-4">
          {widgets.map((widget, index) => {
            const heading = widgetHeading(widget);
            const view = heading.view;
            return (
              <section key={widget.id} aria-label={heading.title} className={`min-w-0 rounded-xl border border-border bg-card p-4 ${SIZE_CLASS[widget.size]}`}>
                <header className="mb-3 flex items-start gap-2">
                  <div className="min-w-0">
                    <h2 className="edgeever-display truncate text-[15px] font-semibold text-foreground">{heading.title}</h2>
                    {heading.subtitle && heading.subtitle !== heading.title && <p className="truncate text-xs text-muted-foreground">{heading.subtitle}</p>}
                  </div>
                  {!editing && heading.source && "memo" in heading.source && view && (
                    <Button type="button" variant="ghost" size="icon" className="ml-auto size-7 shrink-0"
                      aria-label={t("overview.openTable", { defaultValue: "Open the table" })}
                      onClick={() => openView(heading.source as Source, view.id)}>
                      <Table2 className="size-3.5" />
                    </Button>
                  )}
                </header>
                {editing ? (
                  <div className="grid gap-2 text-sm">
                    <Input value={widget.title ?? ""} placeholder={view?.name ?? ""} onChange={(event) => updateWidget(widget.id, { title: event.target.value || undefined })}
                      className="h-8" aria-label={t("overview.widgetTitle", { defaultValue: "Widget title" })} />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select value={widget.kind} onChange={(event) => updateWidget(widget.id, { kind: event.target.value as OverviewWidgetKind })}
                        className="h-8 rounded-md border border-input bg-background px-2 text-sm" aria-label={t("overview.widgetKind", { defaultValue: "Show as" })}>
                        {(Object.keys(KIND_LABEL) as OverviewWidgetKind[]).map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
                      </select>
                      <select value={widget.size} onChange={(event) => updateWidget(widget.id, { size: event.target.value as OverviewWidgetSize })}
                        className="h-8 rounded-md border border-input bg-background px-2 text-sm" aria-label={t("overview.widgetSize", { defaultValue: "Width" })}>
                        <option value="s">Small</option><option value="m">Medium</option><option value="l">Full width</option>
                      </select>
                      <span className="ml-auto flex gap-1">
                        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={index === 0} onClick={() => moveWidget(widget.id, -1)} aria-label={t("overview.moveUp", { defaultValue: "Move earlier" })}><ArrowUp className="size-3.5" /></Button>
                        <Button type="button" variant="ghost" size="icon" className="size-8" disabled={index === widgets.length - 1} onClick={() => moveWidget(widget.id, 1)} aria-label={t("overview.moveDown", { defaultValue: "Move later" })}><ArrowDown className="size-3.5" /></Button>
                        <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => setDraft((current) => ({ ...current, widgets: current.widgets.filter((item) => item.id !== widget.id) }))} aria-label={t("overview.remove", { defaultValue: "Remove widget" })}><Trash2 className="size-3.5" /></Button>
                      </span>
                    </div>
                  </div>
                ) : renderWidget(widget)}
              </section>
            );
          })}
          {editing && <AddWidget onAdd={(widget) => { setDraft((current) => ({ ...current, widgets: [...current.widgets, widget] })); void load([widget.memoId]); }} />}
          {!editing && !widgets.length && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              {t("overview.emptyDashboard", { defaultValue: "No widgets yet. Click Customize, then add views from your tables." })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AddWidget({ onAdd }: { onAdd: (widget: OverviewWidget) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Array<{ id: string; title: string }>>([]);
  const [table, setTable] = useState<{ id: string; title: string; views: NamedTableView[] } | null>(null);
  const [viewId, setViewId] = useState("");
  const [kind, setKind] = useState<OverviewWidgetKind>("auto");

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); return; }
    const timer = window.setTimeout(() => {
      void api.listMemos({ q, limit: 12, includeTotal: false }).then((response) => {
        setResults(response.memos
          .filter((memo) => Boolean((memo as { structuredTable?: unknown }).structuredTable))
          .map((memo) => ({ id: memo.id, title: memo.title?.trim() || "Untitled" })));
      }).catch(() => setResults([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const pick = async (id: string, title: string) => {
    const { memo } = await api.getMemo(id);
    const document = parseTableDocument(memo.contentMarkdown);
    const views = document ? getTableViews(document) : [];
    setTable({ id, title, views });
    setViewId(views[0]?.id ?? "");
    setQuery("");
    setResults([]);
  };

  return (
    <section className="rounded-xl border border-dashed border-border bg-card p-4 md:col-span-2" aria-label={t("overview.addWidget", { defaultValue: "Add a widget" })}>
      <h2 className="edgeever-display mb-3 flex items-center gap-2 text-[15px] font-semibold"><Plus className="size-4" /> {t("overview.addWidget", { defaultValue: "Add a widget" })}</h2>
      {table ? (
        <div className="grid gap-2 text-sm">
          <div className="flex items-center gap-2">
            <Table2 className="size-4 text-muted-foreground" /><span className="min-w-0 flex-1 truncate font-medium">{table.title}</span>
            <Button type="button" variant="ghost" size="icon" className="size-7" onClick={() => setTable(null)} aria-label={t("overview.changeTable", { defaultValue: "Pick another table" })}><X className="size-3.5" /></Button>
          </div>
          <select value={viewId} onChange={(event) => setViewId(event.target.value)} className="h-9 rounded-md border border-input bg-background px-2" aria-label={t("overview.view", { defaultValue: "View" })}>
            {table.views.map((view) => <option key={view.id} value={view.id}>{view.name || t("overview.defaultView", { defaultValue: "Default view" })}</option>)}
          </select>
          <select value={kind} onChange={(event) => setKind(event.target.value as OverviewWidgetKind)} className="h-9 rounded-md border border-input bg-background px-2" aria-label={t("overview.widgetKind", { defaultValue: "Show as" })}>
            {(Object.keys(KIND_LABEL) as OverviewWidgetKind[]).map((item) => <option key={item} value={item}>{KIND_LABEL[item]}</option>)}
          </select>
          <Button type="button" size="sm" disabled={!viewId} onClick={() => {
            const view = table.views.find((item) => item.id === viewId);
            const resolved = resolveKind({ id: "", memoId: table.id, viewId, kind, size: "m" }, view);
            onAdd({ id: newId(), memoId: table.id, viewId, kind, size: resolved === "metric" ? "s" : resolved === "followups" ? "l" : "m" });
            setTable(null);
            setKind("auto");
          }}>{t("overview.add", { defaultValue: "Add" })}</Button>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} className="h-9 pl-8"
              placeholder={t("overview.findTable", { defaultValue: "Find a table" })} aria-label={t("overview.findTable", { defaultValue: "Find a table" })} />
          </div>
          {results.length > 0 && (
            <ul className="overflow-hidden rounded-md border border-border">
              {results.map((result) => (
                <li key={result.id}>
                  <button type="button" onClick={() => void pick(result.id, result.title)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60">
                    <Table2 className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{result.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

