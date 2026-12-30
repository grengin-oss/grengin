// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { closeSignInPopup, forgetSignInTab, signInHere } from '../src/lib/api/signInTab';

const storage = new Map<string, string>();
let closed = 0;
const location = { pathname: '/settings', search: '?tab=integrations', href: '' };
Object.assign(globalThis, {
  sessionStorage: {
    setItem: (key: string, value: string) => storage.set(key, value),
    getItem: (key: string) => storage.get(key) ?? null,
    removeItem: (key: string) => storage.delete(key),
  },
  window: { location, close: () => closed++ },
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 150));

signInHere('https://provider.example/login', 'user');
assert.equal(location.href, 'https://provider.example/login');
assert.equal(storage.get('mcp_oauth_redirect_url'), '/settings?tab=integrations');
closeSignInPopup();
await settled();
assert.equal(closed, 0, 'the tab the user works in stays open');

closeSignInPopup();
await settled();
assert.equal(closed, 1, 'a popup closes itself');

signInHere('https://provider.example/login', 'user');
forgetSignInTab();
closeSignInPopup();
await settled();
assert.equal(closed, 2, 'an abandoned full-page sign-in does not keep a later popup open');
console.log('Sign-in tab: main tab stays, popups close, abandoned sign-ins are forgotten');
