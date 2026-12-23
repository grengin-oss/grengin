// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from '../client.js';
import type { RoleUserAssignment } from '../../admin/types.js';

export interface Role {
  id: string;
  name: string;
  is_system: boolean;
  permissions: string[];
  user_count?: number;
}

export interface RolesResponse {
  roles: Role[];
}

export interface CreateRolePayload {
  name: string;
  permissions: string[];
}

export interface AddRoleToUserPayload {
  role_id: string;
  scope_department_id?: string;
}

export async function getRoles(): Promise<RolesResponse> {
  return request<RolesResponse>('/admin/roles');
}

export async function getRole(roleId: string): Promise<Role> {
  return request<Role>(`/admin/role/${roleId}`);
}

export async function createRole(payload: CreateRolePayload): Promise<Role> {
  return request<Role>('/admin/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateRole(roleId: string, payload: CreateRolePayload): Promise<Role> {
  return request<Role>(`/admin/roles/${roleId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteRole(roleId: string): Promise<void> {
  return request<void>(`/admin/roles/${roleId}`, {
    method: 'DELETE',
  });
}

export async function addRoleToUser(userId: string, payload: AddRoleToUserPayload): Promise<void> {
  return request<void>(`/admin/users/${userId}/roles`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function removeRoleFromUser(userId: string, assignmentId: string): Promise<void> {
  return request<void>(`/admin/users/${userId}/roles/${assignmentId}`, {
    method: 'DELETE',
  });
}

/** Get a user's role assignments (for finding assignmentId to remove). */
export async function getUserRoleAssignments(userId: string): Promise<{ assignments: RoleUserAssignment[] }> {
  return request<{ assignments: RoleUserAssignment[] }>(`/admin/users/${userId}/roles`);
}

// ===== Batch role changes (API 1.0.4, PR #172) =====
// POST /admin/users/{id}/roles/batch saves several add/remove changes in one
// all-or-nothing call. The role editors never fall back to the single
// endpoints above: that could apply part of a change the server refused.

/** One add in a batch. `scope_department_id: null` means "All departments". */
export interface BatchRoleAdd {
  role_id: string;
  scope_department_id?: string | null;
}

export interface BatchRolesPayload {
  /** Roles/scopes to add (default empty). */
  add?: BatchRoleAdd[];
  /** Assignment ids to remove — the `id` from getUserRoleAssignments (default empty). */
  remove?: string[];
}

/** Names the single change the server refused; present only on failure. */
export interface BatchFailedOperation {
  type: 'add' | 'remove';
  role_id?: string;
  scope_department_id?: string | null;
  assignment_id?: string;
  reason: string;
}

export interface BatchRolesResponse {
  /** The user's full assignment list after the change (same shape as GET). */
  assignments: RoleUserAssignment[];
  /** The assignments this batch created. */
  added: RoleUserAssignment[];
  /** The assignment ids this batch removed. */
  removed: string[];
}

/**
 * Apply a set of role add/remove changes to a user atomically: all adds run
 * first, then all removes, in one transaction. On failure nothing is applied
 * and the error body carries `failed_operation` (readable via ApiError.body).
 */
export async function batchUpdateUserRoles(
  userId: string,
  payload: BatchRolesPayload,
): Promise<BatchRolesResponse> {
  return request<BatchRolesResponse>(`/admin/users/${userId}/roles/batch`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export type { RoleUserAssignment };
