import {
  buildFieldGuidePublishBody,
  createFieldGuideApi,
  draftFromGuide,
  fieldGuideErrorMessage,
  validateFieldGuideDraft,
} from './fieldGuideApi';

const section = (overrides = {}) => ({ id: 'deductions', category: 'deductions', title: { ar: 'الخصومات', en: '', ur: '' }, body: { ar: 'نص', en: '', ur: '' }, ...overrides });

describe('field guide draft validation', () => {
  it('accepts a minimal valid draft', () => {
    expect(validateFieldGuideDraft({ title: 'دليل', changeNote: '', sections: [section()] })).toEqual([]);
  });

  it('mirrors the server rules for ids, categories, Arabic text and limits', () => {
    const problems = validateFieldGuideDraft({
      title: ' ',
      changeNote: 'x'.repeat(1001),
      sections: [section({ id: '-bad' }), section({ id: 'dup', category: 'other' }), section({ id: 'dup', title: { ar: '' }, body: { ar: '' } })],
    });
    const fields = problems.map((problem) => problem.field);
    expect(fields).toEqual(expect.arrayContaining(['title', 'changeNote', 'sections.0.id', 'sections.1.category', 'sections.2.id', 'sections.2.title', 'sections.2.body']));
  });

  it('rejects an empty or oversized section list', () => {
    expect(validateFieldGuideDraft({ title: 'a', sections: [] }).map((p) => p.field)).toContain('sections');
    expect(validateFieldGuideDraft({ title: 'a', sections: Array.from({ length: 41 }, (_, i) => section({ id: `s${i}` })) }).map((p) => p.field)).toContain('sections');
  });
});

describe('field guide publish body', () => {
  it('drops empty locales, trims text, keeps line breaks and sends only allowed keys', () => {
    const body = buildFieldGuidePublishBody({
      title: '  دليل  ', changeNote: ' تغيير ', requiresAcknowledgement: true,
      sections: [section({ body: { ar: 'سطر\r\nسطر', en: '  ', ur: '' } })],
    }, 2);
    expect(body).toEqual({
      expectedVersion: 2, title: 'دليل', requiresAcknowledgement: true, changeNote: 'تغيير',
      sections: [{ id: 'deductions', category: 'deductions', title: { ar: 'الخصومات' }, body: { ar: 'سطر\nسطر' } }],
    });
  });

  it('builds an editable draft from a published guide or an imported file', () => {
    const draft = draftFromGuide({ title: 'T', requiresAcknowledgement: false, sections: [{ id: 'a', category: 'nope', title: { ar: 'ع' }, body: { ar: 'ن' } }] });
    expect(draft.requiresAcknowledgement).toBe(false);
    expect(draft.changeNote).toBe('');
    expect(draft.sections[0]).toEqual({ id: 'a', category: 'general', title: { ar: 'ع', en: '', ur: '' }, body: { ar: 'ن', en: '', ur: '' } });
    expect(draftFromGuide(null).sections).toHaveLength(1);
  });
});

describe('field guide API client', () => {
  it('calls the documented routes', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: { ok: 1 } }), post: jest.fn().mockResolvedValue({ data: { guide: { version: 3 } } }) };
    const api = createFieldGuideApi(client);
    await api.readAdmin();
    await api.readAcknowledgements(3);
    await api.publish({ expectedVersion: 2 });
    expect(client.get).toHaveBeenNthCalledWith(1, '/operations/field-guide', { signal: undefined });
    expect(client.get).toHaveBeenNthCalledWith(2, '/operations/field-guide/versions/3/acknowledgements', { signal: undefined });
    expect(client.post).toHaveBeenCalledWith('/operations/field-guide/versions', { expectedVersion: 2 });
  });

  it('maps stable error codes to clear messages', () => {
    const conflict = { response: { data: { code: 'FIELD_GUIDE_VERSION_CONFLICT', message: 'FIELD_GUIDE_VERSION_CONFLICT' } } };
    expect(fieldGuideErrorMessage(conflict, 'en')).toMatch(/newer version/);
    const invalid = { response: { data: { code: 'FIELD_GUIDE_CONTENT_INVALID', message: 'sections[0].id is repeated' } } };
    expect(fieldGuideErrorMessage(invalid, 'en')).toBe('The content is invalid: sections[0].id is repeated');
  });
});
