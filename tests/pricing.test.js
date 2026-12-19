import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCny, normalizePricing, priceKey, realCost } from '../src/pricing.ts';

const GLM = {
  'glm-5.3-flash': { input: 0.8, output: 2.8, cacheRead: 0.16 },
  'glm-5.4': { input: 8, output: 28, cacheRead: 2 },
};

const usage = (input, output, cacheCreation, cacheRead) => ({
  inputTokens: input,
  outputTokens: output,
  cacheCreationTokens: cacheCreation,
  cacheReadTokens: cacheRead,
});

test('realCost prices each model from its own rates', () => {
  const cost = realCost({
    'glm-5.3-flash': usage(1_000_000, 500_000, 0, 2_000_000),
    'glm-5.4': usage(0, 100_000, 0, 0),
  }, GLM);
  // 0.8 + 0.5*2.8 + 2*0.16 + 0.1*28 = 0.8 + 1.4 + 0.32 + 2.8
  assert.equal(cost.cny, 5.32);
  assert.equal(cost.partial, false);
});

test('realCost ignores the [...] suffix when looking up prices', () => {
  const cost = realCost({ 'glm-5.3-flash[1m]': usage(1_000_000, 0, 0, 0) }, GLM);
  assert.equal(cost.cny, 0.8);
});

test('realCost marks unpriced models with partial', () => {
  const cost = realCost({
    'glm-5.3-flash': usage(1_000_000, 0, 0, 0),
    'claude-opus-4-6': usage(500_000, 0, 0, 0),
  }, GLM);
  assert.equal(cost.cny, 0.8);
  assert.equal(cost.partial, true);
});

test('realCost returns null when nothing is priced or no usage exists', () => {
  assert.equal(realCost(undefined, GLM), null);
  assert.equal(realCost({ 'claude-opus-4-6': usage(1, 1, 0, 0) }, GLM), null);
  assert.equal(realCost({ 'glm-5.3-flash': usage(0, 0, 0, 0) }, GLM), null);
});

test('realCost falls back to the input rate for cache classes the table omits', () => {
  const cost = realCost({ 'glm-5.3-flash': usage(1_000_000, 0, 1_000_000, 0) }, {
    'glm-5.3-flash': { input: 0.8, output: 2.8 },
  });
  assert.equal(cost.cny, 1.6);
});

test('formatCny picks decimals by magnitude and marks partial figures', () => {
  assert.equal(formatCny(4.614, false), '¥4.61');
  assert.equal(formatCny(0.4614, false), '¥0.461');
  assert.equal(formatCny(0.04614, false), '¥0.0461');
  assert.equal(formatCny(0.4614, true), '¥0.461+');
});

test('priceKey matches exact names before suffix-stripped ones', () => {
  const pricing = { 'glm-5.3-flash[1m]': { input: 1 }, 'glm-5.3-flash': { input: 2 } };
  assert.equal(priceKey(pricing, 'glm-5.3-flash[1m]')?.input, 1);
  assert.equal(priceKey(pricing, 'glm-5.3-flash')?.input, 2);
});

test('normalizePricing keeps well-formed entries and drops the rest', () => {
  const cleaned = normalizePricing({
    'glm-5.3-flash': { input: 0.8, output: 'free', cacheRead: -1 },
    '  glm-5.4  ': { output: 28 },
    bad: 'nope',
    'also-bad': { input: Infinity },
  }, {});
  assert.deepEqual(cleaned, {
    'glm-5.3-flash': { input: 0.8, output: undefined, cacheRead: undefined, cacheWrite: undefined },
    'glm-5.4': { input: undefined, output: 28, cacheRead: undefined, cacheWrite: undefined },
  });
  assert.equal(normalizePricing('nope', FALLBACK), FALLBACK);
});

const FALLBACK = { 'glm-5.3-flash': { input: 0.8 } };
