import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import finance from '../../repositories/financeRepository';
import daftra from '../../repositories/daftraClientsRepository';
import installation from '../../repositories/installationAccountingRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { SIDE_WORDS, WORK_WORDS, installationEnabled, word } from '../installationAccounting/shared';

// The accountant's setup guide: what is left before the accounting area runs on its own, in order, with the live state of
// each step read from the screens that already exist (customer accounts, Daftra status, installation exception groups).
// It only reads. Each read fails on its own: a failed read shows "state unknown" for that step, never "done".

const ID_LABELS = { approved: ['معتمدة', 'Approved'], needs_decision: ['تحتاج قرارًا', 'Needs a decision'], incomplete: ['ناقصة', 'Incomplete'] };
const pick = (pair, ar) => (pair ? pair[ar ? 0 : 1] : '');

function useRead(load, enabled) {
  const [state, setState] = useState({ loading: enabled, error: false, data: null });
  const run = useCallback(() => {
    if (!enabled) { setState({ loading: false, error: false, data: null }); return undefined; }
    let active = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    load().then((data) => { if (active) setState({ loading: false, error: false, data }); },
      () => { if (active) setState({ loading: false, error: true, data: null }); });
    return () => { active = false; };
  }, [enabled, load]);
  useEffect(() => run(), [run]);
  return [state, run];
}

const loadCustomers = () => finance.customers('', null);
const loadDaftra = () => daftra.status();
const loadGroups = () => installation.exceptionGroups();

// state: 'done' | 'todo' | 'unknown' | 'off' | 'info'
function Badge({ state, ar, count }) {
  const words = {
    done: ['مكتملة', 'Done'], todo: [`متبقٍ: ${count}`, `Remaining: ${count}`], unknown: ['تعذّرت قراءة الحالة', 'State unknown'],
    off: ['غير مفعّلة بعد', 'Not enabled yet'], info: ['بعد الخطوات السابقة', 'After the earlier steps'], loading: ['جارٍ القراءة...', 'Reading...'],
  };
  return <span className={`aw2-badge setup-${state}`} data-step-state={state}>{pick(words[state], ar)}</span>;
}

function Step({ n, title, state, count, ar, children, to, toLabel }) {
  return (
    <article className="panel setup-step" data-setup-step={n}>
      <h2>{n}. {title} <Badge state={state} count={count} ar={ar} /></h2>
      {children}
      {to ? <p><Link className="btn-primary" to={to}>{toLabel}</Link></p> : null}
    </article>
  );
}

const readState = (read, todo) => (read.loading ? 'loading' : read.error ? 'unknown' : todo > 0 ? 'todo' : 'done');

