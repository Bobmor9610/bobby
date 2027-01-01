import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import coreRepository from '../repositories/coreRepository';
import catalogRepository from '../repositories/additionalWorksRepository';
import { isPaidInstallationSource } from '../components/CustomerPaidOrderPanel';
import {
  createCommandKeys, customerPaidErrorMessage, customerPaidOrderPath, customerPaidOrdersApi as api, orderNumberId,
} from '../services/customerPaidOrdersApi';
import {
  formatSar, fromHalalas, isMoneyText, isQuantityText, normalizeDecimalInput, normalizeMoneyInput, toHalalas, toHundredths,
} from '../utils/awMoneyText';
import './workProjects/workProjects.css';

/* global BigInt */
const MAX_LINES = 20;
const CUSTOMER_FIELDS = [
  ['name', 'اسم العميل', true], ['phone', 'رقم الجوال', true], ['secondaryPhone', 'جوال إضافي', false], ['city', 'المدينة', true],
  ['district', 'الحي', true], ['address', 'العنوان', true], ['mapLink', 'رابط الموقع', false],
];
const EMPTY_CUSTOMER = Object.fromEntries(CUSTOMER_FIELDS.map(([name]) => [name, '']));

const riyadhDate = (daysAhead = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' })
  .format(new Date(Date.now() + daysAhead * 86400000));
const roundedDivide = (value, by) => (value + by / BigInt(2)) / by;
const listPrice = (item) => Number(item.referenceUnitPrice).toFixed(2);
const wholeUnits = (item) => item.kind === 'installation' || item.quantityKind === 'integer';
const discountOf = (line) => normalizeMoneyInput(line.discount);
const discounted = (line) => Boolean(line.discount.trim()) && isMoneyText(discountOf(line)) && toHalalas(discountOf(line)) > BigInt(0);

// Net halalas of one line, or null while it is incomplete.
function lineNet(line, item) {
  const quantity = normalizeDecimalInput(line.quantity);
  const price = line.custom ? normalizeMoneyInput(line.price) : item && listPrice(item);
  if (!price || !isMoneyText(price) || !isQuantityText(quantity)) return null;
  const discount = !line.custom && discounted(line) ? toHalalas(discountOf(line)) : BigInt(0);
  const net = roundedDivide(toHundredths(quantity) * toHalalas(price), BigInt(100)) - discount;
  return net < BigInt(0) ? null : net;
}

// The same figures the server computes (VAT rounded per line); shown while typing, never sent.
function liveTotals(lines, items, vatRate) {
  const rate = BigInt(Math.round(Number(vatRate) * 10000));
  let net = BigInt(0);
  let vat = BigInt(0);
  lines.forEach((line) => {
    const value = lineNet(line, items.get(line.itemId));
    if (value === null) return;
    net += value;
    vat += roundedDivide(value * rate, BigInt(10000));
  });
  return { net: fromHalalas(net), vat: fromHalalas(vat), gross: fromHalalas(net + vat) };
}

// The request body, or the first problem in the form.
function buildBody({ source, customer, preferredDate, lines, items }) {
  const fields = {};
  for (const [name, label, required] of CUSTOMER_FIELDS) {
    const value = customer[name].trim();
    if (required && !value) return { problem: `${label}: مطلوب.` };
    if (value) fields[name] = value;
  }
  if (!preferredDate || preferredDate < riyadhDate() || preferredDate > riyadhDate(365)) {
    return { problem: 'اختر موعدًا من اليوم وخلال سنة.' };
  }
  const installed = new Map();
  const built = [];
  for (const [index, line] of lines.entries()) {
    const at = `البند ${index + 1}`;
    const item = items.get(line.itemId);
    if (!line.custom && !item) return { problem: `${at}: اختر البند من القائمة.` };
    const quantity = normalizeDecimalInput(line.quantity);
    if (!isQuantityText(quantity) || toHundredths(quantity) <= BigInt(0)) return { problem: `${at}: أدخل كمية صحيحة.` };
    const reason = line.reason.trim();
    if (line.custom) {
      const label = line.label.trim();
      const price = normalizeMoneyInput(line.price);
      if (!label) return { problem: `${at}: اكتب وصف البند.` };
      if (!isMoneyText(price) || toHalalas(price) <= BigInt(0)) return { problem: `${at}: أدخل السعر.` };
      if (reason.length < 3) return { problem: `${at}: اكتب سبب البند (3 أحرف على الأقل).` };
      built.push({ customLabel: label, quantity, unitPrice: price, reason });
      continue;
    }
    if (wholeUnits(item) && toHundredths(quantity) % BigInt(100) !== BigInt(0)) return { problem: `${at}: الكمية عدد صحيح.` };
    if (item.maxQuantity && Number(quantity) > Number(item.maxQuantity)) return { problem: `${at}: أقصى كمية ${item.maxQuantity}.` };
    if (item.kind === 'installation' && source) {
      const total = (installed.get(item.acType) || 0) + Number(quantity);
      installed.set(item.acType, total);
      const cap = item.acType === source.acType ? Number(source.acCount) : 0;
      if (total > cap) return { problem: `${at}: عدد وحدات التركيب أكبر من الوحدات المسلمة (${cap}).` };
    }
    const entry = { catalogItemId: item.id, quantity };
    if (line.discount.trim()) {
      const discount = discountOf(line);
      if (!isMoneyText(discount)) return { problem: `${at}: قيمة الخصم غير صحيحة.` };
      if (discounted(line)) {
        if (reason.length < 3) return { problem: `${at}: اكتب سبب الخصم (3 أحرف على الأقل).` };
        if (lineNet(line, item) === null) return { problem: `${at}: الخصم أكبر من قيمة البند.` };
        entry.discountRequested = discount;
        entry.discountReason = reason;
      }
    }
    built.push(entry);
  }
  return {
    body: {
      ...(source ? { sourceOrderId: orderNumberId(source.id) } : {}), buyerKind: 'individual', customer: fields, preferredDate, lines: built,
    },
  };
}

function Field({ label, children }) {
  return <label className="work-file">{label}{children}</label>;
}

// Office form for a customer-paid installation order, from a delivered order (?source=<id>) or from scratch.
export default function CustomerPaidOrderCreate() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const sourceId = params.get('source') || '';
  const navigate = useNavigate();
  const [state, setState] = useState({ phase: 'loading' });
  const [customer, setCustomer] = useState(EMPTY_CUSTOMER);
  const [preferredDate, setPreferredDate] = useState('');
  const nextUid = useRef(1);
  const newLine = (custom = false) => {
    nextUid.current += 1;
    return { uid: nextUid.current, custom, itemId: '', quantity: '1', discount: '', reason: '', label: '', price: '' };
  };
  const [lines, setLines] = useState(() => [newLine()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const keys = useRef(null);
  if (!keys.current) keys.current = createCommandKeys();

  useEffect(() => {
    let live = true;
    const load = async () => {
      const status = await api.status();
      if (!status?.enabled) return { phase: 'off' };
      const [catalog, source] = await Promise.all([
        catalogRepository.catalog(), sourceId ? coreRepository.operations.getOrderById(sourceId) : null,
      ]);
      if (sourceId && !isPaidInstallationSource(source)) return { phase: 'ineligible' };
      return { phase: 'ready', catalog, source };
    };
    setState({ phase: 'loading' });
    load().then((next) => {
      if (!live) return;
      setState(next);
      const from = next.source;
      if (from) {
        setCustomer({
          name: from.customerName || '', phone: from.phone || '', secondaryPhone: from.secondaryPhone || '', city: from.city || '',
          district: from.district || '', address: from.addressText || from.address || '', mapLink: from.mapLink || '',
        });
      }
    }).catch((loadError) => { if (live) setState({ phase: 'failed', message: customerPaidErrorMessage(loadError) }); });
    return () => { live = false; };
  }, [sourceId]);

  const { phase, catalog, source } = state;
  const ordersPath = customerPaidOrderPath(user?.role, sourceId);
  const back = sourceId ? <Link className="btn-light" to={ordersPath}>العودة إلى الطلب</Link> : null;
  const wrap = (children) => (
    <section className="page-shell" dir="rtl">
      <div className="section-heading"><h1>طلب تركيب مدفوع</h1>{back}</div>
      {children}
    </section>
  );
  if (phase === 'loading') return wrap(<p className="muted">جارٍ التحميل...</p>);
  if (phase === 'off') return wrap(<p role="status">طلب التركيب المدفوع غير مفعّل.</p>);
  if (phase === 'ineligible') return wrap(<p className="work-error" role="alert">ينشأ الطلب المدفوع من طلب توصيل فقط بعد اكتماله.</p>);
  if (phase === 'failed') return wrap(<p className="work-error" role="alert">{state.message}</p>);

  const available = (catalog?.items || []).filter((item) => item.status === 'active'
    && (item.kind !== 'installation' || !source || item.acType === source.acType));
  const items = new Map(available.map((item) => [String(item.id), item]));
  const totals = liveTotals(lines, items, catalog?.vatRate ?? 0.15);
  const needsPricing = lines.some((line) => line.custom || discounted(line));

  const change = (uid, patch) => setLines((current) => current.map((line) => (line.uid === uid ? { ...line, ...patch } : line)));
  const add = (custom) => setLines((current) => [...current, newLine(custom)]);

  const submit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    const { body, problem } = buildBody({ source, customer, preferredDate, lines, items });
    setError(problem || '');
    if (problem) return;
    inFlight.current = true; setBusy(true);
    try {
      const result = await api.create(body, keys.current.keyFor('create', body));
      keys.current.done('create');
      navigate(customerPaidOrderPath(user?.role, result.orderId));
    } catch (saveError) {
      setError(customerPaidErrorMessage(saveError));
      inFlight.current = false; setBusy(false);
    }
  };

  return wrap(
    <form noValidate onSubmit={submit}>
      <section className="panel">
        <h2>العميل والموعد</h2>
        <div className="work-form-row">
          {CUSTOMER_FIELDS.map(([name, label]) => (
            <Field key={name} label={label}>
              <input className="input" name={name} onChange={(event) => setCustomer({ ...customer, [name]: event.target.value })} value={customer[name]} />
            </Field>
          ))}
          <Field label="الموعد المطلوب">
            <input className="input" max={riyadhDate(365)} min={riyadhDate()} name="preferredDate" onChange={(event) => setPreferredDate(event.target.value)} type="date" value={preferredDate} />
          </Field>
        </div>
      </section>

      <section className="panel">
        <h2>البنود</h2>
        {source ? <p className="work-muted">الوحدات المسلمة: {source.acCount}</p> : null}
        {lines.map((line, index) => {
          const item = items.get(line.itemId);
          const input = (name, key, extra = {}) => (
            <input className="input" name={`line-${index}-${name}`} onChange={(event) => change(line.uid, { [key]: event.target.value })} value={line[key]} {...extra} />
          );
          const cap = item && item.kind === 'installation' && source ? source.acCount : item?.maxQuantity;
          return (
            <div className="work-form-row" key={line.uid}>
              {line.custom ? (
                <>
                  <Field label="وصف البند">{input('label', 'label', { maxLength: 300 })}</Field>
                  <Field label="سعر الوحدة قبل الضريبة">{input('price', 'price', { inputMode: 'decimal' })}</Field>
                </>
              ) : (
                <Field label="البند">
                  <select className="input" name={`line-${index}-item`} onChange={(event) => change(line.uid, { itemId: event.target.value })} value={line.itemId}>
                    <option value="">اختر من القائمة</option>
                    {available.map((option) => (
                      <option disabled={lines.some((other) => other.uid !== line.uid && other.itemId === String(option.id))} key={option.id} value={option.id}>
                        {option.labelAr} · {formatSar(listPrice(option), 'ar')}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="الكمية">{input('quantity', 'quantity', { inputMode: 'decimal', max: cap, min: 0, type: 'number' })}</Field>
              {line.custom ? null : <Field label="خصم مطلوب (ر.س)">{input('discount', 'discount', { inputMode: 'decimal' })}</Field>}
              {line.custom || discounted(line) ? <Field label="السبب">{input('reason', 'reason', { maxLength: 500 })}</Field> : null}
              {lines.length > 1 ? (
                <button className="btn-light" onClick={() => setLines((current) => current.filter((other) => other.uid !== line.uid))} type="button">حذف البند</button>
              ) : null}
            </div>
          );
        })}
        <div className="work-actions">
          <button className="btn-light" disabled={lines.length >= MAX_LINES} onClick={() => add(false)} type="button">إضافة بند من القائمة</button>
          <button className="btn-light" disabled={lines.length >= MAX_LINES} onClick={() => add(true)} type="button">بند غير موجود في القائمة</button>
        </div>
        <p data-testid="cpo-total">
          قبل الضريبة {formatSar(totals.net, 'ar')} · الضريبة {formatSar(totals.vat, 'ar')} · <strong>الإجمالي {formatSar(totals.gross, 'ar')}</strong>
        </p>
        {needsPricing ? <p className="work-muted">الخصم أو البند الإضافي يحتاج قرار المحاسب قبل التحصيل.</p> : null}
      </section>

      {error ? <p className="work-error" role="alert">{error}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy} type="submit">حفظ الطلب</button>
      </div>
    </form>
  );
}
