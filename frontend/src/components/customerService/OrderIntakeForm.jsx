import React from "react";
import { FiCheck } from "react-icons/fi";

export default function OrderIntakeForm({
  cityOptions = [],
  creatingOrder = false,
  deviceCatalog = [],
  deviceSelection = [],
  draft,
  isOrderReady = false,
  lang = "ar",
  intakeChannels = [],
  onPhoneChange,
  onRegenerateReferences,
  onSubmit,
  orderDraft,
  orderSources = [],
  setDeviceSelection,
  setOrderDraft,
  t,
}) {
  const updateOrderDraft = (patch) =>
    setOrderDraft((current) => ({ ...current, ...patch }));

  return (
    <form className="cs-action-panel cs-order-panel intake-form" onSubmit={onSubmit}>
      <ol className="cs-intake-steps cs-order-form-steps" aria-label={t.orderProgressLabel}>
        <li className="is-complete">
          <FiCheck aria-hidden="true" />
          <div>
            <strong>{t.identifyCustomerStep}</strong>
            <small>{t.completedStep}</small>
          </div>
        </li>
        <li className="is-active" aria-current="step">
          <span>2</span>
          <div>
            <strong>{t.orderDetailsStep}</strong>
            <small>{t.currentStep}</small>
          </div>
        </li>
      </ol>

      <div className="cs-section-heading">
        <h2>{t.orderFormTitle}</h2>
        <p className="muted">{t.orderHint}</p>
      </div>

      <div className="grid-three cs-form-grid">
        <div>
          <label>{t.soId}</label>
          <input className="input" readOnly value={orderDraft.soId} />
        </div>
        <div>
          <label>{t.woId}</label>
          <input className="input" readOnly value={orderDraft.woId} />
        </div>
        <button className="btn-light cs-regenerate-action" onClick={onRegenerateReferences} type="button">
          {t.regenerate}
        </button>
      </div>

      <div className="grid-two cs-form-grid">
        <div>
          <label>{t.customerName}</label>
          <input
            className="input"
            required
            value={orderDraft.customerName}
            onChange={(event) => updateOrderDraft({ customerName: event.target.value })}
          />
        </div>
        <div>
          <label>{t.phone}</label>
          <input
            className="input"
            required
            value={orderDraft.phone || draft.phone}
            onChange={(event) => onPhoneChange(event.target.value)}
          />
        </div>
        <div>
          <label>{t.secondaryPhone}</label>
          <input
            className="input"
            value={orderDraft.secondaryPhone}
            onChange={(event) => updateOrderDraft({ secondaryPhone: event.target.value })}
          />
        </div>
        <div>
          <label>{t.whatsappPhone}</label>
          <input
            className="input"
            value={orderDraft.whatsappPhone}
            onChange={(event) => updateOrderDraft({ whatsappPhone: event.target.value })}
          />
        </div>
      </div>

      <div className="grid-three cs-form-grid">
        <div>
          <label>{t.workMode}</label>
          <select
            className="input"
            value={orderDraft.workMode}
            onChange={(event) =>
              updateOrderDraft({
                workMode: event.target.value,
                deliveryType: event.target.value === "delivery" ? "standard" : "none",
              })
            }
          >
            <option value="installation">{t.installation}</option>
            <option value="delivery">{t.delivery}</option>
          </select>
        </div>
        <div>
          <label>{t.orderSource}</label>
          <select
            className="input"
            disabled
            required
            value={orderDraft.orderSourceCode}
            onChange={(event) => updateOrderDraft({ orderSourceCode: event.target.value })}
          >
            {(orderSources.length ? orderSources : [{ code: "customer_service", nameAr: t.sourceCustomerService, nameEn: t.sourceCustomerService }])
              .filter((source) => source.code === "customer_service")
              .map((source) => <option key={source.code} value={source.code}>{lang === "ar" ? source.nameAr : source.nameEn}</option>)}
          </select>
        </div>
        <div>
          <label>{t.sourceChannel}</label>
          <select
            className="input"
            required
            value={orderDraft.intakeChannelCode}
            onChange={(event) => updateOrderDraft({ intakeChannelCode: event.target.value })}
          >
            {(intakeChannels.length ? intakeChannels : [
              { code: "phone", nameAr: t.sourcePhone, nameEn: t.sourcePhone },
              { code: "whatsapp", nameAr: t.sourceWhatsapp, nameEn: t.sourceWhatsapp },
              { code: "showroom", nameAr: t.sourceShowroom, nameEn: t.sourceShowroom },
            ]).filter((channel) => ["phone", "whatsapp", "showroom", "web_form"].includes(channel.code)).map((channel) => (
              <option key={channel.code} value={channel.code}>{lang === "ar" ? channel.nameAr : channel.nameEn}</option>
            ))}
          </select>
        </div>
        <div>
          <label>{t.priority}</label>
          <select
            className="input"
            required
            value={orderDraft.priority}
            onChange={(event) => updateOrderDraft({ priority: event.target.value })}
          >
            <option value="normal">{t.priorityNormal}</option>
            <option value="urgent">{t.priorityUrgent}</option>
          </select>
        </div>
        <div>
          <label>{t.serviceDate}</label>
          <input
            className="input"
            required
            type="date"
            value={orderDraft.serviceDate}
            onChange={(event) => updateOrderDraft({ serviceDate: event.target.value })}
          />
        </div>
        <div>
          <label>{t.preferredTime}</label>
          <input
            className="input"
            required
            type="time"
            value={orderDraft.preferredTime}
            onChange={(event) => updateOrderDraft({ preferredTime: event.target.value })}
          />
        </div>
        <div>
          <label>{t.deliveryType}</label>
          <select
            className="input"
            disabled={orderDraft.workMode !== "delivery"}
            value={orderDraft.deliveryType}
            onChange={(event) => updateOrderDraft({ deliveryType: event.target.value })}
          >
            <option value="none">{t.deliveryNone}</option>
            <option value="standard">{t.deliveryStandard}</option>
            <option value="express_24h">{t.deliveryExpress}</option>
          </select>
        </div>
      </div>

      <div className="grid-two cs-form-grid">
        <div>
          <label>{t.city}</label>
          <select
            className="input"
            required
            value={orderDraft.cityCode}
            onChange={(event) => {
              const selected = cityOptions.find((city) => city.key === event.target.value);
              updateOrderDraft({ cityCode: selected?.key || "", city: selected?.ar || "" });
            }}
          >
            <option value="">{t.chooseCity}</option>
            {cityOptions.map((city) => (
              <option key={city.key} value={city.key}>
                {lang === "ar" ? city.ar : city.en}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label>{t.district}</label>
          <input
            className="input"
            required
            value={orderDraft.district}
            onChange={(event) => updateOrderDraft({ district: event.target.value })}
          />
        </div>
      </div>

      <div>
        <label>{t.address}</label>
        <input
          className="input"
          required
          value={orderDraft.address}
          onChange={(event) => updateOrderDraft({ address: event.target.value })}
        />
      </div>
      <div className="grid-two cs-form-grid">
        <div>
          <label>{t.landmark}</label>
          <input
            className="input"
            value={orderDraft.landmark}
            onChange={(event) => updateOrderDraft({ landmark: event.target.value })}
          />
        </div>
        <div>
          <label>{t.mapLink}</label>
          <input
            className="input"
            inputMode="url"
            value={orderDraft.mapLink}
            onChange={(event) => updateOrderDraft({ mapLink: event.target.value })}
          />
        </div>
      </div>

      <div>
        <label>{t.orderNotes}</label>
        <textarea
          className="input textarea"
          placeholder={t.orderNotesPlaceholder}
          rows={3}
          value={orderDraft.notes}
          onChange={(event) => updateOrderDraft({ notes: event.target.value })}
        />
      </div>

      <div>
        <label>{t.devices}</label>
        <p className="muted">{t.deviceHint}</p>
        {deviceSelection.map((entry, index) => (
          <div className="grid-two customer-device-row" key={entry.id || index}>
            <select
              className="input"
              required
              value={entry.deviceTypeCode || ''}
              onChange={(event) => {
                const next = [...deviceSelection];
                const selected = deviceCatalog.find((item) => item.code === event.target.value);
                next[index] = { ...entry, deviceTypeCode: selected?.code || '', acType: selected?.acType || 'other', name: selected?.name || '', quantity: entry.quantity || 1 };
                setDeviceSelection(next);
              }}
            >
              <option value="">{t.selectDevice}</option>
              {deviceCatalog.map((item) => (
                <option key={item.id} value={item.code}>{item.name}</option>
              ))}
            </select>
            <div className="grid-two customer-device-controls">
              <input
                className="input"
                min="1"
                placeholder={t.quantity}
                type="number"
                value={entry.quantity || 1}
                onChange={(event) => {
                  const next = [...deviceSelection];
                  next[index] = { ...entry, quantity: Number(event.target.value) || 1 };
                  setDeviceSelection(next);
                }}
              />
              <button
                className="btn-light"
                onClick={() =>
                  setDeviceSelection((current) =>
                    current.length === 1
                      ? [{ id: "device-0", name: "", quantity: 1 }]
                      : current.filter((_, currentIndex) => currentIndex !== index)
                  )
                }
                type="button"
              >
                {t.remove}
              </button>
            </div>
          </div>
        ))}
        <button
          className="btn-light"
          onClick={() =>
            setDeviceSelection((current) => [
              ...current,
              { id: `device-${Date.now()}`, name: "", quantity: 1 },
            ])
          }
          type="button"
        >
          {t.addDevice}
        </button>
      </div>

      <button className="btn-primary" disabled={creatingOrder || !isOrderReady} type="submit">
        {creatingOrder ? "..." : t.createOrder}
      </button>
    </form>
  );
}
