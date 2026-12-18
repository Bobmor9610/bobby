import { createLocalOrderNormalization } from './localOrderNormalization';
import { getTechnicianClosureAction } from '../utils/technicianClosure';
import { isZamilOrder } from '../components/copper/TechnicianCopperSection';

const normalization = createLocalOrderNormalization({
  extractExcelStatusFromNotes: () => 'notes-status',
  extractImportReferenceValue: (order, label) => {
    const values = {
      'SO ID': 'notes-so',
      soId: 'notes-so',
      'WO ID': 'notes-wo',
      woId: 'notes-wo',
      'Delivery date': '2026-07-01',
      'Pickup date': '2026-07-02',
      'Installation date': '2026-07-03',
      Email: 'notes@example.com',
    };
    return order?.notes ? values[label] || '' : '';
  },
  getLocalOrderTaskDate: (order) => order.deliveryDate || order.importMeta?.deliveryDate || '',
  normalizeSaudiPhoneNumber: (value) => String(value || '').trim(),
  nowIso: () => '2026-07-05T00:00:00.000Z',
});

describe('local order normalization', () => {
  it.each([
    { closurePolicy: 'internal_direct' },
    { closure_policy: 'internal_direct' },
  ])('keeps server-directed internal completion after normalization: %j', (policy) => {
    const order = normalization.mapRemoteOrder({ id: 'ORD-42', status: 'scheduled', ...policy });
    expect(getTechnicianClosureAction(order)).toBe('direct');
  });

  it('does not infer an internal closure policy from a manual-looking source', () => {
    const order = normalization.mapRemoteOrder({ id: 'ORD-42', status: 'scheduled',
      source: 'customer_service', closurePolicy: 'provider_otp' });
    expect(getTechnicianClosureAction(order)).toBe('request');
  });

  it('preserves the server control version used by atomic owner commands', () => {
    expect(normalization.mapRemoteOrder({ id: 'ORD-42', controlVersion: 7 }).controlVersion).toBe(7);
    expect(normalization.mapRemoteOrder({ id: 'ORD-43', control_version: 8 }).controlVersion).toBe(8);
  });

  it('keeps the provider and order source codes the technician copper section checks', () => {
    const zamil = normalization.mapRemoteOrder({ id: 'ORD-44', providerId: 'zamil', orderSourceCode: '' });
    expect(zamil.providerId).toBe('zamil');
    expect(isZamilOrder(zamil)).toBe(true);
    const bySource = normalization.mapRemoteOrder({ id: 'ORD-45', provider_id: '', order_source_code: 'zamil' });
    expect(bySource.orderSourceCode).toBe('zamil');
    expect(isZamilOrder(bySource)).toBe(true);
    const other = normalization.mapRemoteOrder({ id: 'ORD-46', source: 'zamil' });
    expect([other.providerId, other.orderSourceCode]).toEqual(['', '']);
    expect(isZamilOrder(other)).toBe(false);
  });

  it('prefers structured import metadata over note parsing for imported fields', () => {
    const mapped = normalization.mapRemoteOrder({
      id: 'ORD-10',
      requestNumber: 'REQ-10',
      customerName: 'Customer',
      phone: '0500000000',
      city: 'الدمام',
      district: 'الدمام',
      importMeta: {
        soId: 'SO-10',
        woId: 'WO-10',
        email: 'structured@example.com',
        deliveryDate: '2026-08-10',
        pickupDate: '2026-08-11',
        installationDate: '2026-08-12',
        taskDateBasis: 'installation',
        excelStatus: 'Check shipment',
      },
      notes: [
        'SO ID: OLD-SO',
        'WO ID: OLD-WO',
        'Email: old@example.com',
        'Delivery date: 2026-07-01',
        'Pickup date: 2026-07-02',
        'Installation date: 2026-07-03',
        'Excel status: Scheduled',
      ].join('\n'),
    });

    expect(mapped.soId).toBe('SO-10');
    expect(mapped.woId).toBe('WO-10');
    expect(mapped.email).toBe('structured@example.com');
    expect(mapped.deliveryDate).toBe('2026-08-10');
    expect(mapped.pickupDate).toBe('2026-08-11');
    expect(mapped.installationDate).toBe('2026-08-12');
    expect(mapped.taskDateBasis).toBe('installation');
    expect(mapped.externalStatus).toBe('Check shipment');
    expect(mapped.importMeta.soId).toBe('SO-10');
  });
});

it('retains the structured Zamil timeline across the remote-order normalization boundary',()=>{
 const history={version:1,workOrderId:'123',statuses:[{id:'1',status:'scheduled'}],messages:[{id:'2',message:'Source message'}]};
 expect(normalization.mapRemoteOrder({id:'ORD-42',zamilHistory:history}).zamilHistory).toEqual(history);
});
