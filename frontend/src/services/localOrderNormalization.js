import { isZamilAwaitingOtpStatus, isZamilUncompletedStatus } from '../utils/zamilStatus';
const FAST_DELIVERY_CITIES = ['الدمام', 'جدة', 'الرياض', 'الخبر', 'الظهران', 'جازان', 'رأس تنورة'];
const TECH_ASSIGNMENT_REGEX = /\*\s*([A-Z]{1,4}(?:-[A-Z]{1,4})?)\s*-\s*by:/gm;
const REVERSED_TECH_ASSIGNMENT_OVERRIDES = new Map([['W-J', 'J-W']]);
const KNOWN_TECH_AREA_CODES = new Set([
  'A',
  'B',
  'BR',
  'BUR',
  'D',
  'DH',
  'G',
  'H',
  'HB',
  'I',
  'J',
  'JD',
  'JED',
  'KHF',
  'KH',
  'M',
  'MD',
  'MED',
  'Q',
  'QAS',
  'R',
  'RAS',
  'RE',
  'RS',
  'S',
  'W',
  'Y',
  'YAN',
  'YNB',
]);
const KNOWN_TECH_SHORT_CODES = new Set(['A', 'D', 'E', 'G', 'H', 'J', 'M', 'MUB', 'Q', 'R', 'S', 'W', 'Y']);
const AREA_NAME_BY_CODE = new Map([
  ['BUR', 'Buraydah'],
  ['D', 'Dammam'],
  ['DH', 'Dhahran'],
  ['H', 'Al Ahsa'],
  ['J', 'Jubail'],
  ['JED', 'Jeddah'],
  ['KH', 'Khobar'],
  ['MD', 'Madinah'],
  ['MED', 'Madinah'],
  ['Q', 'Qatif'],
  ['QAS', 'Qassim'],
  ['R', 'Riyadh'],
  ['RAS', 'Ras Tanura'],
  ['RS', 'Ras Tanura'],
  ['YAN', 'Yanbu'],
  ['YNB', 'Yanbu'],
]);
const TECH_SHORT_NAME_BY_CODE = new Map([
  ['A', 'Ali'],
  ['G', 'Ghulam'],
  ['M', 'Mohsin'],
  ['MUB', 'Mubsher'],
  ['R', 'Rashid'],
  ['W', 'Waseem'],
]);

