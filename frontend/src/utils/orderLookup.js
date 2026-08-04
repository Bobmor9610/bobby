const normalizeLookupValue = (value) => String(value || '').trim().toLowerCase();

const getLookupValues = (order = {}) => [
  order.externalOrderId,
  order.external_order_id,
  order.soId,
  order.externalWorkOrderId,
  order.external_work_order_id,
  order.woId,
  order.requestNumber,
  order.request_number,
  order.phone,
  order.whatsappPhone,
  order.customerName,
  order.city,
].map(normalizeLookupValue).filter(Boolean);

export const canRunOrderLookup = (query) => normalizeLookupValue(query).length >= 3;

export const rankOrderLookupResults = (orders = [], query = '') => {
  const normalizedQuery = normalizeLookupValue(query);
  return (Array.isArray(orders) ? orders : [])
    .map((order, index) => {
      const values = getLookupValues(order);
      const score = values.some((value) => value === normalizedQuery)
        ? 0
        : values.some((value) => value.startsWith(normalizedQuery))
          ? 1
          : values.some((value) => value.includes(normalizedQuery))
            ? 2
            : 3;
      return { order, index, score };
    })
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map(({ order }) => order);
};
