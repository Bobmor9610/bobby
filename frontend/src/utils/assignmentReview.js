const BLOCKED_REVIEW_REASONS = new Set(['cancelled_auto_assign', 'invalid_code_parts']);

export function normalizeExcelTechnicianCodeSingle(value = '') {
  const rawValue = String(value || '').trim().toUpperCase();
  if (!rawValue) {
    return '';
  }

  const inlineMatch = rawValue.match(/([A-Z]{1,4}(?:-[A-Z]{1,4})?)/);
  if (inlineMatch?.[1]) {
    return inlineMatch[1];
  }

  if (/^[A-Z]{1,4}(?:-[A-Z]{1,4})?$/.test(rawValue)) {
    return rawValue;
  }

  return '';
}

export function splitExcelTechnicianCodes(value = '') {
  return String(value || '')
    .split(/[,;|]/)
    .map((entry) => normalizeExcelTechnicianCodeSingle(entry))
    .filter(Boolean);
}

export function buildTechnicianExcelCodeLookup(technicians = []) {
  const codeEntries = new Map();
  const ambiguousCodes = new Set();

  for (const technician of technicians || []) {
    const codes = splitExcelTechnicianCodes(technician?.excelTechnicianCode);
    if (!codes.length) {
      continue;
    }

    for (const code of codes) {
      if (!code || ambiguousCodes.has(code)) {
        continue;
      }
      if (codeEntries.has(code) && String(codeEntries.get(code)?.id) !== String(technician.id)) {
        codeEntries.delete(code);
        ambiguousCodes.add(code);
        continue;
      }
      codeEntries.set(code, technician);
    }
  }

  return codeEntries;
}

export function getOrderImportedExcelCode(order = {}) {
  return (
    order.importedExcelCode ||
    order.excelTechnicianCode ||
    order.techId ||
    [order.areaCode, order.techCode].filter(Boolean).join('-') ||
    ''
  );
}

export function resolveReviewOrderExcelTechnician(order = {}, technicians = [], options = {}) {
  const lookup = buildTechnicianExcelCodeLookup(technicians);
  const canUseTechnician =
    typeof options.canUseTechnician === 'function'
      ? options.canUseTechnician
      : () => true;
  const candidates = [
    order.importedExcelCode,
    order.excelTechnicianCode,
    order.techId,
    order.techCode,
    [order.areaCode, order.techCode].filter(Boolean).join('-'),
  ]
    .flatMap((value) => splitExcelTechnicianCodes(value))
    .filter(Boolean);

  for (const code of candidates) {
    const technician = lookup.get(code);
    if (technician) {
      if (!canUseTechnician(technician, code, order)) {
        return { technician: null, matchedCode: code, blockReason: 'outside_coverage' };
      }
      return { technician, matchedCode: code };
    }
  }

  return { technician: null, matchedCode: '', blockReason: '' };
}

export function getAssignmentReviewAcceptTarget(order = {}, technicians = [], options = {}) {
  const reviewReasons = Array.isArray(order.reviewReasons) ? order.reviewReasons : [];
  const primaryReasonCode = String(order.reviewPrimaryReason || reviewReasons[0]?.code || '').trim();
  const blockedReason = reviewReasons.find((entry) => BLOCKED_REVIEW_REASONS.has(String(entry?.code || '').trim()));

  if (blockedReason || BLOCKED_REVIEW_REASONS.has(primaryReasonCode)) {
    return {
      eligible: false,
      technician: null,
      matchedCode: '',
      blockReason: blockedReason?.code || primaryReasonCode,
    };
  }

  const { technician, matchedCode, blockReason } = resolveReviewOrderExcelTechnician(order, technicians, options);
  if (!technician?.id) {
    return { eligible: false, technician: null, matchedCode, blockReason: blockReason || 'no_match' };
  }

  return { eligible: true, technician, matchedCode, blockReason: '' };
}

export function countAssignmentReviewAcceptEligible(orders = [], technicians = [], options = {}) {
  return (orders || []).reduce((count, order) => {
    return count + (getAssignmentReviewAcceptTarget(order, technicians, options).eligible ? 1 : 0);
  }, 0);
}
