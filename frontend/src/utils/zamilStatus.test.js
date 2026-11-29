import { isZamilAwaitingOtpStatus, isZamilUncompletedStatus } from './zamilStatus';

describe('Zamil status reading in the browser', () => {
  it('treats uncompleted statuses as open work', () => {
    ['Uncompleted Delivery Only', 'unCompletedDeliveryOnly', 'Not Completed', 'Incomplete', 'غير مكتمل'].forEach((status) => {
      expect(isZamilUncompletedStatus(status)).toBe(true);
    });
    ['Completed', 'Partially Completed', 'run complete'].forEach((status) => {
      expect(isZamilUncompletedStatus(status)).toBe(false);
    });
  });

  it('reads installed as waiting for the customer code', () => {
    expect(isZamilAwaitingOtpStatus('Installed')).toBe(true);
    expect(isZamilAwaitingOtpStatus('Installed and closed')).toBe(false);
  });
});
