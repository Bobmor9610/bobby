const normalizeDeviceName = (value) => String(value || '').trim();

export const normalizeDeviceCatalog = (items = []) => {
  const seen = new Set();
  const normalized = [];

  (Array.isArray(items) ? items : [])
    .map((item) => (typeof item === 'string' ? { name: item } : item))
    .forEach((item) => {
      const name = normalizeDeviceName(item?.name || item?.label || item?.value || '');
      if (!name || seen.has(name)) {
        return;
      }
      seen.add(name);
      normalized.push({ id: item?.id || `device-${normalized.length}`, name });
    });

  return normalized;
};

export const parseDeviceCatalogText = (value = '') => normalizeDeviceCatalog(String(value || '').split(/\r?\n/));

export const buildDevicePayloadText = (selectedItems = []) => {
  const entries = (Array.isArray(selectedItems) ? selectedItems : []).filter((item) => item?.name);
  return entries
    .map((item) => `* ${Number(item.quantity || 1) || 1} X ${item.name}`)
    .join('\n');
};

export const readStoredDeviceCatalog = () => {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem('tarkeeb-device-catalog');
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    return normalizeDeviceCatalog(Array.isArray(parsed) ? parsed : parsed?.items || []);
  } catch {
    return [];
  }
};

export const writeStoredDeviceCatalog = (items = []) => {
  if (typeof window === 'undefined') {
    return [];
  }

  const normalized = normalizeDeviceCatalog(items);
  try {
    window.localStorage.setItem('tarkeeb-device-catalog', JSON.stringify(normalized));
  } catch {
    return normalized;
  }
  return normalized;
};
