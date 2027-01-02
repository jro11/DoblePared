import { OpeningHours } from '../../../api/models/opening-hours';

export interface PricingRuleCandidate {
  readonly id: string;
  readonly courtId: string | null;
  readonly weekdays: readonly number[];
  readonly startsMinute: number;
  readonly endsMinute: number;
  readonly priceCents: number;
  readonly priority: number;
}

export interface PreviewCourt {
  readonly id: string;
  readonly slotMinutes: number;
}

export interface PreviewSlot {
  readonly weekday: number;
  readonly startsMinute: number;
  readonly endsMinute: number;
  readonly priceCents: number | null;
  readonly matchedRuleId: string | null;
  readonly savedPriceCents: number | null;
  readonly changedByDraft: boolean;
}

export interface PreviewDay {
  readonly weekday: number;
  readonly closed: boolean;
  readonly opensMinute: number | null;
  readonly closesMinute: number | null;
  readonly slots: readonly PreviewSlot[];
}

export interface DraftRuleOverlay {
  readonly editingRuleId: string | null;
  readonly rule: PricingRuleCandidate;
}

export type MoneyParseResult =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly reason: 'empty' | 'invalid' | 'nonPositive' | 'tooLarge' };

export const MAX_PRICE_CENTS = 10_000_000_000;
export const DRAFT_RULE_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
export const ISO_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

