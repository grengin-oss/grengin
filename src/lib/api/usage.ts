// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from "./client.js";

/** One model's slice of a usage period (most expensive first in `by_model`). */
export interface UsageByModel {
  model_provider: string;
  model_name: string;
  total_requests: number;
  total_tokens: number;
  total_cost: number;
}

/** One charged day (only days with charges appear in `by_day`, oldest first). */
export interface UsageByDay {
  date: string; // YYYY-MM-DD
  total_requests: number;
  total_tokens: number;
  total_cost: number;
}

/** `GET /me/usage` — the signed-in user's own usage over a date range. */
export interface OwnUsage {
  start_date: string; // YYYY-MM-DD
  end_date: string;
  total_requests: number;
  total_tokens: number;
  total_cost: number; // USD
  by_model: UsageByModel[];
  by_day: UsageByDay[];
}

/**
 * Fetch the current user's own usage. Any signed-in user may call this; no
 * permission is required. Dates are `YYYY-MM-DD` in UTC and both are optional —
 * the server defaults to the last 30 days. Validate the range before calling so
 * the picker never sends a malformed date (the server rejects those with a
 * plain-text 400) or an out-of-range window (400 / code 6307).
 */
export async function getMyUsage(
  startDate?: string,
  endDate?: string,
): Promise<OwnUsage> {
  const params = new URLSearchParams();
  if (startDate) params.set("start_date", startDate);
  if (endDate) params.set("end_date", endDate);
  const qs = params.toString();
  return request<OwnUsage>(`/me/usage${qs ? `?${qs}` : ""}`);
}
