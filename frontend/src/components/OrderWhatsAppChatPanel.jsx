import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { FiMessageCircle, FiRefreshCw, FiSend } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { operationsService } from '../services/api';
import { getSendIdentity, finishSendIdentity, isUncertainWhatsAppAttempt } from '../utils/whatsappSendIdentity';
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
  const { user } = useAuth();
  const canUse = ['admin', 'operations_manager', 'technician'].includes(user?.role);
  const sendLock = useRef(false);
  const sendScope = useRef(null);
  const [attempts, setAttempts] = useState([]);
  const [attemptsReady, setAttemptsReady] = useState(false);
  const scope = `${user?.id}:${user?.role}:${order?.id}`;
  const activeScope = useRef({ scope, generation: 0 });
  if (activeScope.current.scope !== scope) activeScope.current = { scope, generation: activeScope.current.generation + 1 };
  const [loadedScope, setLoadedScope] = useState(null);
  const loadVersion = useRef(0);
  const [completedIdentity, setCompletedIdentity] = useState(null);
  const blocked = loadedScope !== scope || !attemptsReady || attempts.some(isUncertainWhatsAppAttempt) || Boolean(completedIdentity);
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
    if (!canUse || !order?.id || (sendLock.current && sendScope.current === scope)) {
      return;
    }

    const version = ++loadVersion.current;
    try {
      if (!silent) {
        setLoading(true);
      }
      setAttemptsReady(false);
      const [chatData, attemptResponse] = await Promise.all([coreRepository.chats.getWhatsApp(order.id), operationsService.getWhatsAppSendAttempts(order.id)]);
      if (version !== loadVersion.current) return;
      setLoadedScope(scope);
      setAttempts((attemptResponse?.data?.data || attemptResponse?.data || attemptResponse)?.attempts || []);
      setAttemptsReady(true);
      setMessages(chatData?.messages || []);
      setAvailable(chatData?.available !== false);
      setConfigured(chatData?.configured !== false);
      setServiceWindowOpen(Boolean(chatData?.serviceWindowOpen));
    } catch (error) {
      if (version !== loadVersion.current) return;
      if (!silent) {
        toast.error(error?.response?.data?.message || error.message || t.loading);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [canUse, order?.id, scope, t.loading]);

  useEffect(() => {
    setCompletedIdentity(null);
    setMessage('');
    setMessages([]);
    loadChat();
    return () => { loadVersion.current += 1; };
  }, [loadChat]);

  const handleSend = async (mode = 'text') => {
    if (!order?.id || sendLock.current || blocked || sending || sendingReminder) {
      return;
    }

    const text = message.trim();
    if (mode === 'text' && !text) {
      return;
    }

    sendLock.current = true;
    sendScope.current = scope;
    const sendGeneration = activeScope.current.generation;
    const args = { actorId: user?.id, orderId: order.id, mode, content: mode === 'text' ? text : '' };
    let identity;
    loadVersion.current += 1;
    try {
      if (mode === 'reminder') {
        setSendingReminder(true);
      } else {
        setSending(true);
      }

      identity = await getSendIdentity(args);
      if (sendGeneration !== activeScope.current.generation) return;
      const chatData = await coreRepository.chats.sendWhatsApp(order.id, {
        idempotencyKey: identity.key,
        message: mode === 'text' ? text : '',
        mode: mode === 'reminder' ? 'reminder' : undefined,
      });

      if (sendGeneration !== activeScope.current.generation) return;
      loadVersion.current += 1;
      if (chatData?.historyAvailable !== false) setMessages(chatData?.messages || []);
      setAttempts((current) => [...current.filter(a => a.id !== chatData?.attempt?.id), chatData?.attempt || { state: 'unknown' }]);
      if (chatData?.attempt?.state === 'accepted' || chatData?.attempt?.state === 'rejected') {
        setCompletedIdentity({ args, identity });
      }
      if (chatData?.attempt?.state === 'accepted') {
        if (mode === 'text') setMessage('');
        toast.success(lang === 'ar' ? 'قبل المزوّد الرسالة؛ لم يُثبت التسليم بعد.' : 'Provider accepted the message; delivery is not yet confirmed.');
      }
    } catch (error) {
      if (sendGeneration !== activeScope.current.generation) return;
      loadVersion.current += 1;
      const rejected = error?.response?.data?.attempt;
      if (rejected?.state === 'rejected' && identity) {
        setAttempts((current) => [...current.filter(a => a.id !== rejected.id), rejected]);
        setCompletedIdentity({ args, identity });
      } else {
        setAttempts((current) => [...current, { state: 'unknown' }]);
      }
      toast.error(error?.response?.data?.message || error.message || t.send);
    } finally {
      sendLock.current = false;
      setSending(false);
      setSendingReminder(false);
    }
  };

  if (!canUse) return null;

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
        <button className="btn-light" disabled={loading || sending || sendingReminder} onClick={() => loadChat()} type="button">
          <FiRefreshCw aria-hidden="true" /> {loading ? '...' : t.refresh}
        </button>
      </div>

      <div className="ops-order-chat-log">
        {loading ? (
          <p className="muted">{t.loading}</p>
        ) : loadedScope === scope && messages.length ? (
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

      {!attemptsReady ? <p role="status">{lang === 'ar' ? 'يجب التحقق من محاولات الإرسال قبل المتابعة.' : 'Send attempts must be checked before continuing.'}</p> : null}
      {attempts.some(isUncertainWhatsAppAttempt) ? <p role="alert">{lang === 'ar' ? 'نتيجة الإرسال مجهولة أو قيد المعالجة. لا تعاود الإرسال؛ حدّث الحالة وراجع الإدارة.' : 'Unknown or pending send outcome. Do not resend; refresh the status and contact operations.'}</p> : null}
      {attempts.some(a => a?.state === 'rejected') ? <p role="status">{lang === 'ar' ? 'رُفضت محاولة الإرسال. راجع السبب قبل بدء رسالة جديدة.' : 'Send attempt rejected. Review the reason before starting a new message.'}</p> : null}
      {completedIdentity ? <button type="button" className="btn-light" onClick={() => { finishSendIdentity(completedIdentity.args, completedIdentity.identity); setCompletedIdentity(null); }}>{lang === 'ar' ? 'بدء رسالة جديدة مقصودة' : 'Start a deliberate new message'}</button> : null}
      <div className="ops-order-chat-compose">
        <textarea
          className="input textarea"
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t.placeholder}
          rows={3}
          value={message}
        />
        <div className="ops-inline-actions">
          <button className="btn-primary" disabled={blocked || sending || sendingReminder || !message.trim() || !configured} onClick={() => handleSend('text')} type="button">
            <FiSend aria-hidden="true" /> {sending ? '...' : t.send}
          </button>
          <button className="btn-light" disabled={blocked || sending || sendingReminder || !configured} onClick={() => handleSend('reminder')} type="button">
            {sendingReminder ? '...' : t.reminder}
          </button>
        </div>
      </div>
    </article>
  );
}
