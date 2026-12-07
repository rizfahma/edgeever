import { useState } from "react";
import { Check, Palette, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  applyColorScheme, CLASSIC_SCHEME_ID, COLOR_SCHEMES, readColorScheme, readSchemeAccent, schemeById,
} from "@/lib/color-schemes";
import {
  applyChartStyle, CHART_PALETTES, CHART_STYLES, chartVariables, readChartPalette, readChartStyle, type ChartStyle,
} from "@/lib/chart-style";
import { SETTINGS_ITEM_DESCRIPTION_CLASSNAME, SETTINGS_ITEM_ICON_CLASSNAME, SETTINGS_ITEM_TITLE_CLASSNAME } from "./settings-ui";

// Light colour scheme picker (fork customization). Preset palettes come from
// popular editor themes; the accent override recolours charts, focus rings and
// the selection highlight on top of any preset.

const CLASSIC = {
  id: CLASSIC_SCHEME_ID, label: "EdgeEver Classic",
  canvas: "#f5f5f5", surface: "#ffffff", sidebar: "#e7ebef", border: "#e0e0e0", text: "#212121", accent: "#171717", highlight: "#16a06e", success: "#16a06e",
};

export function ColorSchemeSettingsItem() {
  const { t } = useTranslation();
  const [scheme, setScheme] = useState(readColorScheme);
  const [accent, setAccent] = useState(readSchemeAccent);
  const [chartStyle, setChartStyle] = useState(readChartStyle);
  const [chartPalette, setChartPalette] = useState(readChartPalette);
  const changeChart = (style: ChartStyle, palette: string) => {
    setChartStyle(style);
    setChartPalette(palette);
    applyChartStyle(style, palette, true);
  };
  const STYLE_LABEL: Record<ChartStyle, string> = { gradient: "Gradient", hatched: "Hatched", solid: "Solid" };
  const choices = [...COLOR_SCHEMES, CLASSIC];
  const baseAccent = schemeById(scheme)?.accent ?? "#2563eb";

  const choose = (id: string) => {
    setScheme(id);
    applyColorScheme(id, accent, true);
  };
  const changeAccent = (value: string | null) => {
    setAccent(value);
    applyColorScheme(scheme, value, true);
  };

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Palette className={SETTINGS_ITEM_ICON_CLASSNAME} />
        <div className="min-w-0">
          <div className={SETTINGS_ITEM_TITLE_CLASSNAME}>{t("settings.colorSchemeTitle", { defaultValue: "Colour scheme" })}</div>
          <div className={SETTINGS_ITEM_DESCRIPTION_CLASSNAME}>
            {t("settings.colorSchemeDescription", { defaultValue: "Used with the light appearance. Dark mode keeps its own colours." })}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="radiogroup"
        aria-label={t("settings.colorSchemeTitle", { defaultValue: "Colour scheme" })}>
        {choices.map((item) => {
          const selected = item.id === scheme;
          return (
            <button key={item.id} type="button" role="radio" aria-checked={selected} onClick={() => choose(item.id)}
              className="group overflow-hidden rounded-lg border border-border bg-card text-left outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground aria-checked:ring-1 aria-checked:ring-foreground">
              <span className="flex h-14 gap-1.5 p-2" style={{ background: item.canvas }} aria-hidden="true">
                <span className="w-4 rounded-sm" style={{ background: item.sidebar, border: `1px solid ${item.border}` }} />
                <span className="flex flex-1 flex-col gap-1 rounded-sm p-1.5" style={{ background: item.surface, border: `1px solid ${item.border}` }}>
                  <span className="h-1.5 w-3/4 rounded-full" style={{ background: item.text }} />
                  <span className="flex gap-1">
                    <span className="h-1.5 flex-1 rounded-full" style={{ background: item.accent }} />
                    <span className="h-1.5 w-3 rounded-full" style={{ background: item.highlight }} />
                    <span className="h-1.5 w-2 rounded-full" style={{ background: item.success }} />
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-foreground">
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {selected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>
      {scheme !== CLASSIC_SCHEME_ID && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("settings.colorSchemeAccent", { defaultValue: "Accent colour" })}</span>
            <input type="color" value={accent ?? baseAccent} onChange={(event) => changeAccent(event.target.value)}
              className="h-8 w-12 cursor-pointer rounded-md border border-border bg-card p-0.5" />
          </label>
          {accent && (
            <Button type="button" variant="ghost" size="sm" onClick={() => changeAccent(null)}>
              <RotateCcw className="size-3.5" /> {t("settings.colorSchemeAccentReset", { defaultValue: "Use the scheme's accent" })}
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className={SETTINGS_ITEM_TITLE_CLASSNAME}>{t("settings.chartStyleTitle", { defaultValue: "Dashboard charts" })}</span>
          <div className="flex rounded-md border border-border p-0.5 text-xs" role="radiogroup" aria-label={t("settings.chartStyleTitle", { defaultValue: "Dashboard charts" })}>
            {CHART_STYLES.map((style) => (
              <button key={style} type="button" role="radio" aria-checked={chartStyle === style} onClick={() => changeChart(style, chartPalette)}
                className={`rounded px-2.5 py-1 ${chartStyle === style ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                {t(`settings.chartStyle.${style}`, { defaultValue: STYLE_LABEL[style] })}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7" role="radiogroup" aria-label={t("settings.chartPalette", { defaultValue: "Chart colours" })}>
          {CHART_PALETTES.map((palette) => {
            const vars = chartVariables(chartStyle, palette);
            const selected = palette.id === chartPalette;
            return (
              <button key={palette.id} type="button" role="radio" aria-checked={selected} onClick={() => changeChart(chartStyle, palette.id)}
                className="overflow-hidden rounded-lg border border-border bg-card text-left outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground aria-checked:ring-1 aria-checked:ring-foreground">
                <span className="flex h-12 items-end gap-1 px-2 pt-2" aria-hidden="true">
                  {[55, 80, 45, 100, 70].map((height, index) => (
                    <span key={height} className="flex-1 rounded-t-sm" style={{ height: `${height}%`, background: index === 3 ? vars["--ee-bar-hl"] : vars["--ee-bar"] }} />
                  ))}
                </span>
                <span className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-foreground">
                  <span className="min-w-0 flex-1 truncate">{palette.label}</span>
                  {selected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
