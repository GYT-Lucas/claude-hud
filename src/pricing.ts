import type { SessionTokenUsage } from './types.ts';

/** A model's price in RMB per 1M tokens; an absent field prices that class of tokens at 0. */
export interface ModelPrice {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** Model name → price. Names match the transcript's `message.model`; a trailing `[...]` suffix is ignored. */
export type PricingTable = Record<string, ModelPrice>;

const PRICE_MAX = 1e6;
const ENTRY_MAX = 32;
const NAME_MAX = 64;

const rate = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= PRICE_MAX ? value : undefined;

const stripSuffix = (model: string): string => model.replace(/\[[^\]]*\]\s*$/, '').trim();

/** The table's price for a model, exact first, then without a trailing `[...]` suffix. */
export const priceKey = (pricing: PricingTable, model: string): ModelPrice | undefined => {
  if (!model) return undefined;
  return pricing[model] ?? (model.includes('[') ? pricing[stripSuffix(model)] : undefined);
};

const hasTokens = (usage: SessionTokenUsage): boolean =>
  usage.inputTokens + usage.outputTokens + usage.cacheCreationTokens + usage.cacheReadTokens > 0;

/**
 * Session cost in CNY from per-model token totals. Models without a price are skipped and
 * reported, so the caller can mark the figure as partial rather than silently low.
 */
export function realCost(
  modelUsage: Record<string, SessionTokenUsage> | undefined,
  pricing: PricingTable | undefined,
): { cny: number; partial: boolean } | null {
  if (!modelUsage || !pricing) return null;
  let total = 0;
  let pricedAny = false;
  let unpriced = false;
  for (const [model, usage] of Object.entries(modelUsage)) {
    if (!hasTokens(usage)) continue;
    const price = priceKey(pricing, model);
    if (!price) {
      unpriced = true;
      continue;
    }
    pricedAny = true;
    total += (usage.inputTokens * (price.input ?? 0)
      + usage.outputTokens * (price.output ?? 0)
      + usage.cacheReadTokens * (price.cacheRead ?? price.input ?? 0)
      + usage.cacheCreationTokens * (price.cacheWrite ?? price.input ?? 0)) / 1e6;
  }
  if (!pricedAny) return null;
  return { cny: total, partial: unpriced };
}

/** `¥4.61`, going finer as the number shrinks; `+` marks a figure that skips unpriced models. */
export function formatCny(amount: number, partial: boolean): string {
  const value = amount >= 1 ? amount.toFixed(2) : amount >= 0.1 ? amount.toFixed(3) : amount.toFixed(4);
  return `¥${value}${partial ? '+' : ''}`;
}

/** Keeps only well-formed entries: string names, finite rates in range, at least one rate set. */
export function normalizePricing(value: unknown, fallback: PricingTable): PricingTable {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fallback;
  const table: PricingTable = {};
  for (const [name, entry] of Object.entries(value as Record<string, unknown>).slice(0, ENTRY_MAX)) {
    const model = name.trim().slice(0, NAME_MAX);
    if (!model || typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const price = entry as Record<string, unknown>;
    const cleaned: ModelPrice = {
      input: rate(price.input),
      output: rate(price.output),
      cacheRead: rate(price.cacheRead),
      cacheWrite: rate(price.cacheWrite),
    };
    if (cleaned.input !== undefined || cleaned.output !== undefined
      || cleaned.cacheRead !== undefined || cleaned.cacheWrite !== undefined) {
      table[model] = cleaned;
    }
  }
  return table;
}
