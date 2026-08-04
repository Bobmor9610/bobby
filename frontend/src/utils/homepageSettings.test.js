import {
  createDefaultHomeSettings,
  localizeHomeSettings,
  normalizeHomeSettings,
} from './homepageSettings';

describe('philosophical homepage settings', () => {
  it('uses a private-workspace identity without a public sales action', () => {
    const defaults = createDefaultHomeSettings('ar');

    expect(defaults.contentVersion).toBe(4);
    expect(defaults.primaryButtonUrl).toBe('/signin');
    expect(defaults.secondaryButtonUrl).toBe('#method');
    expect(defaults.heroTitle).toContain('الوضوح');
  });

  it('retires version 3 marketing copy instead of exposing it on the new homepage', () => {
    const normalized = normalizeHomeSettings({
      contentVersion: 3,
      heroTitle: 'اشتر الآن',
      primaryButtonUrl: 'https://example.test/buy',
      services: ['خدمة للبيع'],
    });

    expect(normalized).toEqual(createDefaultHomeSettings('ar'));
  });

  it('keeps version 4 content configurable and localizes untouched defaults', () => {
    const customized = normalizeHomeSettings({
      ...createDefaultHomeSettings('ar'),
      heroTitle: 'عنوان فلسفي مخصص',
    });
    const english = localizeHomeSettings(createDefaultHomeSettings('ar'), 'en');

    expect(customized.heroTitle).toBe('عنوان فلسفي مخصص');
    expect(english.heroTitle).toContain('Clarity');
    expect(english.primaryButtonUrl).toBe('/signin');
  });
});
