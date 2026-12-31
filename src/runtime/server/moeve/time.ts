const DAY_MS = 86_400_000;

/** MÖVE notes local dates and times without a zone. */
const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** A moment as MÖVE writes it: `20270115` and `93005` for 09:30:05. */
export function moeveTimeOf(moment: Date) {
  const parts = Object.fromEntries(clock.formatToParts(moment).map(({ type, value }) => [type, value]));
  return {
    date: Number(`${parts.year}${parts.month}${parts.day}`),
    time: Number(`${parts.hour}${parts.minute}${parts.second}`),
  };
}

/** The week of a moment as MÖVE writes a delivery week: `20270002` for the second one of 2027. */
export function moeveWeekOf(moment: Date): number {
  const { date } = moeveTimeOf(moment);
  const day = Date.UTC(Math.floor(date / 10_000), (Math.floor(date / 100) % 100) - 1, date % 100);
  // The Thursday of a week says which year it belongs to.
  const thursday = day + (3 - ((new Date(day).getUTCDay() + 6) % 7)) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  return year * 10_000 + 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY_MS / 7);
}

/** The moment a day begins for MÖVE: `2027-01-15` at midnight in Germany. */
export function startOfDay(day: string): Date {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  // Germany is one or two hours ahead.
  const summer = new Date(midnight - 2 * 3_600_000);
  return moeveTimeOf(summer).time === 0 ? summer : new Date(midnight - 3_600_000);
}

export const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The day it is for MÖVE. */
export const dayOf = (moment: Date) => String(moeveTimeOf(moment).date).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
