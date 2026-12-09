// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from '../client.js';
import type { SSOProvider, SSOProviderDetails } from '../../admin/types.js';

export async function getSSOProviders(): Promise<SSOProvider[]> {
  return request<SSOProvider[]>('/admin/sso-providers');
}

export async function getSSOProvider(providerId: string): Promise<SSOProviderDetails> {
  return request<SSOProviderDetails>(`/admin/sso-providers/${providerId}`);
}

export interface ValidateSSOProviderPayload {
  client_id?: string;
  client_secret?: string;
  tenant_id?: string;
  provider?: string;
  issuer_url?: string;
  redirect_url?: string;
  frontend_hosted_url?: string;
}

export interface ValidateSSOProviderResponse {
  valid: boolean;
  message: string;
  redirect_url: string;
  validation_token?: string;
  validation_token_expires_at?: string;
}

export interface UpdateSSOProviderPayload {
  // The API treats every update field as optional and applies only what it
  // receives, so the proxy toggle can send just the field it changes (doc 08).
  allowed_domains?: string[];
  client_id?: string;
  client_secret?: string;
  is_enabled?: boolean;
  jit_provisioning?: boolean;
  tenant_id?: string;
  validation_token?: string;
  /** Turn the Grengin SSO proxy on (`true`) or off (`false`). Added in 1.0.1. */
  use_grengin_proxy?: boolean;
}

export async function updateSSOProvider(
  providerId: string,
  body: UpdateSSOProviderPayload,
): Promise<void> {
  return request<void>(`/admin/sso-providers/${providerId}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

/**
 * Switch a provider on or off the Grengin SSO proxy. `extras` carries any
 * fields that go in the same PUT — `allowed_domains`, `jit_provisioning`, or
 * `is_enabled: false` to switch modes without enabling sign-in yet. Don't pass
 * `tenant_id`: the proxy signs Azure users in through Microsoft's `common`
 * endpoint and the API refuses any other value (doc 08).
 */
export async function setGrenginProxy(
  providerId: string,
  on: boolean,
  extras: Omit<UpdateSSOProviderPayload, 'use_grengin_proxy'> = {},
): Promise<void> {
  return updateSSOProvider(providerId, { ...extras, use_grengin_proxy: on });
}

export async function toggleSSOProviderStatus(
  providerId: string,
  is_enabled: boolean,
): Promise<void> {
  return request<void>(`/admin/sso-providers/${providerId}`, {
    method: 'PUT',
    body: JSON.stringify({ is_enabled }),
  });
}

export async function validateSSOProvider(
  providerId: string,
  body: ValidateSSOProviderPayload,
): Promise<ValidateSSOProviderResponse> {
  return request<ValidateSSOProviderResponse>(`/admin/sso-providers/${providerId}/validate`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function deleteSSOProvider(providerId: string): Promise<void> {
  return request<void>(`/admin/sso-providers/${providerId}`, {
    method: 'DELETE',
  });
}
