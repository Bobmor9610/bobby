// "unCompletedDeliveryOnly", "Not Completed", "Incomplete" and "غير مكتمل" are open work, yet every
// completion test below matches "complete"/"مكتمل" inside them. Each status mapper checks this first.
export function isZamilUncompletedStatus(value) {
 return /uncomplet|\bun[\s-]+complet|incomplet|not\s+complet|غير\s*مكتمل/.test(String(value||'').trim().toLowerCase());
}

// Installed is the provider's waiting-for-customer-OTP phase, not completion.
// Return requests likewise do not prove physical collection/warehouse receipt.
export function normalizeZamilOperationalStatus(value) {
 const text=String(value||'').trim().toLowerCase();
 if(text.includes('cancel')||text.includes('ملغي'))return 'canceled';
 if(text.includes('return'))return 'return_request';
 if(text.includes('partial')||text.includes('جزئ')||text.includes('wait')||text.includes('انتظار'))return 'pending';
 if(isZamilUncompletedStatus(text))return 'pending';
 if(text==='installed')return 'in_transit';
 if(/complete|closed|done|delivered|مكتمل|مغلق|منجز/.test(text))return 'completed';
 if(/schedule|assigned|ready to pickup|pick up requested|مجدول|معاد/.test(text))return 'scheduled';
 if(/transit|route/.test(text))return 'in_transit';
 return 'pending';
}
