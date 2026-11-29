import React, { useState } from 'react';
import { FiBookOpen, FiMessageCircle, FiSend } from 'react-icons/fi';
import { ASSISTANT_QUESTION_MAX, assistantApi as defaultApi, assistantErrorMessage } from '../services/assistantApi';

const COPY = {
  ar: {
    intro: 'اسأل عن طريقة استخدام هذه الصفحة أو النظام. يجيب المساعد من أدلة النظام فقط.',
    label: 'سؤالك',
    placeholder: 'مثال: كيف أنفذ الخطوة الأولى في هذه الصفحة؟',
    send: 'اسأل',
    sending: 'جارٍ تجهيز الإجابة…',
    answer: 'الإجابة',
    sources: 'المصادر',
    remaining: (n) => `متبقٍ لك اليوم: ${n} سؤال`,
    privacy: 'لا تكتب أرقام جوالات أو بيانات عملاء؛ تُحذف تلقائيًا ولا يحتاجها المساعد.',
    caution: 'قد يخطئ المساعد. القاعدة المكتوبة في الدليل هي المرجع، وللقرارات راجع مديرك.',
  },
  en: {
    intro: 'Ask how to use this page or the system. The assistant answers from the system guides only.',
    label: 'Your question',
    placeholder: 'Example: how do I do the first step on this page?',
    send: 'Ask',
    sending: 'Preparing the answer…',
    answer: 'Answer',
    sources: 'Sources',
    remaining: (n) => `Questions left today: ${n}`,
    privacy: 'Do not type phone numbers or customer details; they are removed and the assistant does not need them.',
    caution: 'The assistant can be wrong. The written guide is the reference; ask your manager for decisions.',
  },
};

export default function WorkspaceAssistant({ lang = 'ar', pageKey = '', api = defaultApi }) {
  const copy = COPY[lang] || COPY.ar;
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const trimmed = question.trim();

  const submit = async (event) => {
    event.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setResult(await api.ask({ question: trimmed, locale: lang, page: pageKey }));
    } catch (failure) {
      setError(assistantErrorMessage(failure, lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="workspace-assistant">
      <section className="workspace-guide-block is-intro">
        <h3>
          <FiMessageCircle aria-hidden="true" />
          <span>{copy.intro}</span>
        </h3>
        <form className="workspace-assistant-form" onSubmit={submit}>
          <label htmlFor="workspace-assistant-question">{copy.label}</label>
          <textarea
            id="workspace-assistant-question"
            maxLength={ASSISTANT_QUESTION_MAX}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={copy.placeholder}
            rows={3}
            value={question}
          />
          <div className="workspace-assistant-actions">
            <span className="workspace-assistant-count">{question.length}/{ASSISTANT_QUESTION_MAX}</span>
            <button disabled={!trimmed || busy} type="submit">
              <FiSend aria-hidden="true" />
              <span>{busy ? copy.sending : copy.send}</span>
            </button>
          </div>
          <p className="workspace-assistant-note">{copy.privacy}</p>
        </form>
      </section>

      <div aria-live="polite">
        {error ? <p className="workspace-assistant-error" role="alert">{error}</p> : null}
        {result ? (
          <section className="workspace-guide-block is-tip workspace-assistant-answer">
            <h3>
              <FiBookOpen aria-hidden="true" />
              <span>{copy.answer}</span>
            </h3>
            {/* Plain text only: React escapes it, and line breaks are kept by CSS. */}
            <p className="workspace-assistant-text">{result.answer}</p>
            {Array.isArray(result.sources) && result.sources.length ? (
              <>
                <h4>{copy.sources}</h4>
                <ul>
                  {result.sources.map((source) => <li key={source.id}>{source.title || source.id}</li>)}
                </ul>
              </>
            ) : null}
            {Number.isInteger(result.remainingToday) ? <p className="workspace-assistant-note">{copy.remaining(result.remainingToday)}</p> : null}
            <p className="workspace-assistant-note">{copy.caution}</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}
