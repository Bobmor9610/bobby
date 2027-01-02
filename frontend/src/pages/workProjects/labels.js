export const PROJECT_STATUS_LABELS = Object.freeze({ active: 'نشط', completed: 'مكتمل', cancelled: 'ملغى' });
export const SITE_TYPE_LABELS = Object.freeze({ school: 'مدرسة', building: 'مبنى', other: 'أخرى' });
export const PRECISION_LABELS = Object.freeze({ exact: 'دقيقة', approximate: 'تقريبية', unknown: 'غير معروفة' });

// Arabic-Indic and Persian digits to 0-9, for quantities and searches typed on an Arabic keyboard.
export const asciiDigits = (text) => String(text ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 0xF));

export const SITE_STATUS_TONES = Object.freeze({
  new: 'is-info', ready: 'is-ok', planned: 'is-info', in_progress: 'is-warn', installed: 'is-ok', cancelled: 'is-bad', closed: 'is-muted',
});

const TIME_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
// YYYY-MM-DD HH:mm in Riyadh.
export const riyadhTime = (instant) => {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return '';
  const part = Object.fromEntries(TIME_FORMAT.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
};

export const CAPACITY_PROBLEM = 'السعة رقم صحيح من 1 إلى 100.';
// Units per day as typed (Arabic digits too); undefined when the server would refuse it.
export const capacityOf = (text) => {
  const digits = asciiDigits(text).trim();
  const value = /^\d+$/.test(digits) ? Number(digits) : 0;
  return value >= 1 && value <= 100 ? value : undefined;
};

// Plan dates are YYYY-MM-DD calendar days, so the arithmetic is done in UTC.
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const planDayLabel = (date) => `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${date.slice(5)}`;
export const addDays = (date, count) => new Date(Date.parse(`${date}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
