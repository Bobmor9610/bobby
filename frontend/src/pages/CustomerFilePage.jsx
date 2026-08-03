import React from 'react';
import { useParams } from 'react-router-dom';
import CustomerFile from '../components/customer/CustomerFile';
import { useLang } from '../context/LangContext';
import customerServiceRepository from '../repositories/customerServiceRepository';
import { normalizeSaudiPhoneNumber } from '../services/api';

export default function CustomerFilePage() {
  const { phone = '' } = useParams();
  const { lang } = useLang();
  const [customerFile, setCustomerFile] = React.useState(null);
  const [complaints, setComplaints] = React.useState([]);
  const [returnOrders, setReturnOrders] = React.useState([]);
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
        const [file, complaintList, orderPayload] = await Promise.all([
          customerServiceRepository.getCustomerFileByPhone(normalizedPhone),
          customerServiceRepository.listComplaints(),
          customerServiceRepository.listOrders({ includeOrders: true }),
        ]);
        if (!active) return;
        setCustomerFile(file);
        setComplaints(Array.isArray(file?.complaints) && file.complaints.length ? file.complaints : Array.isArray(complaintList) ? complaintList : []);
        setReturnOrders(Array.isArray(orderPayload?.orders) ? orderPayload.orders : Array.isArray(orderPayload?.items) ? orderPayload.items : []);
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
        complaints={complaints}
        customerFile={customerFile}
        lang={lang}
        loading={loading}
        phone={normalizedPhone}
        returnOrders={returnOrders}
      />
    </section>
  );
}
