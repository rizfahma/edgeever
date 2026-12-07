import { describe, expect, test } from "bun:test";
import { CHART_PALETTES, chartVariables } from "./chart-style.ts";

describe("chart style", () => {
  const ocean = CHART_PALETTES.find((palette) => palette.id === "ocean");
  test("gradient bars run from the light colour to the deep colour", () => {
    expect(chartVariables("gradient", ocean)["--ee-bar"]).toBe("linear-gradient(180deg, #22d3ee, #2563eb)");
    expect(chartVariables("gradient", ocean)["--ee-bar-h"]).toBe("linear-gradient(90deg, #2563eb, #22d3ee)");
  });
  test("solid and hatched styles keep the palette colour", () => {
    expect(chartVariables("solid", ocean)["--ee-bar"]).toBe("#2563eb");
    expect(chartVariables("hatched", ocean)["--ee-bar"]).toMatch(/^repeating-linear-gradient\(.*\), #2563eb$/);
  });
  test("palette ids are unique", () => {
    expect(new Set(CHART_PALETTES.map((palette) => palette.id)).size).toBe(CHART_PALETTES.length);
  });
});
