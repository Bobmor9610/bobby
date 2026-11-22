import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiMessageCircle, FiRefreshCw, FiSend } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  en: {
    title: 'Internal order notes',
    historyLimit: 'Showing the latest 200 notes in chronological order.',
    hint: 'Shared notes for operations, customer service, and technicians.',
    placeholder: 'Write an internal note...',
    send: 'Save note',
    refresh: 'Refresh notes',
    loading: 'Loading internal notes...',
    empty: 'No internal notes yet.',
    sent: 'Internal note saved.',
    author: 'Team member',
  },
  ar: {
    title: 'محادثة داخلية للطلب',
    historyLimit: 'تُعرض أحدث 200 ملاحظة مرتبة زمنيًا.',
    hint: 'ملاحظات مشتركة بين العمليات وخدمة العملاء والفنيين.',
    placeholder: 'اكتب ملاحظة داخلية...',
    send: 'حفظ الملاحظة',
    refresh: 'تحديث الملاحظات',
    loading: 'جارٍ تحميل الملاحظات الداخلية...',
    empty: 'لا توجد ملاحظات داخلية حتى الآن.',
    sent: 'تم حفظ الملاحظة الداخلية.',
    author: 'عضو الفريق',
  },
};

export default function OrderInternalChatPanel({ order, lang = 'ar' }) {
  const t = copy[lang] || copy.en;
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);

  const loadChat = useCallback(async (silent = false) => {
    if (!order?.id) {
      return;
    }

    try {
      if (!silent) {
        setLoading(true);
      }
      const chatData = await coreRepository.chats.getInternal(order.id);
      setMessages(chatData?.messages || []);
    } catch (error) {
      if (!silent) {
        toast.error(error?.response?.data?.message || error.message || t.loading);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [order?.id, t.loading]);

  useEffect(() => {
    loadChat();
  }, [loadChat]);

  const handleSend = async () => {
    const text = message.trim();
    if (!text || !order?.id) {
      return;
    }

    try {
      setSending(true);
      const chatData = await coreRepository.chats.sendInternal(order.id, text);
      setMessages(chatData?.messages || []);
      setMessage('');
      toast.success(t.sent);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.send);
    } finally {
      setSending(false);
    }
  };

  return (
    <article className="detail-card ops-order-chat-panel">
      <div className="task-detail-head compact">
        <div>
          <h4><FiMessageCircle aria-hidden="true" /> {t.title}</h4>
          <p className="muted">{t.hint}</p>
        </div>
        <button className="btn-light" disabled={loading} onClick={() => loadChat()} type="button">
          <FiRefreshCw aria-hidden="true" /> {loading ? '...' : t.refresh}
        </button>
      </div>

      {messages.length === 200 ? <p className="muted">{t.historyLimit}</p> : null}
      <div className="ops-order-chat-log">
        {loading ? (
          <p className="muted">{t.loading}</p>
        ) : messages.length ? (
          messages.map((entry, index) => (
            <div className="ops-order-chat-message is-team" key={entry.id || `${entry.createdAt}-${index}`}>
              <div className="ops-order-chat-meta">
                <strong>{entry.actorName || entry.senderName || t.author}</strong>
                <span>{entry.createdAt || ''}</span>
              </div>
              <p>{entry.message || entry.body}</p>
            </div>
          ))
        ) : (
          <p className="muted">{t.empty}</p>
        )}
      </div>

      <div className="ops-order-chat-compose">
        <textarea
          className="input textarea"
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t.placeholder}
          rows={3}
          value={message}
        />
        <button className="btn-primary" disabled={sending || !message.trim()} onClick={handleSend} type="button">
          <FiSend aria-hidden="true" /> {sending ? '...' : t.send}
        </button>
      </div>
    </article>
  );
}
