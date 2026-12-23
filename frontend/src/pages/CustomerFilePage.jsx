import React from 'react';
import { useParams } from 'react-router-dom';
import CustomerFile from '../components/customer/CustomerFile';
import { useLang } from '../context/LangContext';
import customerServiceRepository from '../repositories/customerServiceRepository';
import { normalizeSaudiPhoneNumber } from '../services/api';

export default function CustomerFilePage({ canManageCustomerLinks = false }) {
  const { phone = '' } = useParams();
  const { lang } = useLang();
  const [customerFile, setCustomerFile] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(null);
  const normalizedPhone = normalizeSaudiPhoneNumber(decodeURIComponent(phone));

  React.useEffect(() => {
    let active = true;

    const load = async () => {
      if (!normalizedPhone) return;
      setLoading(true);
      setError(null);
      try {
        const file = await customerServiceRepository.getCustomerFileByPhone(normalizedPhone);
        if (!active) return;
        setCustomerFile(file);
      } catch (nextError) {
        if (active) setError(nextError);
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [normalizedPhone]);

  return (
    <section className="workspace-page">
      {error ? <p className="program-control-alert">{error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحميل ملف العميل' : 'Unable to load customer file')}</p> : null}
      <CustomerFile
        canManageCustomerLinks={canManageCustomerLinks}
        customerFile={customerFile}
        lang={lang}
        loading={loading}
        phone={normalizedPhone}
        returnOrders={customerFile?.orders || []}
      />
    </section>
  );
}
