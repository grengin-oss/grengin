// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import {
  listNotifications,
  consumeNotificationsStream,
  type NotificationItem,
} from '../../api/notificationsApi.js';

export type { NotificationItem };

interface NotificationsUiState {
  unreadCount: number;
  preview: NotificationItem[];
  previewLoading: boolean;
  streamToast: NotificationItem | null;
}

let state = $state<NotificationsUiState>({
  unreadCount: 0,
  preview: [],
  previewLoading: false,
  streamToast: null,
});

let streamAbort: AbortController | null = null;
// Reconnect bookkeeping (D-11): the server closes the stream at the next event
// once a token has expired, expecting the client to reopen with a fresh one.
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let streamStopped = true;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
// A connection that stayed open at least this long is treated as healthy, so its
// close resets the backoff; a stream that closes almost immediately (e.g. a
// suspended account the server keeps closing) backs off instead of hammering.
const RECONNECT_STABLE_MS = 30_000;
let reconnectDelay = RECONNECT_BASE_MS;

function isUnread(n: NotificationItem): boolean {
  return n.read_at == null || n.read_at === '';
}

export function getNotificationsState(): NotificationsUiState {
  return state;
}

export async function refreshUnreadCount(): Promise<void> {
  try {
    const { total } = await listNotifications({ limit: 1, offset: 0, unread_only: true });
    state.unreadCount = total;
  } catch {
    // keep previous count on failure
  }
}

/**
 * Loads unread total + first 5 notifications. Pass `silent` to refresh in place
 * without raising previewLoading, so a popover that already has rows does not
 * blink back to a spinner.
 */
export async function fetchNotificationFeed(options: { silent?: boolean } = {}): Promise<void> {
  try {
    if (!options.silent) {
      state.previewLoading = true;
    }
    const [unreadRes, previewRes] = await Promise.all([
      listNotifications({ limit: 1, offset: 0, unread_only: true }),
      listNotifications({ limit: 5, offset: 0 }),
    ]);
    state.unreadCount = unreadRes.total;
    state.preview = previewRes.notifications;
  } catch {
    // keep previous state on failure
  } finally {
    state.previewLoading = false;
  }
}

export function markNotificationReadLocal(notificationId: string): void {
  state.preview = state.preview.map((item) =>
    item.id === notificationId && isUnread(item)
      ? { ...item, read_at: new Date().toISOString() }
      : item
  );
  state.unreadCount = Math.max(0, state.unreadCount - 1);
}

function upsertPreview(n: NotificationItem): void {
  const without = state.preview.filter((x) => x.id !== n.id);
  state.preview = [n, ...without].slice(0, 5);
}

export function handleStreamNotification(n: NotificationItem): void {
  const alreadyHad = state.preview.some((x) => x.id === n.id);
  upsertPreview(n);
  if (isUnread(n) && !alreadyHad) {
    state.unreadCount += 1;
  }
  state.streamToast = n;
}

export function dismissStreamToast(): void {
  state.streamToast = null;
}

export function startNotificationsStream(): void {
  // Idempotent: a stream is either connected or waiting to reconnect.
  if (!streamStopped) return;
  streamStopped = false;
  reconnectDelay = RECONNECT_BASE_MS;
  openNotificationsConnection();
}

function openNotificationsConnection(): void {
  if (streamStopped) return;

  const ac = new AbortController();
  streamAbort = ac;
  const openedAt = Date.now();

  void consumeNotificationsStream({
    signal: ac.signal,
    onNotification: handleStreamNotification,
    onError: () => {
      // Errors surface as the stream ending; the finally below reconnects.
    },
  }).finally(() => {
    if (streamAbort === ac) {
      streamAbort = null;
    }
    // Deliberately stopped, or superseded by a newer connection — do nothing.
    if (streamStopped || ac.signal.aborted) return;

    // The server closed the stream (D-11: it does this at the next event once a
    // token has expired). Reopen with a fresh token — consumeNotificationsStream
    // reads the current access token each time, so the new connection carries the
    // refreshed one. A connection that stayed open a while resets the backoff; one
    // that closes almost immediately (e.g. a suspended account the server keeps
    // closing) backs off so we don't hammer it.
    reconnectDelay =
      Date.now() - openedAt >= RECONNECT_STABLE_MS
        ? RECONNECT_BASE_MS
        : Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
    reconnectTimer = setTimeout(openNotificationsConnection, reconnectDelay);
  });
}

export function stopNotificationsStream(): void {
  streamStopped = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  streamAbort?.abort();
  streamAbort = null;
}
