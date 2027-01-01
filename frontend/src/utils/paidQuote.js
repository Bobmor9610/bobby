// The payment state of a customer-paid order, read from the technician's AW quote context. Mirrors the DB
// functions cpo_quote_request_id and cpo_payment_cleared: the quote request is the latest root request that is
// not canceled, and the order is paid once it reaches one of the four statuses below.
const CANCELED = ['canceled_before_payment', 'canceled_refunded'];
const CLEARED = ['ready_to_execute', 'execution_reported', 'execution_approved', 'closed'];

export const quoteRequestOf = (context) => (context?.requests || [])
  .filter((request) => (request.parentRequestId === null || request.parentRequestId === undefined) && !CANCELED.includes(request.status))
  .sort((left, right) => Number(right.id) - Number(left.id))[0] || null;

export const isQuotePaid = (request) => CLEARED.includes(request?.status);
