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
