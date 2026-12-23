// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { BatchFailedOperation } from '../api/admin/roles.js';

/**
 * doc 02 — a batch role change can fail on one operation. The error body carries
 * `failed_operation.reason`; map it to a specific, localized message so the
 * editor can explain what to fix instead of showing a generic error. Falls back
 * to `null` for an unknown reason, so the caller can use the server's own text.
 */
export function batchFailureMessage(
  op: BatchFailedOperation | null | undefined,
  translate: (key: string, options?: { values?: Record<string, string> }) => string,
): string | null {
  if (!op?.reason) return null;
  const key = `admin.accessControl.batchReasons.${op.reason}`;
  const message = translate(key);
  return message === key ? null : message;
}
