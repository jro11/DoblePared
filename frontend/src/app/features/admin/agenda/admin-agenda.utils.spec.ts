import { AdminBooking } from '../../../api/models/admin-booking';
import { AdminCourt } from '../../../api/models/admin-court';
import { Agenda } from '../../../api/models/agenda';
import {
  buildAgendaGridModel,
  buildWhatsAppUrl,
  clubLocalMinuteToUtcIso,
  computeBookingActions,
  computeNowIndicator,
  formatHoldRemaining,
  formatMinuteLabel,
  minuteOfDayInTimeZone,
  parsePriceToCents,
  resolveBlockKind,
} from './admin-agenda.utils';

const CORDOBA_TZ = 'America/Argentina/Cordoba';

const COURT_PADEL_90: AdminCourt = {
  id: 'c1',
  name: 'Cancha 1',
  sport: 'PADEL',
  indoor: true,
  slotMinutes: 90,
  active: true,
  displayOrder: 0,
};

const COURT_FOOTBALL_60: AdminCourt = {
  id: 'c2',
  name: 'Fútbol 5',
  sport: 'FOOTBALL_5',
  indoor: false,
  slotMinutes: 60,
  active: true,
  displayOrder: 1,
};

function makeBooking(overrides: Partial<AdminBooking>): AdminBooking {
  return {
    id: 'b1',
    reference: 'REF00001',
    kind: 'ONLINE',
    status: 'CONFIRMED',
    court: COURT_PADEL_90,
    startsAt: '2027-01-10T12:00:00Z',
    endsAt: '2027-01-10T13:30:00Z',
    customerName: 'Ana Pérez',
    customerEmail: 'ana@example.com',
    customerPhone: '+54 351 555 0101',
    registeredPlayer: true,
    priceCents: 3_200_000,
    depositCents: 960_000,
    balancePaidAt: null,
    paymentStatus: 'PAID',
    notes: null,
    seriesId: null,
    holdExpiresAt: null,
    createdAt: '2027-01-08T15:00:00Z',
    ...overrides,
  };
}

