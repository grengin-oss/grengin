// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// Label resolution for the model catalog metadata introduced in grengin-api
// 0.9.14 (specialty, price_tier). The webapp translates the codes it knows via
// i18n (so they read in the user's language), and for a code it does not know
// it shows the English `label` the API supplies in `specialties` / `price_tiers`.
// New catalog codes therefore appear without a webapp release.

import type { SpecialtyInfo, PriceTierInfo } from '../../api/models';

/** Specialty codes the webapp translates (i18n key `chat.modelSpecialty.<code>`). */
export const KNOWN_SPECIALTIES = [
  'general',
  'frontier',
  'reasoning',
  'coding',
  'agentic',
  'fast-cheap',
  'long-context',
  'multimodal',
  'research',
  'writing',
  'multilingual',
  'image-generation',
] as const;

/** Price-tier codes the webapp translates (i18n key `chat.priceTier.<code>`). */
export const KNOWN_PRICE_TIERS = ['free', 'cheap', 'moderate', 'expensive', 'premium'] as const;

/** A minimal translate signature compatible with svelte-i18n's `$_`. */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

function translateCode(
  code: string | undefined | null,
  known: readonly string[],
  keyPrefix: string,
  catalog: Array<{ id: string; label: string }> | undefined,
  translate: Translate,
): string {
  if (!code) return '';
  if (known.includes(code)) {
    const key = `${keyPrefix}.${code}`;
    const translated = translate(key);
    // svelte-i18n returns the key itself when a message is missing.
    if (translated && translated !== key) return translated;
  }
  const fromCatalog = catalog?.find((entry) => entry.id === code)?.label;
  return fromCatalog ?? code;
}

/**
 * Human label for a specialty code: the webapp's translation when it knows the
 * code, else the English label from the `specialties` catalog, else the raw code.
 */
export function specialtyLabel(
  code: string | undefined | null,
  specialties: SpecialtyInfo[] | undefined,
  translate: Translate,
): string {
  return translateCode(code, KNOWN_SPECIALTIES, 'chat.modelSpecialty', specialties, translate);
}

/** Human label for a price-tier code (see {@link specialtyLabel}). */
export function priceTierLabel(
  code: string | undefined | null,
  priceTiers: PriceTierInfo[] | undefined,
  translate: Translate,
): string {
  return translateCode(code, KNOWN_PRICE_TIERS, 'chat.priceTier', priceTiers, translate);
}

/** The badge codes a model carries. */
export interface ModelBadgeCodes {
  specialty?: string;
  price_tier?: string;
}

/** The rates a price tier is worked out from, in USD per million tokens. */
export interface ModelRates {
  model_type?: string;
  input_token_rate?: number | null;
  output_token_rate?: number | null;
  image_output_token_rate?: number | null;
}

/** Upper price limit of each tier, cheapest first; anything above is premium. */
type PriceBands = ReadonlyArray<readonly [tier: string, max: number]>;

// Same rule as the API's default (grengin-api catalog_defaults/price-tiers.json).
const TEXT_PRICE_BANDS: PriceBands = [
  ['free', 0],
  ['cheap', 1],
  ['moderate', 5],
  ['expensive', 15],
];
const IMAGE_PRICE_BANDS: PriceBands = [
  ['free', 0],
  ['cheap', 10],
  ['moderate', 35],
  ['expensive', 70],
];

/**
 * Price tier for a model's rates: text models by a blend of three parts input to
 * one part output, image models by their image output rate. Undefined when a rate
 * it needs is missing.
 */
export function priceTierFromRates(model: ModelRates): string | undefined {
  const known = (rate: number | null | undefined): rate is number =>
    typeof rate === 'number' && Number.isFinite(rate) && rate >= 0;
  const tierFor = (price: number, bands: PriceBands) =>
    bands.find(([, max]) => price <= max)?.[0] ?? 'premium';

  if (model.model_type === 'text_embedder') return undefined;
  if (model.model_type === 'image_generator') {
    // Some image models bill their image output as plain output tokens.
    const rate = model.image_output_token_rate ?? model.output_token_rate;
    return known(rate) ? tierFor(rate, IMAGE_PRICE_BANDS) : undefined;
  }
  const { input_token_rate: input, output_token_rate: output } = model;
  if (!known(input) || !known(output)) return undefined;
  return tierFor((input * 3 + output) / 4, TEXT_PRICE_BANDS);
}

/**
 * Badge codes for one row of an engine's model list in the Control Hub, read only
 * from the admin models endpoint. GET /models lists whitelisted models alone, so
 * badges looked up there would vanish from every model an admin has yet to enable.
 *
 * API versions that don't send `price_tier` still send the rates, so the tier is
 * worked out from those. `specialty` can't be derived: no badge until it is sent.
 */
export function engineModelBadges(model: ModelBadgeCodes & ModelRates): ModelBadgeCodes {
  return {
    specialty: model.specialty,
    price_tier: model.price_tier ?? priceTierFromRates(model),
  };
}

/**
 * The "general" / all-rounder specialty is the catalog's neutral default — most
 * models carry it, so a badge for it is noise. Hide it; badge everything else.
 */
export function shouldShowSpecialtyBadge(code: string | undefined | null): boolean {
  return !!code && code !== 'general';
}
