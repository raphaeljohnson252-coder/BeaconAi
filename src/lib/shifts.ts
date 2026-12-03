import type {
  DailyShiftRow,
  ShiftBucketStats,
  ShiftSummaryTotals,
  TrackedEmailComputed,
  WorkShift,
} from '../types';

export const OFFICE_TIMEZONE = 'Africa/Lagos';

export interface ClassifiedShift {
  shift: WorkShift;
  /** YYYY-MM-DD in Africa/Lagos (post-midnight 00:00-02:00 belongs to the prior night's shiftDate) */
  shiftDate: string;
  /** Short readable label e.g. "Dec 3" */
  shiftDateLabel: string;
  /** Formatted local Lagos clock e.g. "3:42 PM WAT" */
  lagosTimeLabel: string;
}

const lagosPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: OFFICE_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const lagosClockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: OFFICE_TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function getLagosParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = lagosPartsFormatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  const rawHour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    // Intl hour12:false can return 24 for midnight in some engines
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get('minute'),
  };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function previousYmd(year: number, month: number, day: number): string {
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() - 1);
  return formatYmd(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

export function formatShiftDateLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return shortDateFormatter.format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Classifies an ISO timestamp into Lagos office shifts (Africa/Lagos, WAT / GMT+1):
 * - Day Shift:   3:00 PM – 6:00 PM WAT (15:00 – 18:00)
 * - Night Shift: 11:00 PM – 2:00 AM WAT (23:00 – 23:59 same shiftDate; 00:00 – 02:00 tied to previous evening's shiftDate)
 * - Off-Hours:   outside both active office shift windows
 */
export function classifyLagosShift(isoTimestamp: string): ClassifiedShift {
  const parsedMs = Date.parse(isoTimestamp);
  const date = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  const { year, month, day, hour, minute } = getLagosParts(date);
  const totalMinutes = hour * 60 + minute;

  let shift: WorkShift = 'off';
  let shiftDate = formatYmd(year, month, day);

  if (totalMinutes >= 15 * 60 && totalMinutes <= 18 * 60) {
    shift = 'day';
  } else if (totalMinutes >= 23 * 60) {
    shift = 'night';
  } else if (totalMinutes <= 2 * 60) {
    shift = 'night';
    shiftDate = previousYmd(year, month, day);
  }

  return {
    shift,
    shiftDate,
    shiftDateLabel: formatShiftDateLabel(shiftDate),
    lagosTimeLabel: `${lagosClockFormatter.format(date)} WAT`,
  };
}

export function getCurrentLagosShiftInfo(): {
  shift: WorkShift;
  shiftLabel: string;
  lagosTimeLabel: string;
  todayShiftDate: string;
} {
  const info = classifyLagosShift(new Date().toISOString());
  const shiftLabel =
    info.shift === 'day'
      ? 'Day Shift active (3–6 PM WAT)'
      : info.shift === 'night'
        ? 'Night Shift active (11 PM–2 AM WAT)'
        : 'Outside shift hours';

  return {
    shift: info.shift,
    shiftLabel,
    lagosTimeLabel: info.lagosTimeLabel,
    todayShiftDate: info.shiftDate,
  };
}

export function formatShiftShortName(shift: WorkShift): string {
  if (shift === 'day') return 'Day · 3–6 PM';
  if (shift === 'night') return 'Night · 11 PM–2 AM';
  return 'Off-hours';
}

export function formatShiftCsvLabel(shift: WorkShift): string {
  if (shift === 'day') return 'Day Shift (3-6 PM WAT)';
  if (shift === 'night') return 'Night Shift (11 PM-2 AM WAT)';
  return 'Off-Hours (WAT)';
}

function emptyBucket(): ShiftBucketStats {
  return { sent: 0, opened: 0, bounced: 0, replied: 0 };
}

function addEmailToBucket(bucket: ShiftBucketStats, email: TrackedEmailComputed): void {
  bucket.sent += 1;
  if (email.validOpenCount > 0 || email.totalClickCount > 0 || email.replyCount > 0) {
    bucket.opened += 1;
  }
  if (email.delivery.status === 'bounced' || email.delivery.status === 'rate_limited') {
    bucket.bounced += 1;
  }
  if (email.replyCount > 0) {
    bucket.replied += 1;
  }
}

export function buildLagosShiftAnalytics(
  emails: TrackedEmailComputed[],
  days = 14
): {
  totals: ShiftSummaryTotals;
  dailyRows: DailyShiftRow[];
} {
  const totals: ShiftSummaryTotals = {
    day: emptyBucket(),
    night: emptyBucket(),
    off: emptyBucket(),
  };

  // Build ordered 14-day Lagos shift calendar (most recent first for breakdown table)
  const nowParts = getLagosParts(new Date());
  const rowMap = new Map<string, DailyShiftRow>();
  const orderedDates: string[] = [];

  for (let i = 0; i < days; i++) {
    const utc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day));
    utc.setUTCDate(utc.getUTCDate() - i);
    const ymd = formatYmd(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
    orderedDates.push(ymd);
    rowMap.set(ymd, {
      date: ymd,
      label: formatShiftDateLabel(ymd),
      day: emptyBucket(),
      night: emptyBucket(),
      off: emptyBucket(),
      totalSent: 0,
    });
  }

  for (const email of emails) {
    addEmailToBucket(totals[email.shift], email);
    const row = rowMap.get(email.shiftDate);
    if (row) {
      addEmailToBucket(row[email.shift], email);
      row.totalSent += 1;
    }
  }

  const dailyRows = orderedDates.map((d) => rowMap.get(d)!);
  return { totals, dailyRows };
}
