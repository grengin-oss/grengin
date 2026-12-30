// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// Paging for the composer's Tools menu: connectors and skills each show a few
// rows at a time, with their own "Load more".

export type ToolSection = 'connectors' | 'skills';
export type ToolRowLimits = Record<ToolSection, number>;

export const TOOL_ROWS_STEP = 5;

/** The limits a freshly opened menu starts from. */
export function initialToolRowLimits(): ToolRowLimits {
  return { connectors: TOOL_ROWS_STEP, skills: TOOL_ROWS_STEP };
}

/** The limits after "Load more" in one section; the other section is unchanged. */
export function loadMoreRows(limits: ToolRowLimits, section: ToolSection): ToolRowLimits {
  return { ...limits, [section]: limits[section] + TOOL_ROWS_STEP };
}

export function visibleRows<T>(rows: T[], limit: number): T[] {
  return rows.slice(0, limit);
}

/** Whether rows are still hidden, i.e. the section needs its "Load more". */
export function hasMoreRows(total: number, limit: number): boolean {
  return total > limit;
}
