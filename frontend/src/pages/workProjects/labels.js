export const PROJECT_STATUS_LABELS = Object.freeze({ active: 'نشط', completed: 'مكتمل', cancelled: 'ملغى' });
export const SITE_TYPE_LABELS = Object.freeze({ school: 'مدرسة', building: 'مبنى', other: 'أخرى' });
export const PRECISION_LABELS = Object.freeze({ exact: 'دقيقة', approximate: 'تقريبية', unknown: 'غير معروفة' });

// Arabic-Indic and Persian digits to 0-9, for quantities and searches typed on an Arabic keyboard.
export const asciiDigits = (text) => String(text ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 0xF));
