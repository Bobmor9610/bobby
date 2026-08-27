import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import OrderIntakeForm from "./OrderIntakeForm";

window.IS_REACT_ACT_ENVIRONMENT = true;

const copy = new Proxy({
  orderSource: "Order source",
  sourceChannel: "Intake channel",
  sourceCustomerService: "Customer service",
  sourcePhone: "Phone",
  sourceWhatsapp: "WhatsApp",
  sourceShowroom: "Showroom",
  city: "City",
  chooseCity: "Choose city",
}, { get: (target, key) => target[key] || String(key) });

test("keeps customer service as the source and persists channel and city codes separately", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  function Harness() {
    const [orderDraft, setOrderDraft] = useState({
      soId: "CS-1", woId: "WO-1", customerName: "Customer", phone: "0500000000",
      secondaryPhone: "", whatsappPhone: "", workMode: "installation", deliveryType: "none",
      orderSourceCode: "customer_service", intakeChannelCode: "phone", priority: "normal",
      serviceDate: "2026-08-27", preferredTime: "09:00", city: "", cityCode: "", district: "",
      address: "", landmark: "", mapLink: "", notes: "",
    });
    return <>
      <OrderIntakeForm
        cityOptions={[{ key: "riyadh", ar: "الرياض", en: "Riyadh" }]}
        deviceCatalog={[]}
        deviceSelection={[]}
        draft={{ phone: "" }}
        intakeChannels={[
          { code: "phone", nameAr: "هاتف", nameEn: "Phone" },
          { code: "whatsapp", nameAr: "واتساب", nameEn: "WhatsApp" },
        ]}
        lang="en"
        onPhoneChange={() => {}}
        onRegenerateReferences={() => {}}
        onSubmit={(event) => event.preventDefault()}
        orderDraft={orderDraft}
        orderSources={[{ code: "customer_service", nameAr: "خدمة العملاء", nameEn: "Customer service" }]}
        setDeviceSelection={() => {}}
        setOrderDraft={setOrderDraft}
        t={copy}
      />
      <output data-testid="draft">{JSON.stringify(orderDraft)}</output>
    </>;
  }

  act(() => root.render(<Harness />));
  const selects = Array.from(host.querySelectorAll("select"));
  const sourceSelect = selects.find((select) => select.value === "customer_service");
  const channelSelect = selects.find((select) => select.value === "phone");
  const citySelect = selects.find((select) => Array.from(select.options).some((option) => option.value === "riyadh"));
  expect(sourceSelect.disabled).toBe(true);

  act(() => {
    channelSelect.value = "whatsapp";
    channelSelect.dispatchEvent(new Event("change", { bubbles: true }));
    citySelect.value = "riyadh";
    citySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });

  expect(JSON.parse(host.querySelector('[data-testid="draft"]').textContent)).toMatchObject({
    city: "الرياض",
    cityCode: "riyadh",
    intakeChannelCode: "whatsapp",
    orderSourceCode: "customer_service",
  });
  act(() => root.unmount());
  host.remove();
});
