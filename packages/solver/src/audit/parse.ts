/**
 * The audit's own reader for emitted values.
 *
 * The audit reads the string that ships and nothing else, so it parses that string
 * itself rather than trusting a numeric field alongside it. If an exporter ever emits
 * something this cannot read, that is a failure and the audit reports it as one.
 */
import type { Oklch } from '../types.ts';

const OKLCH_PATTERN = /^oklch\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/;

export function parseEmittedOklch(value: string): Oklch | null {
  const match = OKLCH_PATTERN.exec(value.trim());
  if (match === null) return null;

  const [, rawL, rawC, rawH] = match;
  if (rawL === undefined || rawC === undefined || rawH === undefined) return null;

  const l = Number(rawL);
  const c = Number(rawC);
  const h = Number(rawH);
  if (!Number.isFinite(l) || !Number.isFinite(c) || !Number.isFinite(h)) return null;

  return { l, c, h };
}
