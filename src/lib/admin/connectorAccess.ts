// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { MCPServer, McpDefaultAccess } from "./types.js";

/**
 * The "who can use it" choice we recommend for a connector, pre-selected in
 * the access modal an admin sees right after adding one.
 *
 * Hard-coded to everyone for now. It will come from the backend or the
 * connector's meta manifest later; this is the one place to change when it
 * does, so every caller already passes the server it is asking about.
 */
export function recommendedAccess(_server: MCPServer): McpDefaultAccess {
  return "all_users";
}
