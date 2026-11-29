import apiClient from './api';

// Website assistant (docs/architecture/ai-tutor-assistant-plan-2026-11-29.md). The server
// re-checks everything; these limits only keep the form honest.
export const ASSISTANT_QUESTION_MAX = 500;

const ERROR_MESSAGES = Object.freeze({
  ASSISTANT_DISABLED: ['المساعد غير مفعّل حاليًا.', 'The assistant is not enabled right now.'],
  ASSISTANT_DAILY_LIMIT: ['وصلت إلى حد الأسئلة اليومي. حاول غدًا أو راجع دليل الصفحة.', 'You reached today\'s question limit. Try tomorrow or read the page guide.'],
  ASSISTANT_SYSTEM_LIMIT: ['المساعد مشغول اليوم. حاول لاحقًا أو راجع دليل الصفحة.', 'The assistant is busy today. Try later or read the page guide.'],
  ASSISTANT_UNAVAILABLE: ['تعذر الحصول على إجابة الآن. حاول بعد قليل.', 'No answer is available right now. Please try again shortly.'],
  ASSISTANT_NO_CONTENT: ['لا يوجد دليل لهذه الصفحة بعد.', 'There is no guide for this page yet.'],
  ASSISTANT_QUESTION_INVALID: ['اكتب سؤالًا قصيرًا (حتى 500 حرف).', 'Write a short question (up to 500 characters).'],
  ASSISTANT_ACTOR_INVALID: ['المساعد غير متاح لحسابك.', 'The assistant is not available for your account.'],
});

export const assistantErrorMessage = (error, lang = 'ar') => {
  const code = error?.response?.data?.code;
  const index = lang === 'ar' ? 0 : 1;
  return (ERROR_MESSAGES[code] || ERROR_MESSAGES.ASSISTANT_UNAVAILABLE)[index];
};

export function createAssistantApi(client) {
  return {
    status: async ({ signal } = {}) => (await client.get('/assistant/status', { signal })).data?.enabled === true,
    ask: async ({ question, locale, page }) =>
      (await client.post('/assistant/ask', { question: String(question || '').trim(), locale, ...(page ? { page } : {}) })).data,
  };
}

export const assistantApi = createAssistantApi(apiClient);
