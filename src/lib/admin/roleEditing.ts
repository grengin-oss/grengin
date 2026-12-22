// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { Role } from '../api/admin/roles.js';

/**
 * doc 03 — editing the built-in User role.
 *
 * Custom roles are fully editable. Built-in (system) roles are fixed, with one
 * exception: the built-in **User** role, where only "member feature" permissions
 * can be switched on or off (today that's just `chats:share`). The API enforces
 * this; these helpers keep the editor UI in step so it never offers a change the
 * server would refuse with 403.
 */

/** Permissions that may be toggled on the built-in User role. */
export const MEMBER_FEATURE_PERMISSIONS = new Set<string>(['chats:share']);

type RoleIdentity = Pick<Role, 'is_system' | 'name'> | null | undefined;

/** The built-in User role: editable, but limited to its member-feature toggles. */
export function isMemberFeatureRole(role: RoleIdentity): boolean {
  return !!role && role.is_system && role.name === 'User';
}

/**
 * Whether this role can be opened in the role editor at all. Custom roles yes,
 * the built-in User role yes (member features only), every other built-in no.
 */
export function isRoleEditable(role: RoleIdentity): boolean {
  return !!role && (!role.is_system || isMemberFeatureRole(role));
}

/**
 * Whether a single permission key (`domain:action`) may be toggled on this role
 * in the editor. Custom roles: any. User role: member features only. Other
 * built-ins: none.
 */
export function canTogglePermission(role: RoleIdentity, key: string): boolean {
  if (!role?.is_system) return true;
  if (isMemberFeatureRole(role)) return MEMBER_FEATURE_PERMISSIONS.has(key);
  return false;
}