function compareRules(a: PricingRuleCandidate, b: PricingRuleCandidate): number {
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  const aSpecific = a.courtId !== null ? 0 : 1;
  const bSpecific = b.courtId !== null ? 0 : 1;
  if (aSpecific !== bSpecific) {
    return aSpecific - bSpecific;
  }
  const aLength = a.endsMinute - a.startsMinute;
  const bLength = b.endsMinute - b.startsMinute;
  if (aLength !== bLength) {
    return aLength - bLength;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

/**
 * Pure slot pricing rule selector matching backend Pricing.priceForSlot (spec 02, rule 5):
 * higher priority, then court-specific over general, then shorter range, then lowest id.
 */
export function resolveSlotRule(
  rules: readonly PricingRuleCandidate[],
  courtId: string,
  weekday: number,
  startMinute: number,
): PricingRuleCandidate | null {
  let best: PricingRuleCandidate | null = null;
  for (const rule of rules) {
    if (rule.courtId !== null && rule.courtId !== courtId) {
      continue;
    }
    if (!rule.weekdays.includes(weekday)) {
      continue;
    }
    if (startMinute < rule.startsMinute || startMinute >= rule.endsMinute) {
      continue;
    }
    if (best === null || compareRules(rule, best) < 0) {
      best = rule;
    }
  }
  return best;
}

export function priceForSlot(
  rules: readonly PricingRuleCandidate[],
  courtId: string,
  weekday: number,
  startMinute: number,
): number | null {
  return resolveSlotRule(rules, courtId, weekday, startMinute)?.priceCents ?? null;
}

/**
 * Deposit = price * depositPercent / 100, rounded up to a whole peso (100 cents),
 * never above the price (spec 02, rule 7). Uses BigInt integer arithmetic.
 */
export function computeDepositCents(priceCents: number, depositPercent: number): number {
  const safePrice = Math.trunc(priceCents);
  const safePercent = Math.trunc(depositPercent);
  if (!Number.isFinite(safePrice) || !Number.isFinite(safePercent) || safePrice <= 0 || safePercent <= 0) {
    return 0;
  }
  const priceBig = BigInt(safePrice);
  const scaled = priceBig * BigInt(safePercent);
  const wholePesos = (scaled + 9999n) / 10000n;
  const depositBig = wholePesos * 100n;
  return Number(depositBig > priceBig ? priceBig : depositBig);
}

/**
 * Generates the weekly slot preview for one court, optionally overlaying a rule being
 * created or edited so its effect is visible before saving.
 */
export function buildWeeklyPreview(
  court: PreviewCourt,
  openingHours: readonly OpeningHours[],
  savedRules: readonly PricingRuleCandidate[],
  draftOverlay?: DraftRuleOverlay | null,
): readonly PreviewDay[] {
  const hoursByWeekday = new Map<number, OpeningHours>();
  for (const item of openingHours) {
    hoursByWeekday.set(item.weekday, item);
  }

  let effectiveRules: readonly PricingRuleCandidate[] = savedRules;
  if (draftOverlay) {
    effectiveRules =
      draftOverlay.editingRuleId !== null
        ? savedRules.map((rule) =>
            rule.id === draftOverlay.editingRuleId ? draftOverlay.rule : rule,
          )
        : [...savedRules, draftOverlay.rule];
  }

  return ISO_WEEKDAYS.map((weekday) => {
    const dayHours = hoursByWeekday.get(weekday);
    if (!dayHours || dayHours.closesMinute <= dayHours.opensMinute || court.slotMinutes <= 0) {
      return {
        weekday,
        closed: true,
        opensMinute: null,
        closesMinute: null,
        slots: [],
      };
    }

    const slots: PreviewSlot[] = [];
    for (
      let minute = dayHours.opensMinute;
      minute + court.slotMinutes <= dayHours.closesMinute;
      minute += court.slotMinutes
    ) {
      const savedRule = resolveSlotRule(savedRules, court.id, weekday, minute);
      const effectiveRule = resolveSlotRule(effectiveRules, court.id, weekday, minute);
      const savedPriceCents = savedRule?.priceCents ?? null;
      const priceCents = effectiveRule?.priceCents ?? null;

      slots.push({
        weekday,
        startsMinute: minute,
        endsMinute: minute + court.slotMinutes,
        priceCents,
        matchedRuleId: effectiveRule?.id ?? null,
        savedPriceCents,
        changedByDraft: Boolean(draftOverlay) && priceCents !== savedPriceCents,
      });
    }

    return {
      weekday,
      closed: false,
      opensMinute: dayHours.opensMinute,
      closesMinute: dayHours.closesMinute,
      slots,
    };
  });
}

export function formatClubMinute(minute: number, nextDaySuffix = ''): string {
  const isNextDay = minute >= 1440;
  const normalized = ((minute % 1440) + 1440) % 1440;
  const hours = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mins = String(normalized % 60).padStart(2, '0');
  return isNextDay && nextDaySuffix ? `${hours}:${mins}${nextDaySuffix}` : `${hours}:${mins}`;
}

export interface TimeOption {
  readonly minute: number;
  readonly isNextDay: boolean;
}

/** Generates 30-minute step options for start (0..1410) or end (30..1800) club minutes. */
export function buildClubMinuteOptions(minMinute: number, maxMinute: number, step = 30): readonly TimeOption[] {
  const options: TimeOption[] = [];
  for (let m = minMinute; m <= maxMinute; m += step) {
    options.push({ minute: m, isNextDay: m >= 1440 });
  }
  return options;
}

/**
 * Strictly parses a user-typed money string into integer cents.
 * Never silently turns "32.000", "32000", or "32.050,50" into another amount.
 */
export function parseMoneyToCents(raw: string): MoneyParseResult {
  const cleaned = raw.replace(/^\s*\$?[\s\u00A0]*/, '').trim();
  if (!cleaned) {
    return { ok: false, reason: 'empty' };
  }
  if (!/^[0-9.,]+$/.test(cleaned)) {
    return { ok: false, reason: 'invalid' };
  }

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');

  let wholeStr: string;
  let decimalStr = '00';

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      if (!/^[1-9]\d{0,2}(\.\d{3})+,\d{1,2}$/.test(cleaned)) {
        return { ok: false, reason: 'invalid' };
      }
      const [w, d] = cleaned.split(',');
      wholeStr = w.replace(/\./g, '');
      decimalStr = d.padEnd(2, '0');
    } else {
      if (!/^[1-9]\d{0,2}(,\d{3})+\.\d{1,2}$/.test(cleaned)) {
        return { ok: false, reason: 'invalid' };
      }
      const [w, d] = cleaned.split('.');
      wholeStr = w.replace(/,/g, '');
      decimalStr = d.padEnd(2, '0');
    }
  } else if (hasDot) {
    if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(cleaned)) {
      wholeStr = cleaned.replace(/\./g, '');
    } else if (/^\d+\.\d{1,2}$/.test(cleaned)) {
      const [w, d] = cleaned.split('.');
      wholeStr = w;
      decimalStr = d.padEnd(2, '0');
    } else {
      return { ok: false, reason: 'invalid' };
    }
  } else if (hasComma) {
    if (/^[1-9]\d{0,2}(,\d{3})+$/.test(cleaned)) {
      wholeStr = cleaned.replace(/,/g, '');
    } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
      const [w, d] = cleaned.split(',');
      wholeStr = w;
      decimalStr = d.padEnd(2, '0');
    } else {
      return { ok: false, reason: 'invalid' };
    }
  } else {
    if (!/^\d+$/.test(cleaned)) {
      return { ok: false, reason: 'invalid' };
    }
    wholeStr = cleaned;
  }

  const centsBig = BigInt(wholeStr) * 100n + BigInt(decimalStr);
  if (centsBig <= 0n) {
    return { ok: false, reason: 'nonPositive' };
  }
  if (centsBig > BigInt(MAX_PRICE_CENTS)) {
    return { ok: false, reason: 'tooLarge' };
  }
  return { ok: true, cents: Number(centsBig) };
}

function groupThousands(whole: number): string {
  const digits = String(whole);
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    const remaining = digits.length - i;
    if (i > 0 && remaining % 3 === 0) {
      out += '.';
    }
    out += digits[i];
  }
  return out;
}

/** Formats integer cents for editing in a text input, matching the Argentine display format. */
export function formatCentsForInput(cents: number): string {
  if (!Number.isFinite(cents) || cents <= 0) {
    return '';
  }
  const truncated = Math.trunc(cents);
  const whole = Math.floor(truncated / 100);
  const fraction = truncated % 100;
  const grouped = groupThousands(whole);
  return fraction > 0 ? `${grouped},${String(fraction).padStart(2, '0')}` : grouped;
}
