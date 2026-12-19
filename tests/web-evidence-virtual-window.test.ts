import { describe, expect, it } from "vitest";
import {
  computeHighlightScrollTop,
  computeVirtualWindow,
  DEFAULT_CODE_ROW_HEIGHT,
  VIRTUAL_LINE_THRESHOLD,
} from "../apps/web/src/lib/evidence-virtual-window";

describe("evidence virtual window calculation", () => {
  it("disables virtualization for files at or below threshold", () => {
    const win = computeVirtualWindow({
      totalLines: VIRTUAL_LINE_THRESHOLD,
      scrollTop: 500,
      viewportHeight: 400,
    });
    expect(win).toEqual({
      virtualized: false,
      startIndex: 0,
      endIndex: VIRTUAL_LINE_THRESHOLD,
      topSpacer: 0,
      bottomSpacer: 0,
    });
  });

  it("slices visible lines with overscan and matching spacers for large files", () => {
    const totalLines = 2000;
    const rowHeight = 25;
    const win = computeVirtualWindow({
      totalLines,
      scrollTop: 2500, // visibleStart = 100
      viewportHeight: 500, // visibleCount = 20
      rowHeight,
      overscan: 30,
    });
    expect(win.virtualized).toBe(true);
    expect(win.startIndex).toBe(70);
    expect(win.endIndex).toBe(150);
    expect(win.topSpacer).toBe(70 * 25);
    expect(win.bottomSpacer).toBe((totalLines - 150) * 25);
  });

  it("clamps safely at start and end scroll boundaries", () => {
    const top = computeVirtualWindow({
      totalLines: 1000,
      scrollTop: -100,
      viewportHeight: 400,
      rowHeight: 20,
      overscan: 20,
    });
    expect(top.startIndex).toBe(0);
    expect(top.topSpacer).toBe(0);

    const bottom = computeVirtualWindow({
      totalLines: 1000,
      scrollTop: 999999,
      viewportHeight: 400,
      rowHeight: 20,
      overscan: 20,
    });
    expect(bottom.endIndex).toBe(1000);
    expect(bottom.bottomSpacer).toBe(0);
    expect(bottom.startIndex).toBeLessThanOrEqual(bottom.endIndex);
  });

  it("computes highlight scrollTop with safe floor at 0", () => {
    expect(computeHighlightScrollTop(-1)).toBe(0);
    expect(computeHighlightScrollTop(1, DEFAULT_CODE_ROW_HEIGHT, 80)).toBe(0);
    expect(computeHighlightScrollTop(100, 25, 80)).toBe(2420);
  });
});
