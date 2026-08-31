import { buildOrderShareText, buildOrderWhatsAppShareUrl, shareOrderSummary } from './orderSharing';

const order = {
  id: 17,
  requestNumber: 'SO-170',
  soId: '61783450253',
  woId: '61783567670',
  status: 'completed',
  scheduledDate: '2026-08-04',
  scheduledTime: '10:30',
  district: 'الروضة',
  city: 'جدة',
  acCount: 3,
  technicianName: 'فني الاختبار',
  phone: '0500000000',
  address: 'عنوان خاص',
  notes: 'ملاحظة داخلية',
  zamilOtpCode: '123456',
};

describe('order sharing', () => {
  it('builds an operational summary without private contact or internal fields', () => {
    const text = buildOrderShareText(order, 'ar');

    expect(text).toContain('رقم الطلب: 61783567670');
    expect(text).toContain('SO ID: 61783450253');
    expect(text).toContain('جدة');
    expect(text).toContain('فني الاختبار');
    expect(text).not.toContain(order.phone);
    expect(text).not.toContain(order.address);
    expect(text).not.toContain(order.notes);
    expect(text).not.toContain(order.zamilOtpCode);
  });

  it('builds a WhatsApp share link with the safe summary', () => {
    const url = buildOrderWhatsAppShareUrl(order, 'en');
    expect(url).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(decodeURIComponent(url)).toContain('Order reference: 61783567670');
    expect(decodeURIComponent(url)).toContain('SO ID: 61783450253');
    expect(decodeURIComponent(url)).not.toContain(order.phone);
  });

  it('opens WhatsApp directly from the order action', async () => {
    const open = jest.fn();
    await expect(shareOrderSummary(order, { windowRef: { open } })).resolves.toBe('whatsapp');
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/\?text=/), '_blank', 'noopener,noreferrer');
  });
});
