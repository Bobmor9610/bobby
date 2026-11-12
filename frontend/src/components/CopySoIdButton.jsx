import React from 'react';
import toast from 'react-hot-toast';
import { getOrderSoId } from '../utils/internalOrders';
import { Button } from './ui';

const writeClipboardText = async (text) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const input = document.createElement('textarea');
  input.value = text;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error('Clipboard copy rejected');
  } finally {
    document.body.removeChild(input);
  }
};

/**
 * Copies an order SO identifier while delegating rendering to the shared button.
 * @param {{ order: object, lang?: string, className?: string }} props
 */
export default function CopySoIdButton({ order, lang = 'ar', className = 'btn-light' }) {
  const soId = getOrderSoId(order);
  if (!soId) return null;

  const handleCopy = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      await writeClipboardText(soId);
      toast.success(lang === 'ar' ? `تم نسخ SO ID: ${soId}` : `SO ID copied: ${soId}`);
    } catch {
      toast.error(lang === 'ar' ? 'تعذر نسخ SO ID.' : 'Unable to copy SO ID.');
    }
  };

  return (
    <Button className={className} type="button" onClick={handleCopy}>
      {lang === 'ar' ? 'نسخ SO ID' : 'Copy SO ID'}
    </Button>
  );
}
