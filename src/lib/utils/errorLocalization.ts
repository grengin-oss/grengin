// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from '../api/client';
import { isProviderPluginError, resolveProviderError } from './providerError';

/**
 * Get localized error text using i18n keys from ApiError
 * Falls back to the provided default text if key doesn't exist
 *
 * @param error - The error (string, ApiError, or null)
 * @param type - Whether to get 'description' or 'solution'
 * @param translate - The translation function (e.g., $_ from svelte-i18n)
 * @returns Localized error message
 */
export function getLocalizedError(
  error: string | ApiError | null,
  type: 'description' | 'solution',
  translate: (key: string, options?: { values?: Record<string, string> }) => string
): string {
  if (!error) return '';

  if (typeof error === 'string') {
    return type === 'description' ? error : '';
  }

  // Upstream model-provider failures arrive as raw, technical text with no i18n
  // key (e.g. "Error from xai: provider plugin request failed (http_status)").
  // Restate them generically, keyed off the code the server already sends, so
  // the user sees something they can understand and act on.
  if (isProviderPluginError(error)) {
    const { descriptionKey, solutionKey, values } = resolveProviderError(error);
    const key = type === 'description' ? descriptionKey : solutionKey;
    const translated = translate(key, { values });
    // If the key resolves, use it; otherwise fall back to the server text
    // (description only — the raw solution is just as technical).
    if (translated !== key) return translated;
    return type === 'description' ? error.description || '' : '';
  }

  if (error instanceof ApiError) {
    const key = type === 'description' ? error.descriptionKey : error.solutionKey;
    const fallback = type === 'description' ? error.description : error.solution;
    
    if (!key) return fallback || '';
    
    // Get translated text with parameter substitution
    const translated = translate(key, { values: error.params || {} });
    
    // If translation returns the key itself (not found), use fallback
    return translated === key ? (fallback || '') : translated;
  }

  return '';
}

