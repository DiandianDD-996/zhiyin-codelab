import {
  sourceAnalysisProfiles,
  type SourceAnalysisOptions,
  type SourceContextSummary,
  type SourceCoverage,
  type SourceModule,
  type SourceProjectReportData as Report,
  type SourceUsageSummary,
} from "@codelab/contracts/source";

export interface SourceProjectAnalysis {
  id: string;
  canCancel?: boolean;
  modelUsage?: SourceUsageSummary;
  costSummary?: {
    price: NonNullable<SourceAnalysisOptions["cost"]>;
    knownCny: number;
    reservedCny: number;
    unknownCalls: number;
  } | null;
  analysis_options?: SourceAnalysisOptions | null;
  execution_snapshot?: {
    version: 1;
    model: { model: string };
    context: SourceContextSummary["policy"];
  } | null;
  status: string;
  events: {
    at: string;
    kind: string;
    label: string;
    path?: string;
    count?: number;
    issues?: {
      path: string;
      code: string;
      maximum?: number;
      minimum?: number;
      expected?: string;
      sourcePath?: string;
      start?: number;
      end?: number;
      allowedRanges?: { start: number; end: number }[];
    }[];
    round?: number;
    totalRounds?: number;
  }[];
  report?: {
    report: Report;
    read: Record<string, { start: number; end: number }>;
    readRanges?: Record<string, { start: number; end: number }[]>;
    coverage?: SourceCoverage;
    sourceMap?: (SourceModule & { readFiles: number })[];
    context?: SourceContextSummary;
    changes?: {
      added: string[];
      modified: string[];
      removed: string[];
      unchanged: number;
    };
  };
  code?: string;
  started_at?: string;
  created_at: string;
  finished_at?: string;
}

export interface SourceProjectDetail {
  id: string;
  name: string;
  available: boolean;
  files: { path: string; lines: number }[];
  omitted: { path: string; reason: string }[];
  analyses: SourceProjectAnalysis[];
  modules?: SourceModule[];
}

export interface SourceProjectListItem {
  id: string;
  name: string;
  status: string;
  report_quality?: "complete" | "limited" | "unknown";
  created_at?: string;
  last_analyzed_at?: string | null;
}

export function sourceAnalysisModeLabel(analysis?: SourceProjectAnalysis): string {
  return analysis?.analysis_options
    ? sourceAnalysisProfiles[analysis.analysis_options.mode].label
    : "历史分析";
}
