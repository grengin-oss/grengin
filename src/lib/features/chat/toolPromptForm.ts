// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

/** Turns a connector question's JSON schema into form fields, and the form back into an answer. */

export type PromptFieldType =
  | 'text' | 'email' | 'url' | 'number' | 'integer' | 'boolean' | 'date' | 'date-time' | 'enum' | 'multi-enum';

export interface PromptOption {
  value: string;
  label: string;
}

export interface PromptField {
  key: string;
  title: string;
  description?: string;
  type: PromptFieldType;
  required: boolean;
  options: PromptOption[];
  min?: number;
  max?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
}

export interface PromptForm {
  fields: PromptField[];
  /** Passwords and keys the connector asked for; these are never collected in chat. */
  withheld: { title: string; required: boolean }[];
}

export type PromptFormError =
  | { kind: 'missing' | 'date-time'; title: string }
  | { kind: 'too-few' | 'too-many'; title: string; limit: number };

type Json = Record<string, unknown>;

const SECRET = new RegExp(
  [
    'pass ?(word|phrase|code)|passwd|secret(?!ar)|credential',
    '(api|access|private) ?key',
    '\\b(pin|pwd|t?otp|mfa|2fa|cvv2?|cvc2?)\\b',
    '(one ?time|security|verification|auth|authentication|authorization|login|recovery|backup) ?code',
    'token(?!s? (count|limit|budget|usage)\\b)',
  ].join('|'),
);
/** Plural and numeric means a quantity, such as `max_tokens`; a numeric `token` is a one-time code. */
const TOKEN_QUANTITY = /\btokens\b/g;
/** The user picks these rather than typing them, so they can't carry a password or key. */
const PICKED: PromptFieldType[] = ['boolean', 'enum', 'multi-enum', 'date', 'date-time'];

const isObject = (value: unknown): value is Json =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const asNumber = (value: unknown) => (typeof value === 'number' ? value : undefined);

function humanize(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function asksForSecret(type: PromptFieldType, prop: Json, names: string[]): boolean {
  if (PICKED.includes(type)) return false;
  if (prop.format === 'password') return true;
  const numeric = type === 'number' || type === 'integer';
  return names.some((name) => {
    const words = humanize(name).toLowerCase();
    return SECRET.test(numeric ? words.replace(TOKEN_QUANTITY, '') : words);
  });
}

/** Choices come as `enum` (optionally with `enumNames`), or as titled `oneOf` / `anyOf` constants. */
function choices(schema: unknown): PromptOption[] {
  if (!isObject(schema)) return [];
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    return schema.enum.map((value, i) => ({ value: String(value), label: String(names[i] ?? value) }));
  }
  const titled = schema.oneOf ?? schema.anyOf;
  if (!Array.isArray(titled)) return [];
  return titled
    .filter((entry): entry is Json => isObject(entry) && entry.const !== undefined)
    .map((entry) => ({ value: String(entry.const), label: String(entry.title ?? entry.const) }));
}

function fieldType(prop: Json, options: PromptOption[]): PromptFieldType {
  if (prop.type === 'array') return 'multi-enum';
  if (options.length > 0) return 'enum';
  if (prop.type === 'boolean' || prop.type === 'integer' || prop.type === 'number') return prop.type;
  switch (String(prop.format ?? '').toLowerCase()) {
    case 'email': return 'email';
    case 'uri':
    case 'url': return 'url';
    case 'date': return 'date';
    case 'date-time': return 'date-time';
    default: return 'text';
  }
}

export function readPromptForm(schema: unknown): PromptForm {
  const form: PromptForm = { fields: [], withheld: [] };
  if (!isObject(schema) || !isObject(schema.properties)) return form;
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (!isObject(prop)) continue;
    const title = String(prop.title ?? humanize(key));
    const options = choices(prop.type === 'array' ? prop.items : prop);
    const type = fieldType(prop, options);
    if (asksForSecret(type, prop, [key, title])) {
      form.withheld.push({ title, required: required.has(key) });
      continue;
    }
    form.fields.push({
      key,
      title,
      description: prop.description ? String(prop.description) : undefined,
      type,
      required: required.has(key),
      options,
      min: asNumber(prop.minimum),
      max: asNumber(prop.maximum),
      maxLength: asNumber(prop.maxLength),
      minItems: asNumber(prop.minItems),
      maxItems: asNumber(prop.maxItems),
      default: prop.default,
    });
  }
  return form;
}

function toLocalDateTime(value: unknown): string {
  const instant = new Date(String(value));
  if (!Number.isFinite(instant.getTime())) return '';
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

/** What the form shows before the user touches it: the connector's own defaults. */
export function initialPromptValues(fields: PromptField[]): Json {
  const values: Json = Object.create(null);
  for (const field of fields) {
    if (field.default === undefined || field.default === null) continue;
    values[field.key] = field.type === 'date-time' ? toLocalDateTime(field.default) : field.default;
  }
  return values;
}

export function readPromptAnswer(
  fields: PromptField[],
  values: Json,
): { content: Json } | { error: PromptFormError } {
  const content: Json = Object.create(null);
  for (const field of fields) {
    const { key, title } = field;
    const raw = Object.hasOwn(values, key) ? values[key] : undefined;
    if (field.type === 'boolean') {
      content[key] = Boolean(raw);
      continue;
    }
    if (field.type === 'multi-enum') {
      const picked = Array.isArray(raw) ? raw.map(String) : [];
      if (picked.length === 0 && !field.required) continue;
      const least = Math.max(field.minItems ?? 0, 0);
      if (picked.length < least) return { error: { kind: 'too-few', title, limit: least } };
      if (field.maxItems !== undefined && picked.length > field.maxItems) {
        return { error: { kind: 'too-many', title, limit: field.maxItems } };
      }
      content[key] = picked;
      continue;
    }
    if (raw == null || (typeof raw === 'string' && !raw.trim())) {
      if (field.required) return { error: { kind: 'missing', title } };
      continue;
    }
    if (field.type === 'date-time') {
      const instant = new Date(String(raw));
      if (!Number.isFinite(instant.getTime())) return { error: { kind: 'date-time', title } };
      content[key] = instant.toISOString();
    } else {
      content[key] = field.type === 'number' || field.type === 'integer' ? Number(raw) : raw;
    }
  }
  return { content };
}
