// Mirrors edge-api zamilStatusPolicy/zamilClosureEngine so the browser reads Zamil statuses as the server does.

// "Uncompleted Delivery Only", "Not Completed", "Incomplete", "غير مكتمل": open work that every
// completion test would otherwise match through "complete"/"مكتمل".
export const isZamilUncompletedStatus = (value) =>
  /uncomplet|\bun[\s-]+complet|incomplet|not\s+complet|غير\s*مكتمل/.test(String(value || '').trim().toLowerCase());

// Zamil "installed" means the customer OTP is still pending, not that the order is done.
export const isZamilAwaitingOtpStatus = (value) => String(value || '').trim().toLowerCase() === 'installed';
