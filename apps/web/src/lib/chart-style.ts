// Chart style for dashboards (fork customization).
//
// Dashboards draw bars and lines with CSS variables, so the look can change
// without touching the charts: a style (gradient, hatched or solid) and a
// palette (the colour scheme's own accents or a preset gradient).

export const CHART_STYLES = ["gradient", "hatched", "solid"] as const;
export type ChartStyle = (typeof CHART_STYLES)[number];

export type ChartPalette = {
  id: string;
  label: string;
  /** Main bars and lines: top/start colour, bottom/end colour. */
  main: [string, string];
  /** The bar that needs attention: the current month, the latest value, the leader. */
  highlight: [string, string];
};

/** "scheme" follows the colour scheme's accent and highlight colours. */
export const CHART_PALETTES: ChartPalette[] = [
  { id: "scheme", label: "Scheme colours", main: ["var(--edgeever-chart-1, #2563eb)", "var(--edgeever-chart-1, #2563eb)"], highlight: ["var(--edgeever-chart-2, #ea7a12)", "var(--edgeever-chart-2, #ea7a12)"] },
  { id: "ocean", label: "Ocean", main: ["#22d3ee", "#2563eb"], highlight: ["#fbbf24", "#f97316"] },
  { id: "aurora", label: "Aurora", main: ["#34d399", "#0ea5e9"], highlight: ["#f472b6", "#a855f7"] },
  { id: "sunset", label: "Sunset", main: ["#fb923c", "#e11d48"], highlight: ["#fde047", "#f59e0b"] },
  { id: "berry", label: "Berry", main: ["#c084fc", "#6366f1"], highlight: ["#fb7185", "#f43f5e"] },
  { id: "forest", label: "Forest", main: ["#a3e635", "#059669"], highlight: ["#facc15", "#ea580c"] },
  { id: "mono", label: "Ink", main: ["#94a3b8", "#334155"], highlight: ["#fb923c", "#ea580c"] },
];

export const DEFAULT_CHART_STYLE: ChartStyle = "gradient";
export const DEFAULT_CHART_PALETTE = "ocean";
const STYLE_KEY = "edgeever.chartStyle";
const PALETTE_KEY = "edgeever.chartPalette";

const read = (key: string) => {
  try { return window.localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string) => {
  try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
};

export const readChartStyle = (): ChartStyle => {
  const stored = read(STYLE_KEY);
  return CHART_STYLES.includes(stored as ChartStyle) ? stored as ChartStyle : DEFAULT_CHART_STYLE;
};
export const readChartPalette = () => {
  const stored = read(PALETTE_KEY);
  return CHART_PALETTES.some((palette) => palette.id === stored) ? stored! : DEFAULT_CHART_PALETTE;
};

const soften = (color: string, amount: number) => `color-mix(in srgb, ${color} ${amount}%, white)`;
const HATCH = "repeating-linear-gradient(135deg, rgb(255 255 255 / 0.3) 0 3px, transparent 3px 7px)";

/** CSS values for one style and palette; exported for tests and previews. */
export const chartVariables = (style: ChartStyle, palette: ChartPalette) => {
  const [mainFrom, mainTo] = palette.main;
  const [highFrom, highTo] = palette.highlight;
  // Scheme colours are one colour: build a soft-to-full gradient from it.
  const from = palette.id === "scheme" ? soften(mainTo, 50) : mainFrom;
  const hiFrom = palette.id === "scheme" ? soften(highTo, 50) : highFrom;
  const fill = (top: string, bottom: string, angle: number) => {
    if (style === "gradient") return `linear-gradient(${angle}deg, ${top}, ${bottom})`;
    if (style === "hatched") return `${HATCH}, ${bottom}`;
    return bottom;
  };
  return {
    "--ee-bar": fill(from, mainTo, 180),
    "--ee-bar-h": fill(mainTo, from, 90),
    "--ee-bar-hl": fill(hiFrom, highTo, 180),
    "--ee-bar-hl-h": fill(highTo, hiFrom, 90),
    "--ee-bar-soft": fill(soften(from, 55), soften(mainTo, 55), 180),
    "--ee-track": style === "hatched"
      ? "repeating-linear-gradient(135deg, hsl(var(--border)) 0 3px, transparent 3px 7px)"
      : "hsl(var(--muted))",
    "--ee-line-from": style === "solid" ? mainTo : from,
    "--ee-line-to": mainTo,
    "--ee-area-opacity": style === "solid" ? "0" : "0.22",
  } as const;
};

/** Apply the chosen chart look to the page, and remember it when asked. */
export const applyChartStyle = (style = readChartStyle(), paletteId = readChartPalette(), persist = false) => {
  if (typeof document === "undefined") return;
  const palette = CHART_PALETTES.find((item) => item.id === paletteId) ?? CHART_PALETTES[1]!;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(chartVariables(style, palette))) root.style.setProperty(name, value);
  root.dataset.chartStyle = style;
  if (persist) {
    write(STYLE_KEY, style);
    write(PALETTE_KEY, palette.id);
  }
};
