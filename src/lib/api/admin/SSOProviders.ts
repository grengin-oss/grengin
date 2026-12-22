// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from '../client.js';
import type {
  SSOProvider,
  SSOProviderDetails,
  SSOProviderCatalog,
  OIDCProviderConfiguration,
} from '../../admin/types.js';

export async function getSSOProviders(): Promise<SSOProvider[]> {
  return request<SSOProvider[]>('/admin/sso-providers');
}

export async function getSSOProvider(providerId: string): Promise<SSOProviderDetails> {
  return request<SSOProviderDetails>(`/admin/sso-providers/${providerId}`);
}

/**
 * The provider catalog that drives the "Browse providers" modal (doc 01). Only
 * on API 1.0.4+; callers fall back to the saved-provider list when it 404s.
 */
export async function getSSOProviderCatalog(): Promise<SSOProviderCatalog> {
  return request<SSOProviderCatalog>('/admin/sso-providers/catalog');
}

/**
 * The redirect/callback URL to register at the identity provider, for a
 * provider slug and the current origin (doc 01). Shown to copy before any
 * provider is saved, so it takes the slug rather than an id.
 */
export async function getSSOProviderCallbackUrl(
  provider: string,
  frontendHostedUrl: string,
): Promise<{ redirect_url: string }> {
  const params = new URLSearchParams({
    provider,
    frontend_hosted_url: frontendHostedUrl,
  });
  return request<{ redirect_url: string }>(
    `/admin/sso-providers/callback-url?${params.toString()}`,
  );
}

export interface ValidateSSOProviderPayload {
  client_id?: string;
  client_secret?: string;
  tenant_id?: string;
  provider?: string;
  issuer_url?: string;
  redirect_url?: string;
  frontend_hosted_url?: string;
  /** The validation token covers the whole config, these included (doc 01). */
  use_pkce?: boolean;
  link_by_verified_email?: boolean;
}

/**
 * Create a provider (doc 01). Setup for a catalog entry that has no
 * `provider_id` yet. A POST without `save_as_draft` needs every setup field,
 * or the API returns 6405.
 */
export interface CreateSSOProviderPayload {
  /** Slug: "keycloak", "oidc", or a custom slug. */
  provider: string;
  /** Defaults to the catalog name when absent. */
  name?: string;
  client_id?: string;
  client_secret?: string;
  /** Issuer or discovery URL. */
  issuer_url?: string;
  /** Derived when absent. */
  redirect_url?: string;
  /** window.location.origin, to derive the redirect URL. */
  frontend_hosted_url?: string;
  /** Microsoft only. */
  tenant_id?: string;
  allowed_domains?: string[];
  /** Default true. */
  jit_provisioning?: boolean;
  configuration?: OIDCProviderConfiguration;
  save_as_draft?: boolean;
  use_pkce?: boolean;
  link_by_verified_email?: boolean;
  client_secret_expires_at?: string;
}
// The create payload has no `use_grengin_proxy`: the API's POST deserializer
// rejects it (doc 01). A via-Grengin provider is created as a draft, then
// switched onto the proxy with a follow-up PUT (setGrenginProxy).

export async function createSSOProvider(
  body: CreateSSOProviderPayload,
): Promise<SSOProviderDetails> {
  return request<SSOProviderDetails>('/admin/sso-providers', {
    method: 'POST',
    body: JSON.stringify(body),
  });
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
  /** Display name; defaults to the catalog name on create (doc 01). */
  name?: string;
  client_id?: string;
  client_secret?: string;
  /** Issuer or discovery URL — editable for direct Keycloak/Okta/OIDC (doc 01). */
  issuer_url?: string;
  is_enabled?: boolean;
  jit_provisioning?: boolean;
  tenant_id?: string;
  validation_token?: string;
  /** Turn the Grengin SSO proxy on (`true`) or off (`false`). Added in 1.0.1. */
  use_grengin_proxy?: boolean;
  /** Save without validating; the provider stays disabled (doc 01). */
  save_as_draft?: boolean;
  /** On and locked, except Apple where it must be off (doc 01). */
  use_pkce?: boolean;
  /** Link accounts by verified email; default on (doc 01). */
  link_by_verified_email?: boolean;
  /**
   * When the client secret expires. `null` clears the stored date; omit to
   * keep it. A new secret saved without a date clears it (doc 01).
   */
  client_secret_expires_at?: string | null;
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
