// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from '../api/client';

/**
 * Upstream model-provider failures reach the chat stream as a rich `ApiError`
 * whose `description` is raw backend text ("Error from openai: provider plugin
 * request failed (http_status)"). The backend tags them with
 * `description_key: "error.llm.stream_provider_error.description"` and carries
 * the real failure code inside `params.message` ("provider plugin request
 * failed (http_status)") plus the `params.provider` name — `external_code` is
 * null.
 *
 * This module turns those errors into a short, specific message the user can
 * act on, keyed off that failure code, while the server's own
 * `error.llm.stream_provider_error` key is the generic baseline. It only
 * touches errors that carry the provider-plugin signature, so errors that
 * already ship friendly text (budget, validation, auth …) are left untouched.
 */

/** The i18n key the backend attaches to streaming model-provider failures. */
const STREAM_PROVIDER_ERROR_KEY = 'error.llm.stream_provider_error.description';

/**
 * Map every code the server may send to one of our canonical message keys under
 * `error.provider.*`. Unknown codes fall back to the generic `provider_error`.
 */
const CODE_TO_MESSAGE_KEY: Record<string, string> = {
  // Billing / credits
  payment_required: 'payment_required',
  insufficient_quota: 'payment_required',
  insufficient_credits: 'payment_required',
  quota_exceeded: 'payment_required',
  // Rate limiting
  rate_limit: 'rate_limited',
  rate_limited: 'rate_limited',
  too_many_requests: 'rate_limited',
  // Timeouts
  timeout: 'timeout',
  timed_out: 'timeout',
  deadline_exceeded: 'timeout',
  // Provider down / overloaded
  unavailable: 'unavailable',
  service_unavailable: 'unavailable',
  provider_unavailable: 'unavailable',
  overloaded: 'unavailable',
  // Auth / key problems on the provider side
  unauthorized: 'unauthorized',
  forbidden: 'unauthorized',
  invalid_api_key: 'unauthorized',
  authentication_error: 'unauthorized',
  permission_denied: 'unauthorized',
  // Model availability
  model_not_found: 'model_unavailable',
  model_unavailable: 'model_unavailable',
  // Content policy
  content_filter: 'content_filter',
  content_filtered: 'content_filter',
  safety_blocked: 'content_filter',
  // Request too large
  context_length: 'context_length',
  context_length_exceeded: 'context_length',
  // Malformed / rejected request
  bad_request: 'bad_request',
  invalid_request: 'bad_request',
  // Generic upstream failure (e.g. an unclassified HTTP status)
  http_status: 'provider_error',
  provider_error: 'provider_error',
};

const DEFAULT_MESSAGE_KEY = 'provider_error';

/**
 * True when this error is an upstream model-provider failure we should restate
 * generically. Gated on the backend's provider-plugin signature so errors that
 * already carry meaningful text are never rewritten.
 */
export function isProviderPluginError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || !error.isRichError()) return false;
  if (error.descriptionKey === STREAM_PROVIDER_ERROR_KEY) return true;
  const probe = `${error.description || ''} ${error.params?.message || ''}`;
  return (
    /provider plugin request failed/i.test(probe) ||
    /^error from\s+.+?:/i.test(error.description || '')
  );
}

/** Pull the failure code out of a trailing "(code)" token. */
function extractCodeFromText(text: string): string | undefined {
  const match = text.match(/\(([a-z0-9_]+)\)\s*$/i);
  return match?.[1]?.toLowerCase();
}

/** Pull the provider name out of an "Error from <provider>: …" description. */
function extractProviderName(description: string): string | undefined {
  const match = description.match(/^error from\s+([^:]+?)\s*:/i);
  const name = match?.[1]?.trim();
  return name ? name : undefined;
}

/**
 * Resolve the message for a provider error: the `error.provider.*` key to
 * translate and the values to interpolate (a readable provider label). The
 * failure code lives in `params.message`; `external_code` and the raw
 * description are checked as fallbacks.
 */
export function resolveProviderError(error: ApiError): {
  descriptionKey: string;
  solutionKey: string;
  values: Record<string, string>;
} {
  const description = error.description || '';
  const params = error.params || {};

  const rawCode =
    (error.externalCode || undefined) ??
    extractCodeFromText(params.message || '') ??
    extractCodeFromText(description);
  const messageKey =
    (rawCode && CODE_TO_MESSAGE_KEY[rawCode.toLowerCase()]) || DEFAULT_MESSAGE_KEY;

  // Pass the bare brand name (same in every language) plus a `named` flag so the
  // i18n string can `select` a localized "the AI provider" fallback when the
  // backend gives us no provider name.
  const providerName = params.provider || extractProviderName(description);

  return {
    descriptionKey: `error.provider.${messageKey}.description`,
    solutionKey: `error.provider.${messageKey}.solution`,
    values: { provider: providerName || '', named: providerName ? 'yes' : 'no' },
  };
}