describe('admin-agenda.utils', () => {
  it('resolves ONLINE, MANUAL, RECURRING (via seriesId), and BLOCK kinds', () => {
    expect(resolveBlockKind(makeBooking({ kind: 'ONLINE', seriesId: null }))).toBe('ONLINE');
    expect(resolveBlockKind(makeBooking({ kind: 'MANUAL', seriesId: null }))).toBe('MANUAL');
    expect(resolveBlockKind(makeBooking({ kind: 'MANUAL', seriesId: 'series-1' }))).toBe(
      'RECURRING',
    );
    expect(resolveBlockKind(makeBooking({ kind: 'BLOCK', seriesId: null }))).toBe('BLOCK');
  });

  it('converts instants to club-local minutes including post-midnight slots up to closesMinute 1800', () => {
    // 2027-01-11T02:30:00Z is 2027-01-10 23:30 in Cordoba (UTC-3)
    expect(minuteOfDayInTimeZone('2027-01-11T02:30:00Z', '2027-01-10', CORDOBA_TZ)).toBe(1410);
    // 2027-01-11T04:00:00Z is 2027-01-11 01:00 in Cordoba -> minute 1500 of 2027-01-10
    expect(minuteOfDayInTimeZone('2027-01-11T04:00:00Z', '2027-01-10', CORDOBA_TZ)).toBe(1500);
    // 2027-01-11T09:00:00Z is 2027-01-11 06:00 in Cordoba -> minute 1800
    expect(minuteOfDayInTimeZone('2027-01-11T09:00:00Z', '2027-01-10', CORDOBA_TZ)).toBe(1800);

    expect(formatMinuteLabel(540)).toBe('09:00');
    expect(formatMinuteLabel(1440)).toBe('00:00');
    expect(formatMinuteLabel(1500)).toBe('01:00');
    expect(formatMinuteLabel(1800)).toBe('06:00');
  });

  it('places post-midnight bookings (23:30-01:00), 60m and 90m courts on 30-minute rows, and reaches closesMinute 1800', () => {
    const agenda: Agenda = {
      date: '2027-01-10',
      opensMinute: 540, // 09:00
      closesMinute: 1800, // 06:00 next day
      courts: [COURT_FOOTBALL_60, COURT_PADEL_90], // intentionally unsorted by displayOrder
      bookings: [
        makeBooking({
          id: 'late',
          court: COURT_PADEL_90,
          startsAt: '2027-01-11T02:30:00Z', // 23:30 Cordoba
          endsAt: '2027-01-11T04:00:00Z', // 01:00 next day Cordoba
        }),
        makeBooking({
          id: 'f5',
          court: COURT_FOOTBALL_60,
          startsAt: '2027-01-10T22:30:00Z', // 19:30 Cordoba (half-hour start)
          endsAt: '2027-01-10T23:30:00Z', // 20:30 Cordoba (60 min)
        }),
      ],
    };

    const model = buildAgendaGridModel(agenda, CORDOBA_TZ);

    expect(model.isClosedDay).toBe(false);
    expect(model.startMinute).toBe(540);
    expect(model.endMinute).toBe(1800);
    expect(model.rowCount).toBe(42); // (1800 - 540) / 30
    expect(model.courts.map((c) => c.court.id)).toEqual(['c1', 'c2']);

    const late = model.courts[0].bookings[0];
    expect(late.startMinute).toBe(1410);
    expect(late.endMinute).toBe(1500);
    expect(late.rowStart).toBe(30); // (1410 - 540) / 30 + 1
    expect(late.rowSpan).toBe(3); // 90 min = 3 rows
    expect(late.timeRangeLabel).toBe('23:30–01:00');

    const f5 = model.courts[1].bookings[0];
    expect(f5.startMinute).toBe(1170);
    expect(f5.rowSpan).toBe(2); // 60 min = 2 rows
    expect(f5.timeRangeLabel).toBe('19:30–20:30');
  });

  it('supports closed days (null opens/closes) with no bookings and closed days that still have bookings', () => {
    const emptyClosed: Agenda = {
      date: '2027-01-11',
      opensMinute: null,
      closesMinute: null,
      courts: [COURT_PADEL_90],
      bookings: [],
    };
    const emptyModel = buildAgendaGridModel(emptyClosed, CORDOBA_TZ);
    expect(emptyModel.isClosedDay).toBe(true);
    expect(emptyModel.rows).toHaveLength(0);
    expect(emptyModel.totalBookings).toBe(0);

    const bookedClosed: Agenda = {
      date: '2027-01-11',
      opensMinute: null,
      closesMinute: null,
      courts: [COURT_PADEL_90],
      bookings: [
        makeBooking({
          id: 'manual-closed',
          kind: 'MANUAL',
          startsAt: '2027-01-11T13:00:00Z', // 10:00 Cordoba
          endsAt: '2027-01-11T14:30:00Z', // 11:30 Cordoba
          customerName: 'Torneo Privado',
        }),
      ],
    };
    const bookedModel = buildAgendaGridModel(bookedClosed, CORDOBA_TZ);
    expect(bookedModel.isClosedDay).toBe(true);
    expect(bookedModel.totalBookings).toBe(1);
    expect(bookedModel.startMinute).toBeLessThanOrEqual(600);
    expect(bookedModel.endMinute).toBeGreaterThanOrEqual(690);
    expect(bookedModel.courts[0].bookings[0].isOutsideHours).toBe(true);
  });

  it('expands the grid for manual bookings outside opening hours and for 24-hour blocks', () => {
    const agenda: Agenda = {
      date: '2027-01-10',
      opensMinute: 540, // 09:00
      closesMinute: 1380, // 23:00
      courts: [COURT_PADEL_90, COURT_FOOTBALL_60],
      bookings: [
        makeBooking({
          id: 'early-manual',
          kind: 'MANUAL',
          court: COURT_PADEL_90,
          startsAt: '2027-01-10T10:00:00Z', // 07:00 Cordoba (before 09:00 open)
          endsAt: '2027-01-10T11:30:00Z', // 08:30 Cordoba
          customerName: 'Entrenamiento temprano',
        }),
        makeBooking({
          id: 'full-day-block',
          kind: 'BLOCK',
          court: COURT_FOOTBALL_60,
          startsAt: '2027-01-10T03:00:00Z', // 00:00 Cordoba
          endsAt: '2027-01-11T03:00:00Z', // 24:00 Cordoba (24h block)
          customerName: null,
          notes: 'Cambio de césped',
        }),
      ],
    };

    const model = buildAgendaGridModel(agenda, CORDOBA_TZ);
    expect(model.startMinute).toBe(0);
    expect(model.endMinute).toBe(1440);
    expect(model.rowCount).toBe(48);

    const early = model.courts[0].bookings[0];
    expect(early.isOutsideHours).toBe(true);
    expect(early.rowStart).toBe(15); // 07:00 = 420 / 30 + 1

    const fullBlock = model.courts[1].bookings[0];
    expect(fullBlock.kind).toBe('BLOCK');
    expect(fullBlock.durationMinutes).toBe(1440);
    expect(fullBlock.rowSpan).toBe(48);
    expect(fullBlock.displayName).toBe('Cambio de césped');
  });

  it('computes hold time left from holdExpiresAt and moves now indicator strictly in club timezone', () => {
    const now = new Date('2027-01-10T19:32:15Z'); // 16:32:15 Cordoba
    expect(formatHoldRemaining('2027-01-10T19:40:00Z', now, 'es')).toBe('07:45');
    expect(formatHoldRemaining('2027-01-10T19:32:00Z', now, 'es')).toBe('Venciendo');
    expect(formatHoldRemaining('2027-01-10T19:32:00Z', now, 'en')).toBe('Expiring');

    const indicator = computeNowIndicator(now, '2027-01-10', CORDOBA_TZ, 540, 1440);
    expect(indicator).not.toBeNull();
    expect(indicator?.minute).toBe(992); // 16 * 60 + 32
    expect(indicator?.timeLabel).toBe('16:32');
    expect(indicator?.rowIndex).toBe(16); // (992 - 540) = 452 -> floor(452 / 30) + 1 = 16

    // Post-midnight now indicator: 2027-01-11T03:45:00Z is 00:45 on Jan 11 in Cordoba (minute 1485 of Jan 10)
    const afterMidnight = new Date('2027-01-11T03:45:00Z');
    const lateIndicator = computeNowIndicator(afterMidnight, '2027-01-10', CORDOBA_TZ, 540, 1530);
    expect(lateIndicator?.minute).toBe(1485);
    expect(lateIndicator?.timeLabel).toBe('00:45');
  });

  it('excludes blocks from booking counts on both day summary and court columns', () => {
    const agenda: Agenda = {
      date: '2027-01-10',
      opensMinute: 540,
      closesMinute: 1440,
      courts: [COURT_PADEL_90, COURT_FOOTBALL_60],
      bookings: [
        makeBooking({ id: 'b1', kind: 'ONLINE', court: COURT_PADEL_90 }),
        makeBooking({
          id: 'blk1',
          kind: 'BLOCK',
          court: COURT_PADEL_90,
          startsAt: '2027-01-10T15:00:00Z',
          endsAt: '2027-01-10T16:30:00Z',
          customerName: null,
          notes: 'Red',
        }),
        makeBooking({
          id: 'blk2',
          kind: 'BLOCK',
          court: COURT_FOOTBALL_60,
          startsAt: '2027-01-10T15:00:00Z',
          endsAt: '2027-01-10T16:00:00Z',
          customerName: null,
          notes: 'Césped',
        }),
      ],
    };

    const model = buildAgendaGridModel(agenda, CORDOBA_TZ);
    expect(model.totalBookings).toBe(1);
    expect(model.courts[0].bookings).toHaveLength(2);
    expect((model.courts[0] as { bookingCount?: number }).bookingCount).toBe(1);
    expect((model.courts[1] as { bookingCount?: number }).bookingCount).toBe(0);
  });

  it('converts club-local minutes (including post-midnight) to exact UTC ISO instants regardless of browser TZ', () => {
    // 19:30 Cordoba on 2027-01-10 -> 22:30Z
    expect(clubLocalMinuteToUtcIso('2027-01-10', 1170, CORDOBA_TZ)).toBe('2027-01-10T22:30:00.000Z');
    // 01:00 next day (minute 1500 of 2027-01-10) in Cordoba -> 2027-01-11T04:00:00.000Z
    expect(clubLocalMinuteToUtcIso('2027-01-10', 1500, CORDOBA_TZ)).toBe('2027-01-11T04:00:00.000Z');
  });

  it('enforces Spec 06 action eligibility: before start, after start, 7-day correction window, blocks, and WhatsApp URL', () => {
    const booking = makeBooking({
      startsAt: '2027-01-10T18:00:00Z',
      endsAt: '2027-01-10T19:30:00Z',
      status: 'CONFIRMED',
      priceCents: 3_200_000,
      depositCents: 960_000,
      paymentStatus: 'PAID',
    });

    // Before start: cannot mark completed or no-show, can cancel with full refund
    const before = computeBookingActions(booking, new Date('2027-01-10T17:59:00Z'));
    expect(before.canMarkCompleted).toBe(false);
    expect(before.canMarkNoShow).toBe(false);
    expect(before.statusLockedBeforeStart).toBe(true);
    expect(before.canCancel).toBe(true);
    expect(before.willRefundDeposit).toBe(true);
    expect(before.balanceCents).toBe(2_240_000);

    // After start: can mark completed or no-show
    const afterStart = computeBookingActions(booking, new Date('2027-01-10T18:00:00Z'));
    expect(afterStart.canMarkCompleted).toBe(true);
    expect(afterStart.canMarkNoShow).toBe(true);

    // Completed within 7 days of end: can correct to NO_SHOW only
    const completed = { ...booking, status: 'COMPLETED' as const };
    const within7d = computeBookingActions(completed, new Date('2027-01-17T19:30:00Z'));
    expect(within7d.canMarkNoShow).toBe(true);
    expect(within7d.canMarkCompleted).toBe(false);
    expect(within7d.canCancel).toBe(false);

    // Completed past 7 days of end: correction window closed
    const past7d = computeBookingActions(completed, new Date('2027-01-17T19:30:01Z'));
    expect(past7d.canMarkNoShow).toBe(false);
    expect(past7d.correctionWindowClosed).toBe(true);

    // Block: no completed/no-show, no balance, requires non-empty notes, can cancel without refund
    const block = makeBooking({ kind: 'BLOCK', status: 'CONFIRMED', priceCents: 0, depositCents: 0 });
    const blockActions = computeBookingActions(block, new Date('2027-01-10T19:00:00Z'));
    expect(blockActions.isBlock).toBe(true);
    expect(blockActions.canMarkCompleted).toBe(false);
    expect(blockActions.canMarkNoShow).toBe(false);
    expect(blockActions.canRecordBalance).toBe(false);
    expect(blockActions.requiresNonEmptyNotes).toBe(true);
    expect(blockActions.canCancel).toBe(true);
    expect(blockActions.willRefundDeposit).toBe(false);

    expect(buildWhatsAppUrl('+54 351 555-0101', 'Hola Ana')).toBe(
      'https://wa.me/543515550101?text=Hola%20Ana',
    );
    expect(buildWhatsAppUrl('---', 'Hola')).toBeNull();
  });

  it('parses Argentine price strings into integer cents and refuses malformed values', () => {
    expect(parsePriceToCents('7200')).toBe(720_000);
    expect(parsePriceToCents('7.200')).toBe(720_000);
    expect(parsePriceToCents('40.000,50')).toBe(4_000_050);
    expect(parsePriceToCents('40000,5')).toBe(4_000_050);
    expect(parsePriceToCents('0')).toBe(0);
    expect(parsePriceToCents('4e4')).toBeNull();
    expect(parsePriceToCents('-5')).toBeNull();
    expect(parsePriceToCents('1.0000')).toBeNull();
  });
});
