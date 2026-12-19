export const VIRTUAL_LINE_THRESHOLD = 300;
export const DEFAULT_CODE_ROW_HEIGHT = 25.2;

export interface VirtualWindowInput {
  totalLines: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight?: number;
  overscan?: number;
  threshold?: number;
}

export interface VirtualWindow {
  virtualized: boolean;
  startIndex: number;
  endIndex: number;
  topSpacer: number;
  bottomSpacer: number;
}

/**
 * 计算大文件代码阅读器的可见渲染窗口：
 * - 行数 <= threshold（默认 300）时不启用虚拟化，保持全量简单 DOM；
 * - 行数 > threshold 时仅渲染可见区及上下 overscan 行缓冲，并用垫片维持真实滚动条。
 */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const total = Math.max(0, Math.floor(input.totalLines));
  const threshold = input.threshold ?? VIRTUAL_LINE_THRESHOLD;
  if (total <= threshold) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: total,
      topSpacer: 0,
      bottomSpacer: 0,
    };
  }
  const rowHeight = Math.max(12, input.rowHeight ?? DEFAULT_CODE_ROW_HEIGHT);
  const overscan = Math.max(0, Math.floor(input.overscan ?? 40));
  const viewportHeight = Math.max(rowHeight, input.viewportHeight || 420);
  const scrollTop = Math.max(0, input.scrollTop);

  const visibleStart = Math.floor(scrollTop / rowHeight);
  const visibleCount = Math.ceil(viewportHeight / rowHeight);
  const startIndex = Math.max(0, Math.min(total, visibleStart - overscan));
  const endIndex = Math.max(startIndex, Math.min(total, visibleStart + visibleCount + overscan));

  return {
    virtualized: true,
    startIndex,
    endIndex,
    topSpacer: Math.round(startIndex * rowHeight),
    bottomSpacer: Math.round((total - endIndex) * rowHeight),
  };
}

/**
 * 计算高亮目标行在代码滚动容器内的理想 scrollTop（保留上方留白）。
 */
export function computeHighlightScrollTop(
  highlightIndex: number,
  rowHeight = DEFAULT_CODE_ROW_HEIGHT,
  topOffset = 80,
): number {
  if (highlightIndex < 0) return 0;
  return Math.max(0, Math.round(highlightIndex * Math.max(12, rowHeight) - topOffset));
}
