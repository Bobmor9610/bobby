import { isActionDialogInputInvalid } from './ActionDialog';

describe('ActionDialog validation', () => {
  it('requires a non-whitespace reason in input mode', () => {
    expect(isActionDialogInputInvalid('', true)).toBe(true);
    expect(isActionDialogInputInvalid('   ', true)).toBe(true);
    expect(isActionDialogInputInvalid('Customer requested Friday', true)).toBe(false);
  });

  it('does not require input for confirmation-only dialogs', () => {
    expect(isActionDialogInputInvalid('', false)).toBe(false);
  });
});
