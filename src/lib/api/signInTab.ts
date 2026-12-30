// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

const SAME_TAB = 'mcp_oauth_same_tab';

/** Forget an earlier full-page sign-in, before a popup copies this tab's session storage. */
export function forgetSignInTab(): void {
  sessionStorage.removeItem(SAME_TAB);
}

/** Sign in in this tab instead of a popup. The callback page returns to the current page. */
export function signInHere(authorizationUrl: string, origin: 'user' | 'admin'): void {
  sessionStorage.setItem('mcp_oauth_origin', origin);
  sessionStorage.setItem('mcp_oauth_redirect_url', window.location.pathname + window.location.search);
  sessionStorage.setItem(SAME_TAB, '1');
  window.location.href = authorizationUrl;
}

/**
 * Close the sign-in popup. A tab the user works in must stay: browsers do let a page close it
 * when it was opened by a link, as hosted workspaces are from the Grengin dashboard.
 */
export function closeSignInPopup(): void {
  const sameTab = sessionStorage.getItem(SAME_TAB) !== null;
  forgetSignInTab();
  if (!sameTab) setTimeout(() => window.close(), 100);
}
