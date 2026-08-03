import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiMessageCircle, FiRefreshCw, FiSend } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  en: {
    title: 'WhatsApp Cloud',
    hint: 'Send official business messages from kumeel work without using your personal WhatsApp.',
    placeholder: 'Write your reply...',
    send: 'Send message',
    reminder: 'Send reminder',
    refresh: 'Refresh chat',
    loading: 'Loading WhatsApp chat...',
    empty: 'No WhatsApp messages yet.',
    unavailable: 'This order does not have a customer WhatsApp phone.',
    notConfigured: 'WhatsApp Cloud API is not configured on the server yet.',
    windowClosed: 'Free-text replies need a customer reply within 24 hours. Use Send reminder for template messages.',
    sent: 'WhatsApp message sent.',
    reminderSent: 'WhatsApp reminder sent.',
  },
  ar: {
    title: 'واتساب Cloud',
    hint: 'أرسل رسائل رسمية من kumeel work بدون استخدام واتسابك الشخصي.',
    placeholder: 'اكتب ردك...',
    send: 'إرسال الرسالة',
    reminder: 'إرسال تذكير',
    refresh: 'تحديث المحادثة',
    loading: 'جارٍ تحميل محادثة واتساب...',
    empty: 'لا توجد رسائل واتساب حتى الآن.',
    unavailable: 'هذا الطلب لا يحتوي على رقم واتساب للعميل.',
    notConfigured: 'WhatsApp Cloud API غير مُعدّ على السيرفر بعد.',
    windowClosed: 'الرد النصي الحر يحتاج رد العميل خلال 24 ساعة. استخدم إرسال تذكير للقوالب المعتمدة.',
    sent: 'تم إرسال رسالة واتساب.',
    reminderSent: 'تم إرسال تذكير واتساب.',
  },
};

export default function OrderWhatsAppChatPanel({ order, lang = 'ar' }) {
  const t = copy[lang] || copy.en;
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState([]);
  const [available, setAvailable] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [serviceWindowOpen, setServiceWindowOpen] = useState(false);

  const loadChat = useCallback(async (silent = false) => {
    if (!order?.id) {
      return;
    }

    try {
      if (!silent) {
        setLoading(true);
      }
      const chatData = await coreRepository.chats.getWhatsApp(order.id);
      setMessages(chatData?.messages || []);
      setAvailable(chatData?.available !== false);
      setConfigured(chatData?.configured !== false);
      setServiceWindowOpen(Boolean(chatData?.serviceWindowOpen));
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

  const handleSend = async (mode = 'text') => {
    if (!order?.id) {
      return;
    }

    const text = message.trim();
    if (mode === 'text' && !text) {
      return;
    }

    try {
      if (mode === 'reminder') {
        setSendingReminder(true);
      } else {
        setSending(true);
      }

      const chatData = await coreRepository.chats.sendWhatsApp(order.id, {
        message: mode === 'text' ? text : '',
        mode: mode === 'reminder' ? 'reminder' : undefined,
      });

      setMessages(chatData?.messages || []);
      if (mode === 'text') {
        setMessage('');
      }
      toast.success(mode === 'reminder' ? t.reminderSent : t.sent);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.send);
    } finally {
      setSending(false);
      setSendingReminder(false);
    }
  };

  if (!available) {
    return (
      <article className="detail-card ops-order-chat-panel">
        <div className="task-detail-head compact">
          <div>
            <h4><FiMessageCircle aria-hidden="true" /> {t.title}</h4>
            <p className="muted">{t.unavailable}</p>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="detail-card ops-order-chat-panel">
      <div className="task-detail-head compact">
        <div>
          <h4><FiMessageCircle aria-hidden="true" /> {t.title}</h4>
          <p className="muted">{configured ? t.hint : t.notConfigured}</p>
        </div>
        <button className="btn-light" disabled={loading} onClick={() => loadChat()} type="button">
          <FiRefreshCw aria-hidden="true" /> {loading ? '...' : t.refresh}
        </button>
      </div>

      <div className="ops-order-chat-log">
        {loading ? (
          <p className="muted">{t.loading}</p>
        ) : messages.length ? (
          messages.map((entry, index) => (
            <div className={`ops-order-chat-message${entry.isTeam ? ' is-team' : ''}`} key={entry.id || `${entry.createdAt}-${index}`}>
              <div className="ops-order-chat-meta">
                <strong>{entry.isTeam ? 'kumeel work' : (entry.contactName || entry.fromPhone || 'Customer')}</strong>
                <span>{entry.status || entry.createdAt || ''}</span>
              </div>
              <p>{entry.body}</p>
            </div>
          ))
        ) : (
          <p className="muted">{t.empty}</p>
        )}
      </div>

      {!serviceWindowOpen ? <p className="muted">{t.windowClosed}</p> : null}

      <div className="ops-order-chat-compose">
        <textarea
          className="input textarea"
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t.placeholder}
          rows={3}
          value={message}
        />
        <div className="ops-inline-actions">
          <button className="btn-primary" disabled={sending || !message.trim() || !configured} onClick={() => handleSend('text')} type="button">
            <FiSend aria-hidden="true" /> {sending ? '...' : t.send}
          </button>
          <button className="btn-light" disabled={sendingReminder || !configured} onClick={() => handleSend('reminder')} type="button">
            {sendingReminder ? '...' : t.reminder}
          </button>
        </div>
      </div>
    </article>
  );
}
