import React, { useEffect, useRef, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiKey, FiXCircle } from 'react-icons/fi';
import {
  classifyTechnicianClosureError,
  getTechnicianClosureAction,
  isTechnicianOtpValid,
  normalizeTechnicianOtp,
} from '../utils/technicianClosure';

const copyByLanguage = {
  en: {
    title: 'Close task with Zamil OTP',
    confirmTitle: 'Request the customer OTP?',
    confirmDescription: 'This changes the Zamil work order to installed, then asks the customer for the verification code.',
    otpTitle: 'Enter the Zamil OTP',
    otpDescription: 'The request was sent. Enter the 4 to 8 digit code received by the customer.',
    otpLabel: 'OTP code',
    otpPlaceholder: 'Enter OTP',
    otpInvalid: 'Enter a valid code containing 4 to 8 digits.',
    requestAction: 'Confirm and request OTP',
    requestingAction: 'Requesting OTP...',
    verifyAction: 'Verify and close task',
    verifyingAction: 'Verifying...',
    cancel: 'Cancel',
    close: 'Close',
    acknowledge: 'Done',
    successTitle: 'Task closure succeeded',
    successDescription: 'The task was closed successfully in Zamil and RentIT.',
    failureTitle: 'Unable to close the task',
    unknownTitle: 'Unable to confirm the closure result',
    unknownDescription: 'The order was refreshed. Check its current status before trying again.',
    retry: 'Try again',
    requestFailed: 'Unable to request the OTP.',
    verifyFailed: 'Unable to verify the OTP.',
    directTitle: 'Close this internal task?',
    directFlowTitle: 'Close internal task',
    directSuccessDescription: 'The task was closed successfully in RentIT.',
    directDescription: 'This order was created internally and can be closed in RentIT without a provider OTP.',
    directAction: 'Confirm and close task',
    completingAction: 'Closing task...',
    directFailed: 'Unable to close the internal task.',
  },
  ar: {
    title: 'إغلاق المهمة برمز الزامل',
    confirmTitle: 'هل تريد طلب رمز OTP من العميل؟',
    confirmDescription: 'سيتم تحويل أمر العمل في الزامل إلى حالة تم التركيب، ثم طلب رمز التحقق من العميل.',
    otpTitle: 'أدخل رمز OTP من الزامل',
    otpDescription: 'تم إرسال الطلب. أدخل الرمز المكوّن من 4 إلى 8 أرقام والمستلم لدى العميل.',
    otpLabel: 'رمز OTP',
    otpPlaceholder: 'أدخل رمز OTP',
    otpInvalid: 'أدخل رمزاً صحيحاً من 4 إلى 8 أرقام.',
    requestAction: 'تأكيد وطلب OTP',
    requestingAction: 'جارٍ طلب OTP...',
    verifyAction: 'تحقق وأغلق المهمة',
    verifyingAction: 'جارٍ التحقق...',
    cancel: 'إلغاء',
    close: 'إغلاق',
    acknowledge: 'تم',
    successTitle: 'نجاح إغلاق الطلب',
    successDescription: 'تم إغلاق المهمة بنجاح في الزامل وRentIT.',
    failureTitle: 'تعذر إغلاق الطلب',
    unknownTitle: 'تعذر تأكيد نتيجة الإغلاق',
    unknownDescription: 'تم تحديث الطلب. تحقق من حالته الحالية قبل المحاولة مرة أخرى.',
    retry: 'إعادة المحاولة',
    requestFailed: 'تعذر طلب رمز OTP.',
    verifyFailed: 'تعذر التحقق من رمز OTP.',
    directTitle: 'هل تريد إغلاق هذا الطلب الداخلي؟',
    directFlowTitle: 'إغلاق الطلب الداخلي',
    directSuccessDescription: 'تم إغلاق الطلب الداخلي بنجاح في RentIT.',
    directDescription: 'أُنشئ هذا الطلب داخليًا ويمكن إغلاقه في RentIT دون رمز OTP من مزود خارجي.',
    directAction: 'تأكيد وإغلاق الطلب',
    completingAction: 'جارٍ إغلاق الطلب...',
    directFailed: 'تعذر إغلاق الطلب الداخلي.',
  },
};

