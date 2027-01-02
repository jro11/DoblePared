import pricingCases from '../../../../../../docs/contracts/pricing-cases.json';
import {
  buildWeeklyPreview,
  computeDepositCents,
  DRAFT_RULE_ID,
  formatCentsForInput,
  formatClubMinute,
  parseMoneyToCents,
  priceForSlot,
  PricingRuleCandidate,
} from './admin-settings-pricing';

describe('AC-08-05 pricing engine and weekly preview', () => {
  const sharedRules: readonly PricingRuleCandidate[] = pricingCases.rules;

  it.each(pricingCases.cases)(
    'AC-08-05 matches shared backend pricing case: $name',
    ({ courtId, weekday, startMinute, expectedPriceCents }) => {
      expect(priceForSlot(sharedRules, courtId, weekday, startMinute)).toBe(expectedPriceCents);
    },
  );

  it.each(pricingCases.deposits)(
    'AC-08-05 matches shared backend deposit case: $priceCents at $percent%',
    ({ priceCents, percent, expectedDepositCents }) => {
      expect(computeDepositCents(priceCents, percent)).toBe(expectedDepositCents);
    },
  );

  it('AC-08-05 breaks exact ties by lowest rule id', () => {
    const tied: readonly PricingRuleCandidate[] = [
      {
        id: '00000000-0000-0000-0000-00000000000b',
        courtId: null,
        weekdays: [1],
        startsMinute: 600,
        endsMinute: 720,
        priceCents: 2000000,
        priority: 5,
      },
      {
        id: '00000000-0000-0000-0000-00000000000a',
        courtId: null,
        weekdays: [1],
        startsMinute: 600,
        endsMinute: 720,
        priceCents: 1800000,
        priority: 5,
      },
    ];

    expect(priceForSlot(tied, 'court-a', 1, 600)).toBe(1800000);
  });

  it('AC-08-05 builds weekly preview across 60, 90 and 120 minute slots including after midnight up to 1800', () => {
    const openingHours = [
      { weekday: 5, opensMinute: 1260, closesMinute: 1530 }, // Fri 21:00 -> 01:30 (+1)
      { weekday: 6, opensMinute: 1320, closesMinute: 1800 }, // Sat 22:00 -> 06:00 (+1)
    ];

    const preview90 = buildWeeklyPreview({ id: 'court-a', slotMinutes: 90 }, openingHours, sharedRules);
    expect(preview90).toHaveLength(7);

    const monday = preview90.find((d) => d.weekday === 1);
    expect(monday?.closed).toBe(true);
    expect(monday?.slots).toEqual([]);

    const friday = preview90.find((d) => d.weekday === 5);
    expect(friday?.closed).toBe(false);
    expect(friday?.slots.map((s) => [s.startsMinute, s.endsMinute, s.priceCents])).toEqual([
      [1260, 1350, 3600000],
      [1350, 1440, 3600000],
      [1440, 1530, 3600000],
    ]);

    const preview60 = buildWeeklyPreview({ id: 'court-b', slotMinutes: 60 }, openingHours, sharedRules);
    const saturday60 = preview60.find((d) => d.weekday === 6);
    expect(saturday60?.slots).toHaveLength(8);
    expect(saturday60?.slots[0]?.startsMinute).toBe(1320);
    expect(saturday60?.slots[7]?.endsMinute).toBe(1800);

    const preview120 = buildWeeklyPreview({ id: 'court-a', slotMinutes: 120 }, openingHours, sharedRules);
    const friday120 = preview120.find((d) => d.weekday === 5);
    expect(friday120?.slots.map((s) => [s.startsMinute, s.endsMinute])).toEqual([
      [1260, 1380],
      [1380, 1500],
    ]);
  });

  it('AC-08-05 marks slots without a matching rule as unpriced and reflects live draft edits', () => {
    const openingHours = [{ weekday: 1, opensMinute: 480, closesMinute: 660 }];

    const savedPreview = buildWeeklyPreview({ id: 'court-a', slotMinutes: 60 }, openingHours, sharedRules);
    const mondaySaved = savedPreview.find((d) => d.weekday === 1);
    expect(mondaySaved?.slots.map((s) => s.priceCents)).toEqual([null, 2400000, 2400000]);

    const withDraft = buildWeeklyPreview(
      { id: 'court-a', slotMinutes: 60 },
      openingHours,
      sharedRules,
      {
        editingRuleId: null,
        rule: {
          id: DRAFT_RULE_ID,
          courtId: 'court-a',
          weekdays: [1],
          startsMinute: 480,
          endsMinute: 600,
          priceCents: 1900000,
          priority: 20,
        },
      },
    );
    const mondayDraft = withDraft.find((d) => d.weekday === 1);
    expect(mondayDraft?.slots.map((s) => [s.priceCents, s.changedByDraft])).toEqual([
      [1900000, true],
      [1900000, true],
      [2400000, false],
    ]);
  });

  it('formats club minutes cleanly including next-day hours', () => {
    expect(formatClubMinute(540)).toBe('09:00');
    expect(formatClubMinute(1440, ' (del día siguiente)')).toBe('00:00 (del día siguiente)');
    expect(formatClubMinute(1530, ' (next day)')).toBe('01:30 (next day)');
    expect(formatClubMinute(1800, ' (del día siguiente)')).toBe('06:00 (del día siguiente)');
  });
});

describe('strict money input parsing in Spanish and English', () => {
  it.each(['es', 'en'] as const)(
    'parses valid Argentine and plain amounts identically to integer cents in %s',
    () => {
      expect(parseMoneyToCents('32.000')).toEqual({ ok: true, cents: 3200000 });
      expect(parseMoneyToCents('32000')).toEqual({ ok: true, cents: 3200000 });
      expect(parseMoneyToCents('32.050,50')).toEqual({ ok: true, cents: 3205050 });
      expect(parseMoneyToCents('32,050.50')).toEqual({ ok: true, cents: 3205050 });
      expect(parseMoneyToCents('32,000')).toEqual({ ok: true, cents: 3200000 });
      expect(parseMoneyToCents('1.250.000')).toEqual({ ok: true, cents: 125000000 });
      expect(parseMoneyToCents('$ 32.000')).toEqual({ ok: true, cents: 3200000 });
      expect(parseMoneyToCents('32050,5')).toEqual({ ok: true, cents: 3205050 });
      expect(parseMoneyToCents('32050.5')).toEqual({ ok: true, cents: 3205050 });
    },
  );

  it.each(['es', 'en'] as const)(
    'rejects ambiguous or malformed amounts without silently changing them in %s',
    () => {
      expect(parseMoneyToCents('')).toEqual({ ok: false, reason: 'empty' });
      expect(parseMoneyToCents('0')).toEqual({ ok: false, reason: 'nonPositive' });
      expect(parseMoneyToCents('-32000')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('32.0000')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('32.50.00')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('32,50,00')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('0.500')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('32.050,500')).toEqual({ ok: false, reason: 'invalid' });
      expect(parseMoneyToCents('abc')).toEqual({ ok: false, reason: 'invalid' });
    },
  );

  it('formats cents back to editable string without losing precision', () => {
    expect(formatCentsForInput(3200000)).toBe('32.000');
    expect(formatCentsForInput(3205050)).toBe('32.050,50');
  });
});
