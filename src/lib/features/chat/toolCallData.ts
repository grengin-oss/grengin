// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

/** The full data of one of the user's own connector calls. */
export interface ToolCallData {
  execution_id: string;
  arguments?: unknown;
  /** Absent for a failed call: the vendor's error text can quote a credential. */
  result?: unknown;
  is_error: boolean;
}

/** One piece of a result, shown as plain text or as an inline picture. */
export interface ResultPart {
  text?: string;
  image?: string;
}

const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Indents JSON, whether it arrives as a value or as text; other text stays as it is. */
export function readable(value: unknown): string {
  if (typeof value !== 'string') return JSON.stringify(value, null, 2) ?? '';
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null ? JSON.stringify(parsed, null, 2) : value;
  } catch {
    return value;
  }
}

function contentPart(part: unknown): ResultPart {
  if (!isFields(part)) return { text: readable(part) };
  if (part.type === 'text' && typeof part.text === 'string') return { text: readable(part.text) };
  if (typeof part.data === 'string') {
    const type = String(part.mimeType ?? '');
    return PICTURES.has(type)
      ? { image: `data:${type};base64,${part.data}` }
      : { text: `[${type || String(part.type ?? 'file')}]` };
  }
  if (isFields(part.resource)) {
    const { text, uri, mimeType } = part.resource;
    return { text: typeof text === 'string' ? readable(text) : `[${String(uri ?? mimeType ?? 'file')}]` };
  }
  return { text: readable(part) };
}

/**
 * What to show for a result. This is third-party content (an email, a page), so it is only ever
 * plain text or inline picture bytes: markdown or HTML could load remote images.
 */
export function resultParts(result: unknown): ResultPart[] {
  if (result === undefined || result === null) return [];
  if (!isFields(result)) return [{ text: readable(result) }];
  if (result.truncated === true && typeof result.text === 'string') {
    return [{ text: result.text }, { text: `[${String(result.omitted_bytes ?? 'More')} bytes not kept]` }];
  }
  const content = Array.isArray(result.content) ? result.content.map(contentPart) : [];
  const parts = content.filter((part) => part.image || part.text);
  if (parts.length > 0) return parts;
  return [{ text: readable(result.structuredContent ?? result) }];
}