export const getClosureDialogCopy = (lang = 'ar') => copyByLanguage[lang] || copyByLanguage.en;

export const getClosureDialogInitialPhase = (order) =>
  getTechnicianClosureAction(order) === 'direct'
    ? 'direct_confirm'
    : getTechnicianClosureAction(order) === 'otp'
      ? 'otp'
      : 'confirm';

export default function TechnicianClosureDialog({
  lang = 'ar',
  onClose,
  onComplete,
  onOrderUpdated,
  onRefresh,
  onRequest,
  onVerify,
  open,
  order,
  triggerRef,
}) {
  const copy = getClosureDialogCopy(lang);
  const internalOrder = String(order?.closurePolicy || '').trim() === 'internal_direct';
  const successDescription = internalOrder ? copy.directSuccessDescription : copy.successDescription;
  const initialPhase = getClosureDialogInitialPhase(order);
  const [phase, setPhase] = useState(() => initialPhase);
  const [otp, setOtp] = useState('');
  const [feedback, setFeedback] = useState(null);
  const headingRef = useRef(null);
  const busy = ['requesting', 'verifying', 'completing'].includes(phase);

  useEffect(() => {
    if (!open) return undefined;
    setPhase(initialPhase);
    setOtp('');
    setFeedback(null);
    const timeoutId = window.setTimeout(() => headingRef.current?.focus(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [initialPhase, open, order?.id]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) {
        setOtp('');
        onClose();
        window.setTimeout(() => triggerRef?.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onClose, open, triggerRef]);

  if (!open || !order) return null;

  const closeDialog = () => {
    if (busy) return;
    setOtp('');
    setFeedback(null);
    onClose();
    window.setTimeout(() => triggerRef?.current?.focus(), 0);
  };

  const requestOtp = async () => {
    setPhase('requesting');
    setFeedback(null);
    try {
      const updatedOrder = await onRequest(order);
      if (updatedOrder) onOrderUpdated(updatedOrder);
      // Zamil may already have completed the order; the server reconciles it instead of re-requesting.
      setPhase(getTechnicianClosureAction(updatedOrder) === 'closed' ? 'success' : 'otp');
    } catch (error) {
      const classified = classifyTechnicianClosureError(error, copy.requestFailed);
      if (classified.outcomeUnknown) {
        try {
          await onRefresh();
        } catch (_refreshError) {
          // A retry stays safe: the server re-reads Zamil before sending any transition.
        }
      }
      setFeedback({
        kind: classified.outcomeUnknown ? 'unknown' : 'error',
        message: classified.message || copy.requestFailed,
      });
      setPhase('confirm');
    }
  };

  const verifyOtp = async () => {
    const normalizedOtp = normalizeTechnicianOtp(otp);
    if (!isTechnicianOtpValid(normalizedOtp)) {
      setFeedback({ kind: 'error', message: copy.otpInvalid });
      return;
    }

    setPhase('verifying');
    setFeedback(null);
    try {
      const updatedOrder = await onVerify(order, normalizedOtp);
      setOtp('');
      if (updatedOrder) onOrderUpdated(updatedOrder);
      setPhase('success');
    } catch (error) {
      const classified = classifyTechnicianClosureError(error, copy.verifyFailed);
      setOtp('');
      if (classified.outcomeUnknown) {
        try {
          await onRefresh();
        } catch (_refreshError) {
          // The unknown-outcome state remains authoritative even if refresh also fails.
        }
        setFeedback({ kind: 'unknown', message: classified.message || copy.unknownDescription });
        setPhase('outcome_unknown');
      } else {
        setFeedback({ kind: 'error', message: classified.message || copy.verifyFailed });
        setPhase('otp');
      }
    }
  };

  const completeDirect = async () => {
    setPhase('completing');
    setFeedback(null);
    try {
      const updatedOrder = await onComplete(order);
      if (updatedOrder) onOrderUpdated(updatedOrder);
      setPhase('success');
    } catch (error) {
      const classified = classifyTechnicianClosureError(error, copy.directFailed);
      setFeedback({ kind: 'error', message: classified.message || copy.directFailed });
      setPhase('direct_confirm');
    }
  };

  const title = phase === 'success'
    ? copy.successTitle
    : phase === 'outcome_unknown'
      ? copy.unknownTitle
      : phase === 'direct_confirm' || phase === 'completing'
        ? copy.directTitle
      : phase === 'otp' || phase === 'verifying'
        ? copy.otpTitle
        : copy.confirmTitle;
  const description = phase === 'success'
    ? successDescription
    : phase === 'outcome_unknown'
      ? copy.unknownDescription
      : phase === 'direct_confirm' || phase === 'completing'
        ? copy.directDescription
      : phase === 'otp' || phase === 'verifying'
        ? copy.otpDescription
        : copy.confirmDescription;

  return (
    <div
      className="action-dialog-backdrop technician-closure-backdrop print-hidden"
      onMouseDown={(event) => event.target === event.currentTarget && closeDialog()}
      role="presentation"
    >
      <section
        aria-describedby="technician-closure-description"
        aria-labelledby="technician-closure-title"
        aria-modal="true"
        className="action-dialog technician-closure-dialog"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        role="dialog"
      >
        <div className="technician-closure-heading">
          <span className={`technician-closure-icon tone-${phase}`} aria-hidden="true">
            {phase === 'success' ? <FiCheckCircle /> : phase === 'outcome_unknown' ? <FiAlertTriangle /> : phase === 'otp' || phase === 'verifying' ? <FiKey /> : <FiXCircle />}
          </span>
          <div>
            <p>{internalOrder ? copy.directFlowTitle : copy.title}</p>
            <h2 id="technician-closure-title" ref={headingRef} tabIndex={-1}>{title}</h2>
          </div>
        </div>

        <p id="technician-closure-description" className="technician-closure-description">{description}</p>
        <div className="technician-closure-order-reference">{order.requestNumber || order.soId || order.id}</div>

        {feedback ? (
          <div
            className={feedback.kind === 'unknown' ? 'closure-feedback-unknown' : 'closure-feedback-error'}
            role="alert"
          >
            <strong>{feedback.kind === 'unknown' ? copy.unknownTitle : copy.failureTitle}</strong>
            <span>{feedback.message}</span>
          </div>
        ) : null}

        {phase === 'success' ? (
          <div className="closure-feedback-success" role="status">
            <FiCheckCircle aria-hidden="true" />
            <strong>{successDescription}</strong>
          </div>
        ) : null}

        {phase === 'otp' || phase === 'verifying' ? (
          <label className="field technician-otp-field">
            <span className="field-label">{copy.otpLabel}</span>
            <input
              autoComplete="one-time-code"
              className="input otp-code-input"
              disabled={busy}
              inputMode="numeric"
              maxLength={8}
              onChange={(event) => setOtp(event.target.value.replace(/\D+/g, ''))}
              placeholder={copy.otpPlaceholder}
              value={otp}
            />
          </label>
        ) : null}

        <div className="action-dialog-actions technician-closure-actions">
          {phase === 'success' || phase === 'outcome_unknown' ? (
            <button className="btn-primary" onClick={closeDialog} type="button">{phase === 'success' ? copy.acknowledge : copy.close}</button>
          ) : (
            <>
              <button className="btn-light" disabled={busy} onClick={closeDialog} type="button">{copy.cancel}</button>
              {phase === 'direct_confirm' || phase === 'completing' ? (
                <button className="btn-primary" disabled={busy} onClick={completeDirect} type="button">
                  {phase === 'completing' ? copy.completingAction : feedback ? copy.retry : copy.directAction}
                </button>
              ) : phase === 'confirm' || phase === 'requesting' ? (
                <button className="btn-primary" disabled={busy} onClick={requestOtp} type="button">
                  {phase === 'requesting' ? copy.requestingAction : feedback ? copy.retry : copy.requestAction}
                </button>
              ) : (
                <button className="btn-primary" disabled={busy || !isTechnicianOtpValid(otp)} onClick={verifyOtp} type="button">
                  {phase === 'verifying' ? copy.verifyingAction : copy.verifyAction}
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
