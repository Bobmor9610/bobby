const ARABIC_INDIC_ZERO = 0x0660;
const EASTERN_ARABIC_INDIC_ZERO = 0x06f0;

/** Normalize the decimal scripts used by the field teams without broad Unicode coercion. */
export function normalizeOtpCode(value) {
  return String(value ?? "")
    .replace(/\s+/gu, "")
    .replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - ARABIC_INDIC_ZERO))
    .replace(/[۰-۹]/gu, (digit) => String(digit.charCodeAt(0) - EASTERN_ARABIC_INDIC_ZERO));
}
