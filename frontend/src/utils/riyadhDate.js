// The calendar day in Riyadh (UTC+3, no daylight saving) as YYYY-MM-DD. The accounting screens compare and default dates by this day,
// never by the browser's own time zone.
const riyadhDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' });

// The Riyadh day of an instant (ISO text, a Date or a timestamp); '' when the value is not a valid instant.
export const riyadhDate = (instant) => {
  const at = new Date(instant);
  return Number.isFinite(at.getTime()) ? riyadhDay.format(at) : '';
};

// Today in Riyadh.
export const riyadhToday = () => riyadhDate(new Date());

// An instant as Riyadh date and time, "YYYY-MM-DD HH:mm" (24-hour, Latin digits); '' when the value is not a valid instant.
const riyadhClock = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const riyadhDateTime = (instant) => {
  const at = new Date(instant);
  if (instant === null || instant === undefined || instant === '' || !Number.isFinite(at.getTime())) return '';
  const p = Object.fromEntries(riyadhClock.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