const parseExcelLikeDateString = (value) => {
  const normalized = String(value || '').trim();
  if (!normalized) {
    return '';
  }

  const dayFirstMatch = normalized.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (dayFirstMatch) {
    const [, day, month, year] = dayFirstMatch;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const yearFirstMatch = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (yearFirstMatch) {
    const [, year, month, day] = yearFirstMatch;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  return normalized;
};

const cleanDeviceLine = (value) =>
  String(value || '')
    .trim()
    .replace(/^\*\s*/, '')
    .replace(/\s*\(\s*With Installation\s*\)\s*$/i, '')
    .trim();

const parseDeviceLines = (value) => {
  const rawLines = String(value || '')
    .split(/\r?\n/)
    .map((line) => cleanDeviceLine(line))
    .filter(Boolean);
  const expandedLines = [];

  rawLines.forEach((line) => {
    const quantityMatch = line.match(/^(\d+)\s*[Xx]\s*(.+)$/);
    const quantity = quantityMatch ? Math.max(1, Number(quantityMatch[1]) || 1) : 1;
    const deviceName = cleanDeviceLine(quantityMatch ? quantityMatch[2] : line);
    for (let index = 0; index < quantity; index += 1) {
      expandedLines.push(deviceName);
    }
  });

  return {
    rawLines,
    expandedLines,
  };
};

const inferAcTypeFromDeviceName = (value) => {
  const text = String(value || '').trim().toLowerCase();
  if (text.includes('window') || text.includes('شباك')) {
    return 'window';
  }
  if (text.includes('cassette') || text.includes('كاسيت')) {
    return 'cassette';
  }
  if (text.includes('duct') || text.includes('دكت')) {
    return 'duct';
  }
  if (text.includes('concealed') || text.includes('مخفي')) {
    return 'concealed';
  }
  return 'split';
};

const resolveAcDetailType = (item = {}) => {
  const sourceText = [item?.name, item?.description, item?.type]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  return inferAcTypeFromDeviceName(sourceText);
};

const normalizeAcDetails = (items = []) =>
  (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const sourceText = [item?.name, item?.description, item?.type]
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .join(' ');
      if (!sourceText) {
        return null;
      }
      const type = resolveAcDetailType(item);
      const quantity = Math.max(1, Number(item?.quantity) || 1);
      return {
        id: String(item?.id || `ac-${index}-${type}`),
        type,
        name: String(item?.name || item?.description || '').trim(),
        description: String(item?.description || item?.name || '').trim(),
        quantity,
      };
    })
    .filter(Boolean);

const normalizeDeliveryType = (value) => {
  const normalized = String(value || 'none').trim().toLowerCase();
  return ['none', 'standard', 'express_24h'].includes(normalized) ? normalized : 'none';
};

const isFastDeliveryCity = (city) => FAST_DELIVERY_CITIES.includes(String(city || '').trim());

const normalizeImportedInstallationStatus = (value) => {
  const status = String(value || '').trim().toLowerCase();
  if (!status) {
    return 'pending';
  }
  if (status.includes('check shipment') || status.includes('shipment check') || status.includes('warehouse')) {
    return 'pending';
  }
  if (status.includes('canceled') || status.includes('cancelled') || status.includes('cancel')) {
    return 'canceled';
  }
  if (status.includes('partial') || status.includes('partially') || status.includes('جزئ')) {
    return 'pending';
  }
  if (isZamilUncompletedStatus(status)) {
    return 'pending';
  }
  if (isZamilAwaitingOtpStatus(status)) {
    return 'in_transit';
  }
  if (
    status.includes('completed') ||
    status.includes('closed') ||
    status.includes('installed') ||
    status.includes('delivered') ||
    status.includes('done') ||
    status.includes('مكتمل') ||
    status.includes('مغلق') ||
    status.includes('منجز')
  ) {
    return 'completed';
  }
  if (
    status.includes('return') ||
    status.includes('refund') ||
    status.includes('إرجاع') ||
    status.includes('ارجاع') ||
    status.includes('مرتجع') ||
    status.includes('استرجاع')
  ) {
    return 'return';
  }
  if (
    status.includes('scheduled') ||
    status.includes('assigned') ||
    status.includes('shipped') ||
    status.includes('ready to pickup') ||
    status.includes('pick up requested') ||
    status.includes('rescheduled') ||
    status.includes('waiting customer confirmation')
  ) {
    return 'scheduled';
  }
  return 'pending';
};

const buildAcDetailsFromDeviceLines = (devicesText, bundledItems = 0) => {
  const { expandedLines } = parseDeviceLines(devicesText);
  const items = [];

  expandedLines.forEach((deviceName, index) => {
    const type = inferAcTypeFromDeviceName(deviceName);
    items.push({
      id: `ac-${index}-${type}`,
      type,
      name: deviceName,
      quantity: 1,
    });
  });

  if (!items.length) {
    items.push({
      id: 'ac-0-split',
      type: 'split',
      name: '',
      quantity: Math.max(1, Number(bundledItems) || 1),
    });
  }

  return items;
};

const extractDistrictFromShippingAddress = (shippingAddress, shippingCity) => {
  const city = String(shippingCity || '').trim().toLowerCase();
  const parts = String(shippingAddress || '')
    .replace(/^.*?\s-\s*/, '')
    .split(',')
    .map((part) => String(part || '').trim())
    .filter(Boolean);

  if (!parts.length) {
    return String(shippingCity || '').trim();
  }

  const cityIndex = parts.findIndex((part) => String(part || '').trim().toLowerCase() === city);
  if (cityIndex > 0) {
    return parts[cityIndex - 1];
  }

  return parts[1] || parts[0] || String(shippingCity || '').trim();
};

const parseTechnicianAssignment = (value) => {
  const matches = Array.from(String(value || '').matchAll(TECH_ASSIGNMENT_REGEX));
  const rawTechId = String(matches.at(-1)?.[1] || '').trim().toUpperCase();
  const techId = REVERSED_TECH_ASSIGNMENT_OVERRIDES.get(rawTechId) || rawTechId || null;
  if (!techId) {
    return {
      techId: null,
      areaCode: null,
      techCode: null,
      areaName: null,
      techShortName: null,
    };
  }

  const [areaCode = '', techCode = ''] = techId.split('-');
  return {
    techId,
    areaCode: areaCode || null,
    techCode: techCode || null,
    areaName: AREA_NAME_BY_CODE.get(areaCode) || null,
    techShortName: TECH_SHORT_NAME_BY_CODE.get(techCode) || null,
  };
};

const getTechnicianAssignmentIssues = (assignment = {}) => {
  const techId = String(assignment.techId || '').trim().toUpperCase();
  const areaCode = String(assignment.areaCode || techId.split('-')[0] || '').trim().toUpperCase();
  const techCode = String(assignment.techCode || techId.split('-').slice(1).join('-') || '').trim().toUpperCase();
  const missingAreaCode = Boolean(techId) && (!areaCode || !KNOWN_TECH_AREA_CODES.has(areaCode));
  const missingTechCode = Boolean(techId) && (!techCode || !KNOWN_TECH_SHORT_CODES.has(techCode));

  return {
    techId: techId || null,
    areaCode: areaCode || null,
    techCode: techCode || null,
    missingAreaCode,
    missingTechCode,
    needsReview: missingAreaCode || missingTechCode,
  };
};

const buildGoogleMapsLink = (value) => {
  const query = String(value || '').trim();
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '';
};

const buildStructuredNotes = (lines = []) =>
  lines
    .filter(([, value]) => String(value || '').trim())
    .map(([label, value]) => `${label}: ${String(value || '').trim()}`)
    .join('\n');

const buildOrderImportMeta = (values = {}) => ({
  soId: String(values.soId || '').trim(),
  woId: String(values.woId || '').trim(),
  email: String(values.email || '').trim(),
  deliveryDate: String(values.deliveryDate || '').trim(),
  pickupDate: String(values.pickupDate || '').trim(),
  installationDate: String(values.installationDate || '').trim(),
  taskDateBasis: String(values.taskDateBasis || '').trim(),
  excelStatus: String(values.excelStatus || values.externalStatus || '').trim(),
  withinSLA: String(values.withinSLA || '').trim(),
  exceedSLA: String(values.exceedSLA || '').trim(),
  courier: String(values.courier || '').trim(),
  courierNum: String(values.courierNum || '').trim(),
  chatLog: String(values.chatLog || '').trim(),
  techId: String(values.techId || '').trim(),
  areaCode: String(values.areaCode || '').trim(),
  techCode: String(values.techCode || '').trim(),
  areaName: String(values.areaName || '').trim(),
  techShortName: String(values.techShortName || '').trim(),
});

const mergeOrderImportMeta = (...sources) =>
  sources.reduce((merged, source = {}) => {
    Object.entries(source || {}).forEach(([key, value]) => {
      const normalizedValue = String(value || '').trim();
      if (normalizedValue) {
        merged[key] = normalizedValue;
      }
    });
    return merged;
  }, {});

export function createLocalOrderNormalization({
  extractExcelStatusFromNotes,
  extractImportReferenceValue,
  getLocalOrderTaskDate,
  normalizeSaudiPhoneNumber,
  nowIso,
} = {}) {
  const readMappedTechnicianAssignment = (order = {}) => {
    const directTechId = String(order.techId || extractImportReferenceValue(order, 'Tech ID') || '').trim();
    if (directTechId) {
      return parseTechnicianAssignment(`* ${directTechId} - by:`);
    }

    const directAreaCode = String(order.areaCode || extractImportReferenceValue(order, 'Area Code') || '').trim();
    const directTechCode = String(order.techCode || extractImportReferenceValue(order, 'Tech Code') || '').trim();
    const combinedCode = [directAreaCode, directTechCode].filter(Boolean).join('-');
    if (combinedCode) {
      return parseTechnicianAssignment(`* ${combinedCode} - by:`);
    }

    return parseTechnicianAssignment(
      order.chatLog || extractImportReferenceValue(order, 'Chat Log') || extractImportReferenceValue(order, 'Chat message') || ''
    );
  };

  const normalizeManualExcelStyleOrderPayload = (payload = {}) => {
    const soId = String(payload.soId || payload.requestNumber || '').trim();
    const woId = String(payload.woId || '').trim();
    const customerName = String(payload.customer || payload.customerName || '').trim();
    const email = String(payload.email || '').trim();
    const phone = String(payload.phone || '').trim();
    const secondaryPhone = String(payload.secondaryPhone || '').trim();
    const whatsappPhone = String(payload.whatsappPhone || payload.phone || '').trim();
    const deliveryDate = parseExcelLikeDateString(payload.deliveryDate);
    const installationDate = parseExcelLikeDateString(payload.installationDate || payload.instDate || payload.preferredDate);
    const pickupDate = parseExcelLikeDateString(payload.pickupDate);
    const preferredDate = deliveryDate || installationDate || pickupDate;
    const externalStatus = String(payload.status || 'Scheduled').trim();
    const shippingCity = String(payload.shippingCity || payload.city || '').trim();
    const shippingAddress = String(payload.shippingAddress || payload.addressText || payload.address || '').trim();
    const explicitDistrict = String(payload.district || '').trim();
    const landmark = String(payload.landmark || '').trim();
    const mapLink = String(payload.mapLink || '').trim();
    const preferredTime = String(payload.preferredTime || payload.scheduledTime || '09:00').trim() || '09:00';
    const devicesText = String(payload.devices || '').trim();
    const bundledItems = Math.max(0, Number(payload.bundledItems) || 0);
    const withinSLA = payload.withinSLA === 'Yes' || payload.withinSLA === true ? 'Yes' : '';
    const exceedSLA = payload.exceedSLA === 'Yes' || payload.exceedSLA === true ? 'Yes' : '';
    const courier = String(payload.courier || '').trim();
    const courierNum = String(payload.courierNum || '').trim();
    const chatLog = String(payload.chatLog || payload.chat_message || '').trim();
    const deviceInfo = parseDeviceLines(devicesText);
    const devCount = Math.max(bundledItems, deviceInfo.expandedLines.length);
    const acDetails = buildAcDetailsFromDeviceLines(devicesText, bundledItems);
    const technicianAssignment = parseTechnicianAssignment(chatLog);
    const technicianAssignmentReview = getTechnicianAssignmentIssues(technicianAssignment);

    if (!soId || !customerName || !phone || !preferredDate || !devicesText || !shippingCity || !shippingAddress) {
      return {
        error: 'SO ID, Customer, Phone, Delivery/Installation/Pickup date, Devices, Shipping City, and Shipping Address are required.',
      };
    }

    const notes = buildStructuredNotes([
      ['SO ID', soId],
      ['WO ID', woId],
      ['Customer', customerName],
      ['Email', email],
      ['Phone', phone],
      ['Secondary phone', secondaryPhone],
      ['WhatsApp phone', whatsappPhone],
      ['Delivery date', deliveryDate],
      ['Pickup date', pickupDate],
      ['Installation date', installationDate],
      ['Preferred time', preferredTime],
      ['Excel status', externalStatus],
      ['Bundled items', bundledItems ? String(bundledItems) : ''],
      ['Device count', devCount ? String(devCount) : ''],
      ['Shipping city', shippingCity],
      ['District', explicitDistrict],
      ['Shipping address', shippingAddress],
      ['Landmark', landmark],
      ['Map link', mapLink],
      ['Devices', deviceInfo.rawLines.join(' | ')],
      ['Completed within SLA', withinSLA],
      ['Completed Exceed SLA', exceedSLA],
      ['Courier', courier],
      ['Courier number', courierNum],
      ['Chat Log', chatLog],
      ['Tech ID', technicianAssignment.techId],
      ['Area Code', technicianAssignment.areaCode],
      ['Tech Code', technicianAssignment.techCode],
      ['Area Name', technicianAssignment.areaName],
      ['Tech Short Name', technicianAssignment.techShortName],
    ]);
    const importMeta = buildOrderImportMeta({
      soId,
      woId,
      email,
      deliveryDate,
      pickupDate,
      installationDate,
      taskDateBasis: installationDate ? 'installation' : deliveryDate ? 'delivery' : pickupDate ? 'pickup' : '',
      excelStatus: externalStatus,
      withinSLA,
      exceedSLA,
      courier,
      courierNum,
      chatLog,
      techId: technicianAssignment.techId,
      areaCode: technicianAssignment.areaCode,
      techCode: technicianAssignment.techCode,
      areaName: technicianAssignment.areaName,
      techShortName: technicianAssignment.techShortName,
    });

    return {
      requestNumber: soId,
      soId,
      woId,
      customerName,
      email,
      phone: normalizeSaudiPhoneNumber(phone),
      secondaryPhone: normalizeSaudiPhoneNumber(secondaryPhone),
      whatsappPhone: normalizeSaudiPhoneNumber(whatsappPhone),
      city: shippingCity,
      district: explicitDistrict || extractDistrictFromShippingAddress(shippingAddress, shippingCity),
      addressText: shippingAddress,
      landmark,
      mapLink: mapLink || buildGoogleMapsLink(shippingAddress),
      sourceChannel: String(payload.sourceChannel || payload.source || 'manual').trim() || 'manual',
      serviceSummary: deviceInfo.rawLines.join(' | ') || `${devCount} device(s)`,
      acDetails,
      acCount: Math.max(1, devCount),
      priority: String(payload.priority || 'normal').trim() || 'normal',
      deliveryType: normalizeDeliveryType(payload.deliveryType || (deliveryDate && !installationDate ? 'standard' : 'none')),
      deliveryDate,
      installationDate,
      pickupDate,
      preferredDate,
      preferredTime,
      scheduledDate: '',
      scheduledTime: '',
      coordinationNote: '',
      notes,
      importMeta,
      status: normalizeImportedInstallationStatus(externalStatus),
      externalStatus,
      withinSLA,
      exceedSLA,
      courier,
      courierNum,
      chatLog,
      techId: technicianAssignment.techId,
      areaCode: technicianAssignment.areaCode,
      techCode: technicianAssignment.techCode,
      areaName: technicianAssignment.areaName,
      techShortName: technicianAssignment.techShortName,
      technicianAssignmentReview,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  };

  const extractLocalOrderIdentifiers = (order = {}) => ({
    requestNumber: String(order.requestNumber || order.request_number || '').trim(),
    soId:
      String(
        order.soId ||
          extractImportReferenceValue(order, 'soId') ||
          extractImportReferenceValue(order, 'SO ID') ||
          order.requestNumber ||
          order.request_number ||
          ''
      ).trim(),
    woId: String(order.woId || extractImportReferenceValue(order, 'woId') || extractImportReferenceValue(order, 'WO ID') || '').trim(),
  });

  const findDuplicateLocalOrder = (orders = [], candidate = {}, excludeId = '') => {
    const refs = extractLocalOrderIdentifiers(candidate);
    const normalizedExcludeId = String(excludeId || '').trim();

    return (
      (orders || []).find((order) => {
        if (normalizedExcludeId && String(order.id) === normalizedExcludeId) {
          return false;
        }

        const existingRefs = extractLocalOrderIdentifiers(order);
        return (
          (refs.requestNumber && existingRefs.requestNumber === refs.requestNumber) ||
          (refs.soId && existingRefs.soId === refs.soId) ||
          (refs.woId && existingRefs.woId === refs.woId)
        );
      }) || null
    );
  };

  const buildLocalDuplicateMessage = (order, candidate = {}) => {
    const existingRefs = extractLocalOrderIdentifiers(order);
    const refs = extractLocalOrderIdentifiers(candidate);

    if (refs.woId && existingRefs.woId === refs.woId) {
      return `WO ID already exists: ${refs.woId}`;
    }

    if (refs.soId && existingRefs.soId === refs.soId) {
      return `SO ID already exists: ${refs.soId}`;
    }

    return `Request number already exists: ${refs.requestNumber}`;
  };

  const getOrderDeviceCountForSummary = (order = {}) =>
    Math.max(
      0,
      Number(order?.acCount || order?.ac_count) ||
        normalizeAcDetails(order?.acDetails || order?.serviceItems).reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0)
    ) || 0;

  const mapRemoteOrder = (order = {}) => {
    const technicianAssignment = readMappedTechnicianAssignment(order);
    const existingImportMeta = order.importMeta || order.import_meta || {};
    const importMeta = mergeOrderImportMeta(
      buildOrderImportMeta({
        soId:
          order.soId ||
          order.externalOrderId ||
          order.external_order_id ||
          extractImportReferenceValue(order, 'soId') ||
          extractImportReferenceValue(order, 'SO ID') ||
          order.requestNumber ||
          order.request_number ||
          '',
        woId:
          order.woId ||
          order.externalWorkOrderId ||
          order.external_work_order_id ||
          extractImportReferenceValue(order, 'woId') ||
          extractImportReferenceValue(order, 'WO ID') ||
          '',
        email: order.email || extractImportReferenceValue(order, 'Email') || '',
        deliveryDate: order.deliveryDate || order.delivery_date || extractImportReferenceValue(order, 'Delivery date') || '',
        pickupDate: order.pickupDate || order.pickup_date || extractImportReferenceValue(order, 'Pickup date') || '',
        installationDate: order.installationDate || order.installation_date || extractImportReferenceValue(order, 'Installation date') || '',
        taskDateBasis:
          order.taskDateBasis
          || order.task_date_basis
          || extractImportReferenceValue(order, 'Task date basis')
          || '',
        excelStatus:
          extractImportReferenceValue(order, 'Zamil status') ||
          extractExcelStatusFromNotes(order.notes) ||
          order.externalStatus ||
          order.external_status ||
          order.excelStatus ||
          order.zamilStatus ||
          order.zamil_status,
        withinSLA: order.withinSLA || extractImportReferenceValue(order, 'Completed within SLA') || '',
        exceedSLA: order.exceedSLA || extractImportReferenceValue(order, 'Completed Exceed SLA') || '',
        courier: order.courier || extractImportReferenceValue(order, 'Courier') || '',
        courierNum: order.courierNum || extractImportReferenceValue(order, 'Courier number') || '',
        chatLog: order.chatLog || extractImportReferenceValue(order, 'Chat Log') || extractImportReferenceValue(order, 'Chat message') || '',
        techId: technicianAssignment.techId || '',
        areaCode: technicianAssignment.areaCode || '',
        techCode: technicianAssignment.techCode || '',
        areaName: technicianAssignment.areaName || order.areaName || extractImportReferenceValue(order, 'Area Name') || '',
        techShortName: technicianAssignment.techShortName || order.techShortName || extractImportReferenceValue(order, 'Tech Short Name') || '',
      }),
      existingImportMeta
    );

    return {
      id: order.id || `ORD-${order.numericId || Date.now()}`,
      numericId: Number(order.numericId) || Number(String(order.id || '').replace(/\D/g, '')) || Date.now(),
      requestNumber: order.requestNumber || order.request_number || order.source || order.id,
      soId:
        importMeta.soId ||
        order.requestNumber ||
        order.request_number ||
        '',
      woId: importMeta.woId || '',
      customerName: order.customerName || order.customer_name || '',
      email: importMeta.email || '',
      phone: normalizeSaudiPhoneNumber(order.phone),
      secondaryPhone: normalizeSaudiPhoneNumber(order.secondaryPhone || order.secondary_phone || ''),
      whatsappPhone: normalizeSaudiPhoneNumber(order.whatsappPhone || order.whatsapp_phone || order.phone),
      city: order.city || '',
      district: order.district || '',
      regionKey: order.regionKey || order.region_key || '',
      region: order.region || order.regionEn || order.region_en || '',
      regionAr: order.regionAr || order.region_ar || '',
      regionEn: order.regionEn || order.region_en || order.region || '',
      workType: order.workType || order.work_type || order.serviceSummary || '',
      addressText: order.addressText || order.address_text || order.address || '',
      landmark: order.landmark || '',
      mapLink: order.mapLink || order.map_link || order.address || '',
      sourceChannel: order.sourceChannel || order.source || 'الزامل',
      // Kept as sent (no default): the technician copper section shows only when one of them is 'zamil' (isZamilOrder).
      providerId: String(order.providerId ?? order.provider_id ?? ''),
      orderSourceCode: String(order.orderSourceCode ?? order.order_source_code ?? ''),
      serviceSummary: order.serviceSummary || order.workType || order.work_type || '',
      acCount:
        Math.max(
          0,
          Number(order.acCount || order.ac_count) ||
            normalizeAcDetails(order.acDetails || order.serviceItems).reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0)
        ) || 0,
      priority: order.priority || 'normal',
      deliveryType: normalizeDeliveryType(order.deliveryType || order.delivery_type),
      deliveryDate: importMeta.deliveryDate || '',
      taskDate: order.taskDate || order.task_date || getLocalOrderTaskDate(order),
      preferredDate: order.preferredDate || order.preferred_date || order.scheduledDate || order.scheduled_date || '',
      preferredTime: order.preferredTime || order.preferred_time || order.scheduledTime || order.scheduled_time || '',
      pickupDate: importMeta.pickupDate || '',
      installationDate: importMeta.installationDate || '',
      taskDateBasis: importMeta.taskDateBasis || '',
      scheduledDate: order.scheduledDate || order.scheduled_date || '',
      scheduledTime: order.scheduledTime || order.scheduled_time || '',
      coordinationNote: order.coordinationNote || order.coordination_note || '',
      notes: order.notes || '',
      acDetails: normalizeAcDetails(order.acDetails || order.serviceItems),
      acType: order.acType || order.ac_type || '',
      serviceCategory: order.serviceCategory || order.service_category || '',
      standardDurationMinutes: Number(order.standardDurationMinutes || order.standard_duration_minutes) || 120,
      workStartedAt: order.workStartedAt || order.work_started_at || null,
      completionNote: order.completionNote || order.completion_note || '',
      delayReason: order.delayReason || order.delay_reason || '',
      delayNote: order.delayNote || order.delay_note || '',
      status: order.status || 'pending',
      controlVersion: Math.max(0, Number(order.controlVersion ?? order.control_version ?? 0) || 0),
      externalStatus: importMeta.excelStatus || '',
      exportCount: Math.max(0, Number(order.exportCount || order.export_count || 0)),
      lastExportedAt: order.lastExportedAt || order.last_exported_at || '',
      lastExportedByUserId: order.lastExportedByUserId || order.last_exported_by_user_id || '',
      lastExportedByName: order.lastExportedByName || order.last_exported_by_name || '',
      lastExportedByRole: order.lastExportedByRole || order.last_exported_by_role || '',
      lastExportFormat: order.lastExportFormat || order.last_export_format || '',
      lastExportTabKey: order.lastExportTabKey || order.last_export_tab_key || '',
      lastExportTabPosition: Math.max(0, Number(order.lastExportTabPosition || order.last_export_tab_position || 0)),
      customerAction: order.customerAction || order.customer_action || 'none',
      rescheduleReason: order.rescheduleReason || order.reschedule_reason || '',
      cancellationReason: order.cancellationReason || order.cancellation_reason || '',
      canceledAt: order.canceledAt || order.canceled_at || null,
      completedAt: order.completedAt || order.completed_at || null,
      approvalStatus: order.approvalStatus || order.approval_status || 'pending',
      proofStatus: order.proofStatus || order.proof_status || 'pending_review',
      approvedAt: order.approvedAt || order.approved_at || null,
      approvedBy: order.approvedBy || order.approved_by || '',
      clientSignature: order.clientSignature || order.client_signature || '',
      closurePolicy: order.closurePolicy || order.closure_policy || 'provider_otp',
      zamilClosureStatus: order.zamilClosureStatus || order.zamil_closure_status || 'idle',
      zamilCloseRequestedAt: order.zamilCloseRequestedAt || order.zamil_close_requested_at || null,
      zamilOtpCode: order.zamilOtpCode || order.zamil_otp_code || '',
      zamilOtpSubmittedAt: order.zamilOtpSubmittedAt || order.zamil_otp_submitted_at || null,
      zamilClosedAt: order.zamilClosedAt || order.zamil_closed_at || null,
      suspensionReason: order.suspensionReason || order.suspension_reason || '',
      suspensionNote: order.suspensionNote || order.suspension_note || '',
      suspendedAt: order.suspendedAt || order.suspended_at || null,
      exceptionStatus: order.exceptionStatus || order.exception_status || 'none',
      technicianId: order.technicianId || order.technician_id || '',
      technicianUserId: order.technicianUserId || order.technician_user_id || '',
      technicianName: order.technicianName || order.technician_name || '',
      assignmentSource: order.assignmentSource || order.assignment_source || '',
      assignmentReason: order.assignmentReason || order.assignment_reason || '',
      assignmentAuto: order.assignmentAuto === true || order.assignment_auto === true,
      assignmentCreatedAt: order.assignmentCreatedAt || order.assignment_created_at || '',
      warehouseReceivedAt: order.warehouseReceivedAt || order.warehouse_received_at || null,
      importedExcelCode: order.importedExcelCode || order.imported_excel_code || order.excelTechnicianCode || order.excel_technician_code || '',
      excelTechnicianCode: order.excelTechnicianCode || order.excel_technician_code || order.importedExcelCode || order.imported_excel_code || '',
      reviewReasons: Array.isArray(order.reviewReasons) ? order.reviewReasons : Array.isArray(order.review_reasons) ? order.review_reasons : [],
      reviewPrimaryReason: order.reviewPrimaryReason || order.review_primary_reason || '',
      reviewSummary: order.reviewSummary || order.review_summary || '',
      withinSLA: importMeta.withinSLA || '',
      exceedSLA: importMeta.exceedSLA || '',
      courier: importMeta.courier || '',
      courierNum: importMeta.courierNum || '',
      chatLog: importMeta.chatLog || '',
      techId: importMeta.techId || '',
      areaCode: importMeta.areaCode || '',
      techCode: importMeta.techCode || '',
      areaName: importMeta.areaName || '',
      techShortName: importMeta.techShortName || '',
      importMeta,
      photos: Array.isArray(order.photos) ? order.photos : [],
      extras: order.extras || null,
      createdByUserId: order.createdByUserId || order.created_by_user_id || '',
      createdByName: order.createdByName || order.created_by_name || '',
      createdAt: order.createdAt || order.created_at || nowIso(),
      updatedAt: order.updatedAt || order.updated_at || nowIso(),
      zamilHistory: order.zamilHistory?.version === 1 ? order.zamilHistory : {},
      auditLog: Array.isArray(order.auditLog) ? order.auditLog : [],
    };
  };

  return {
    buildLocalDuplicateMessage,
    findDuplicateLocalOrder,
    getOrderDeviceCountForSummary,
    isFastDeliveryCity,
    mapRemoteOrder,
    normalizeAcDetails,
    normalizeDeliveryType,
    normalizeManualExcelStyleOrderPayload,
  };
}
