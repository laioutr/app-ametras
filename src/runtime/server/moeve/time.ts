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