export default function AccountantSetupGuide({ lang = 'ar', basePath = '/accountant' }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const status = useAwStatus();
  const daftraOn = !status.loading && status.daftraSync;
  const instOn = !status.loading && installationEnabled(status);
  const [customers, reloadCustomers] = useRead(loadCustomers, !status.loading);
  const [daftraStatus, reloadDaftra] = useRead(loadDaftra, daftraOn);
  const [groups, reloadGroups] = useRead(loadGroups, instOn);
  const refresh = () => { reloadCustomers(); if (daftraOn) reloadDaftra(); if (instOn) reloadGroups(); };

  const companies = (customers.data?.items || []).filter((a) => a.kind === 'company');
  const pendingIdentity = companies.filter((a) => a.identityState && a.identityState !== 'approved');
  const counts = daftraStatus.data?.counts || {};
  const daftraTodo = Number(counts.needsReview || 0) + Number(counts.suggested || 0) + Number(counts.conflict || 0);
  const groupItems = Array.isArray(groups.data) ? groups.data : [];
  const sum = (rows) => rows.reduce((s, g) => s + Number(g.count || 0), 0);
  const unmapped = groupItems.filter((g) => g.reason === 'ENTITY_UNMAPPED');
  const unmappedKeys = [...new Set(unmapped.map((g) => g.sourceKey).filter(Boolean))];
  const priceMissing = groupItems.filter((g) => g.reason === 'PRICE_MISSING');
  const otherBlocked = groupItems.filter((g) => g.reason !== 'ENTITY_UNMAPPED' && g.reason !== 'PRICE_MISSING');

  return (
    <div className="setup-guide" dir={ar ? 'rtl' : 'ltr'} data-screen="accountant-setup">
      <article className="panel">
        <p>{t('هذه الصفحة تعرض ما بقي عليك لإكمال تشغيل المحاسبة، بالترتيب. الحالة بجانب كل خطوة تُقرأ مباشرة من النظام، ولا تغيّر هذه الصفحة أي شيء.',
          'This page lists, in order, what is left for you to finish setting up accounting. The state next to each step is read live from the system; this page changes nothing.')}</p>
        <button type="button" className="btn-light" onClick={refresh}>{t('تحديث الحالة', 'Refresh state')}</button>
      </article>

      <Step n={1} ar={ar} title={t('مراجعة مطابقات عملاء دفترة', 'Review Daftra client matches')}
        state={!daftraOn ? (status.loading ? 'loading' : 'off') : readState(daftraStatus, daftraTodo)} count={daftraTodo}
        to={daftraOn ? `${basePath}/daftra-clients` : null} toLabel={t('فتح «عملاء دفترة»', 'Open «Daftra clients»')}>
        <p>{t('النظام يطابق عملاء دفترة مع حسابات العملاء في RentIT تلقائيًا، وما لم يتأكد منه يضعه للمراجعة.',
          'The system matches Daftra clients with RentIT customer accounts; what it is not sure of waits for your review.')}</p>
        <ol>
          <li>{t('افتح «عملاء دفترة» وقائمة «تحتاج مراجعة».', 'Open «Daftra clients» and the «Needs review» list.')}</li>
          <li>{t('قارن الرقم الضريبي والسجل التجاري في السجلين. أكّد الربط فقط إذا تطابقا، وإلا ارفضه واكتب السبب.',
            'Compare the VAT number and the CR in both records. Confirm only when they match; otherwise reject and give the reason.')}</li>
          <li>{t('إذا كان للشركة أكثر من سجل في دفترة، أبقِ واحدًا مربوطًا، وعلّم الباقي «مكرر» في الخطوة 2.',
            'If a company has more than one Daftra record, keep one linked and mark the others «Duplicate» in step 2.')}</li>
        </ol>
        {daftraTodo > 0 ? <p className="aw2-hint">{t(`تحتاج مراجعة: ${counts.needsReview || 0} · مقترحة: ${counts.suggested || 0} · تعارض: ${counts.conflict || 0}`,
          `Needs review: ${counts.needsReview || 0} · Suggested: ${counts.suggested || 0} · Conflict: ${counts.conflict || 0}`)}</p> : null}
      </Step>

      <Step n={2} ar={ar} title={t('اعتماد هوية الفوترة لكل شركة', 'Approve the billing identity of each company')}
        state={readState(customers, pendingIdentity.length)} count={pendingIdentity.length}
        to={`${basePath}/customers`} toLabel={t('فتح «حسابات العملاء»', 'Open «Customer accounts»')}>
        <p>{t('هوية الفوترة هي الاسم والأرقام والعنوان الوطني التي تظهر على الفاتورة الضريبية. تُعتمد مرة لكل شركة، ثم تُكتب في سجل العميل في دفترة تلقائيًا.',
          'The billing identity is the name, numbers and national address printed on the tax invoice. It is approved once per company and then written to the Daftra client record automatically.')}</p>
        <ol>
          <li>{t('افتح «حسابات العملاء» واختر الشركة، ثم بطاقة «هوية الفوترة».', 'Open «Customer accounts», pick the company, then the «Billing identity» card.')}</li>
          <li>{t('لكل حقل اختر القيمة الصحيحة من المصادر المعروضة أو اكتبها: الاسم النظامي كما في السجل التجاري، والرقم الضريبي (15 رقمًا)، والسجل التجاري (10 أرقام)، ورقم المجموعة الضريبية إن وُجد.',
            'For each field pick the right value from the sources shown or type it: the legal name as in the CR, the VAT number (15 digits), the CR (10 digits), and the VAT group number if there is one.')}</li>
          <li>{t('العنوان الوطني من شهادة العنوان الوطني: رقم المبنى (4 أرقام)، الشارع، الحي، المدينة، الرمز البريدي (5 أرقام)، الرقم الإضافي (4 أرقام)، والعنوان المختصر (4 حروف و4 أرقام).',
            'The national address, from the national address certificate: building number (4 digits), street, district, city, postal code (5 digits), additional number (4 digits) and short address (4 letters and 4 digits).')}</li>
          <li>{t('في «سجلات دفترة» اضغط «السجل المعتمد» على السجل المربوط، و«مكرر» على أي سجل آخر للشركة نفسها.',
            'Under «Daftra records» press «Primary» on the linked record and «Duplicate» on any other record of the same company.')}</li>
          <li>{t('في «مفاتيح مصدر الطلبات» اكتب مفتاح المصدر الذي تأتي منه طلبات هذه الشركة. هذا يربط طلباتها بالحساب ويرفع حظر «جهة غير مربوطة».',
            'In «Order source keys» type the source key this company\'s orders come from. This links its orders to the account and lifts the «Unmapped entity» block.')}
            {unmappedKeys.length ? <> <strong data-unmapped-keys>{t('مفاتيح غير مربوطة الآن:', 'Unlinked keys now:')} {unmappedKeys.map((k) => <bdi key={k} dir="ltr">{k}</bdi>).reduce((a, b) => [a, '، ', b])}</strong>
              {' '}({t(`${sum(unmapped)} مستحقًا محظورًا`, `${sum(unmapped)} blocked accruals`)})</> : null}</li>
          <li>{t('اضغط «معاينة» وراجع التغييرات في RentIT وفي دفترة، ثم أرفق ملف الإثبات (PDF أو صورة للسجل التجاري أو شهادة الضريبة أو العنوان الوطني)، واكتب السبب، واضغط «اعتماد».',
            'Press «Preview» and check the changes in RentIT and in Daftra, attach the evidence (PDF or image of the CR, VAT certificate or national address), give a reason and press «Approve».')}</li>
          <li>{t('بعد الاعتماد تظهر «حالة التحديث في دفترة». لا تعدّل سجل العميل في دفترة يدويًا بعدها؛ أي تعديل يدوي يكتشفه الفحص اليومي ويُرسل لك تنبيهًا.',
            'After approval «Daftra update» shows its state. Do not edit the client record in Daftra by hand afterwards; the daily check finds any manual edit and alerts you.')}</li>
        </ol>
        {pendingIdentity.length ? <ul data-pending-identity>{pendingIdentity.map((a) => <li key={a.id}><bdi dir="auto">{a.legalName || a.tradeName || `#${a.id}`}</bdi> — {pick(ID_LABELS[a.identityState], ar) || a.identityState}</li>)}</ul> : null}
      </Step>

      <Step n={3} ar={ar} title={t('إضافة أسعار التركيب والتوصيل', 'Add installation and delivery prices')}
        state={!instOn ? (status.loading ? 'loading' : 'off') : readState(groups, sum(priceMissing))} count={sum(priceMissing)}
        to={instOn ? `${basePath}/installations/rules` : null} toLabel={t('فتح «قواعد الأسعار»', 'Open «Price rules»')}>
        <p>{t('كل طلب تركيب أو توصيل منفّذ يُنشئ مستحقين: مطالبة على العميل، وأجرًا للمقاول. لا يُحسب أي منهما دون قاعدة سعر.',
          'Every completed installation or delivery creates two accruals: a claim on the customer and the contractor\'s pay. Neither is priced without a price rule.')}</p>
        <ol>
          <li>{t('افتح «التركيبات» ثم «قواعد الأسعار».', 'Open «Installations», then «Price rules».')}</li>
          <li>{t('أضف قواعد «مطالبة العميل» لكل شركة ونوع عمل، وحدّد المدينة إذا اختلف السعر بين المدن.',
            'Add «Customer claim» rules per company and work type; set a city when the price differs between cities.')}</li>
          <li>{t('أضف قواعد «دفع المقاول» لكل المقاولين أو لمقاول محدد.', 'Add «Contractor pay» rules for all contractors or for one contractor.')}</li>
          <li>{t('اضغط «معاينة» قبل الحفظ لترى كم مستحقًا ستسعّره القاعدة، ثم احفظها.', 'Press «Preview» before saving to see how many accruals the rule prices, then save it.')}</li>
        </ol>
        {priceMissing.length ? <table className="aw2-table" data-price-missing><thead><tr><th>{t('الجهة', 'Side')}</th><th>{t('العمل', 'Work')}</th><th>{t('المدينة', 'City')}</th><th>{t('العدد', 'Count')}</th></tr></thead>
          <tbody>{priceMissing.map((g, i) => <tr key={i}><td>{word(SIDE_WORDS, g.side, lang)}</td><td>{word(WORK_WORDS, g.workType, lang)}</td><td><bdi dir="ltr">{g.cityCode || '—'}</bdi></td><td>{g.count}</td></tr>)}</tbody></table> : null}
        {otherBlocked.length ? <p className="aw2-hint" data-other-blocked>{t(`مستحقات محظورة لأسباب أخرى: ${sum(otherBlocked)}. راجعها في «الاستثناءات».`,
          `Accruals blocked for other reasons: ${sum(otherBlocked)}. Review them in «Exceptions».`)}</p> : null}
      </Step>

      <Step n={4} ar={ar} title={t('اعتماد المستحقات وإصدار مطالبات العملاء', 'Approve accruals and issue customer claims')}
        state={instOn ? 'info' : (status.loading ? 'loading' : 'off')}
        to={instOn ? `${basePath}/installations/exceptions` : null} toLabel={t('فتح «الاستثناءات»', 'Open «Exceptions»')}>
        <ol>
          <li>{t('بعد الخطوتين 2 و3 تُسعَّر المستحقات. راجعها في «الاستثناءات» واعتمدها، وسعّر يدويًا أي حالة خاصة.',
            'After steps 2 and 3 the accruals are priced. Review them in «Exceptions», approve them, and price any special case by hand.')}</li>
          <li>{t('في «مطالبات العملاء» أنشئ دورة المطالبة للشركة، وراجع البنود، ثم أصدر المطالبة.',
            'In «Customer claims» create the claim cycle for the company, check the lines, then issue the claim.')}</li>
          <li>{t('أصدر الفاتورة الضريبية في دفترة لمبلغ المطالبة، وسجّل رقمها على المطالبة. عند أول فاتورة تأكد في دفترة أن ZATCA قبلتها دون تحذير.',
            'Issue the tax invoice in Daftra for the claim amount and record its number on the claim. On the first invoice, check in Daftra that ZATCA accepted it without a warning.')}</li>
        </ol>
      </Step>

      <Step n={5} ar={ar} title={t('ربط كشف البنك بالتحصيلات', 'Connect the bank statement to collections')}
        state={instOn ? 'info' : (status.loading ? 'loading' : 'off')}
        to={instOn ? `${basePath}/installations/collections` : null} toLabel={t('فتح «التحصيلات»', 'Open «Collections»')}>
        <ol>
          <li>{t('في «التحصيلات» أنشئ ملف الاستيراد مرة واحدة لصيغة كشف بنكك.', 'In «Collections» create the import profile once for your bank\'s statement format.')}</li>
          <li>{t('استورد كشف البنك، ووزّع كل مبلغ وارد على المطالبة التي سُدّدت.', 'Import the bank statement and allocate each incoming amount to the claim it paid.')}</li>
          <li>{t('بعد التحصيل تصبح تسويات المقاولين جاهزة في «تسويات المقاولين».', 'After collection, contractor settlements become ready in «Contractor settlements».')}</li>
        </ol>
      </Step>
    </div>
  );
}
