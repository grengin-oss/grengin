// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from "./client.js";

/** How close the spending department is to its budget (grengin-api `BudgetStatusLevel`). */
export type BudgetStatusLevel = "on_track" | "low" | "exhausted";

export type BudgetPeriod = "daily" | "weekly" | "monthly" | "yearly";

/**
 * `GET /me/budget` — the signed-in user's own department budget, for the composer's usage meter.
 * When the user has no department or no budget is configured, only `configured` (false) and
 * `blocked` (false) come back and the meter shows spend + context usage alone (grengin-api
 * `MyBudgetStatus`). Every amount is USD.
 */
export interface MyBudgetStatus {
  configured: boolean;
  /** The department that owns the governing budget (where it is set and shared). */
  department_id?: string;
  department_name?: string;
  period?: BudgetPeriod;
  period_start?: string; // ISO 8601
  period_end?: string; // ISO 8601 — when the budget resets
  limit?: number;
  spent?: number;
  remaining?: number;
  /** `spent / limit`, 0.0–1.0, for the "x% of limit" pill. */
  used_ratio?: number;
  status?: BudgetStatusLevel;
  action_on_exceed?: "warn" | "block";
  /** New messages are paused (exhausted + block, or blocked by a department above). */
  blocked: boolean;
}

/**
 * `GET /admin/budgets/monthly-summary` — totals for the Control Hub Overview "department budget"
 * card. Monthly budgets only (grengin-api `MonthlyBudgetSummaryDto`). Every amount is USD.
 * `department_count` is 0 when no department runs a monthly budget, which lets the card tell "no
 * monthly budgets" apart from a real zero. `used_ratio` is `total_used / total_allocated`, 0.0–1.0.
 */
export interface MonthlyBudgetSummary {
  total_allocated: number;
  total_used: number;
  used_ratio: number;
  department_count: number;
  period_start: string; // ISO 8601
  period_end: string; // ISO 8601 — when the monthly budgets reset
}

/** `POST /me/budget/raise-request` result (grengin-api `BudgetRaiseRequestResponse`). */
export interface BudgetRaiseRequestResponse {
  department_id: string;
  notified: number;
  already_requested: boolean;
}

/**
 * Fetch the signed-in user's own department budget. Any signed-in user may call it; it only ever
 * returns the caller's own governing department budget. Call it when a conversation opens and after
 * each turn finishes so the meter and any budget banner stay current.
 */
export async function getMyBudget(): Promise<MyBudgetStatus> {
  return request<MyBudgetStatus>("/me/budget");
}

/**
 * Monthly department-budget totals for the Control Hub Overview. Needs org-wide `budget:view`;
 * callers should gate on that permission and hide the card when it is absent. Monthly budgets only.
 */
export async function getMonthlyBudgetSummary(): Promise<MonthlyBudgetSummary> {
  return request<MonthlyBudgetSummary>("/admin/budgets/monthly-summary");
}

/**
 * Ask the people who can raise this department's budget to do so. Deduplicated per department per
 * period on the server, so `already_requested` comes back true when one was already sent this
 * period. Rejected (400) when there is no budget to raise.
 */
export async function requestBudgetRaise(): Promise<BudgetRaiseRequestResponse> {
  return request<BudgetRaiseRequestResponse>("/me/budget/raise-request", {
    method: "POST",
  });
}
