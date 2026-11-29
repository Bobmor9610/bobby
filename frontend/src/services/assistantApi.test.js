import { assistantErrorMessage, createAssistantApi } from './assistantApi';

describe('assistant API client', () => {
  it('reads the status flag strictly and posts only question, locale and page', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: { enabled: true } }),
      post: jest.fn().mockResolvedValue({ data: { answer: 'ok' } }),
    };
    const api = createAssistantApi(client);
    expect(await api.status()).toBe(true);
    expect(client.get).toHaveBeenCalledWith('/assistant/status', { signal: undefined });
    expect(await api.ask({ question: '  how?  ', locale: 'en', page: 'cs-orders' })).toEqual({ answer: 'ok' });
    expect(client.post).toHaveBeenCalledWith('/assistant/ask', { question: 'how?', locale: 'en', page: 'cs-orders' });
    await api.ask({ question: 'x', locale: 'ar', page: '' });
    expect(client.post).toHaveBeenLastCalledWith('/assistant/ask', { question: 'x', locale: 'ar' });
    client.get.mockResolvedValueOnce({ data: { enabled: 'yes' } });
    expect(await api.status()).toBe(false);
  });

  it('maps server codes to messages in both languages, with a safe default', () => {
    const failure = (code) => ({ response: { data: { code } } });
    expect(assistantErrorMessage(failure('ASSISTANT_DAILY_LIMIT'), 'en')).toMatch(/limit/);
    expect(assistantErrorMessage(failure('ASSISTANT_DAILY_LIMIT'), 'ar')).toMatch(/حد الأسئلة/);
    expect(assistantErrorMessage(failure('SOMETHING_ELSE'), 'en')).toMatch(/try again/);
    expect(assistantErrorMessage(new Error('network'), 'ar')).toMatch(/تعذر/);
  });
});
