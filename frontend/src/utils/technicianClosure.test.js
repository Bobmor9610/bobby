import {
  classifyTechnicianClosureError,
  getTechnicianClosureAction,
  isTechnicianOtpValid,
} from './technicianClosure';

describe('technician closure rules', () => {
  it('keeps a closed dialog safe when no order is selected', () => {
    expect(getTechnicianClosureAction(null)).toBe('request');
  });

  it('maps each order state to the safe card action', () => {
    expect(getTechnicianClosureAction({ status: 'scheduled', closurePolicy: 'internal_direct' })).toBe('direct');
    expect(getTechnicianClosureAction({ status: 'scheduled' })).toBe('request');
    expect(getTechnicianClosureAction({ status: 'scheduled', zamilClosureStatus: 'idle' })).toBe('request');
    expect(getTechnicianClosureAction({ status: 'in_transit', zamilClosureStatus: 'requested' })).toBe('otp');
    expect(getTechnicianClosureAction({ status: 'in_transit', zamilClosureStatus: 'otp_submitted' })).toBe('otp');
    expect(getTechnicianClosureAction({ status: 'completed', zamilClosureStatus: 'closed' })).toBe('closed');
    expect(getTechnicianClosureAction({ status: 'completed', zamilClosureStatus: 'requested' })).toBe('otp');
    expect(getTechnicianClosureAction({ status: 'completed', zamilClosureStatus: 'idle' })).toBe('closed');
    expect(getTechnicianClosureAction({ status: 'suspended', zamilClosureStatus: 'requested' })).toBe('unavailable');
    expect(getTechnicianClosureAction({ status: 'canceled', zamilClosureStatus: 'idle' })).toBe('unavailable');
    expect(getTechnicianClosureAction({ status: 'suspended', zamilClosureStatus: 'idle' })).toBe('unavailable');
  });

  it('accepts only four to eight digits', () => {
    expect(isTechnicianOtpValid('1234')).toBe(true);
    expect(isTechnicianOtpValid('12345678')).toBe(true);
    expect(isTechnicianOtpValid(' 123456 ')).toBe(true);
    expect(isTechnicianOtpValid('123')).toBe(false);
    expect(isTechnicianOtpValid('123456789')).toBe(false);
    expect(isTechnicianOtpValid('12A4')).toBe(false);
  });

  it('preserves safe server messages and classifies unknown outcomes', () => {
    expect(
      classifyTechnicianClosureError(
        { response: { status: 503, data: { outcomeUnknown: true, message: 'refresh' } } },
        'fallback'
      )
    ).toEqual({ outcomeUnknown: true, message: 'refresh' });
    expect(classifyTechnicianClosureError(new Error('offline'), 'fallback')).toEqual({
      outcomeUnknown: false,
      message: 'offline',
    });
  });
});
