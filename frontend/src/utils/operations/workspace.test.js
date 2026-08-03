import { buildAssignableTechniciansByCity } from './workspace';

describe('operations workspace technician index', () => {
  it('indexes once per normalized city and prefers eligible regional leads', () => {
    const orders = [{ city: 'الرياض' }, { city: 'Riyadh' }, { city: 'جدة' }];
    const technicians = [
      { id: 'central', coverageKeys: ['central'] },
      { id: 'riyadh', coverageKeys: ['riyadh'] },
      { id: 'jeddah', coverageKeys: ['jeddah'] },
    ];

    const index = buildAssignableTechniciansByCity(orders, technicians);
    expect(index.size).toBe(2);
    expect(index.get('riyadh').map((item) => item.id)).toEqual(['central']);
    expect(index.get('jeddah').map((item) => item.id)).toEqual(['jeddah']);
  });
});
