import React from "react";
import { getTechnicianCoverageLabels } from "../../utils/technicianCoverage";

export default function OrderIntakeForm({
  assignableTechnicians = [],
  cityOptions = [],
  creatingOrder = false,
  deviceCatalog = [],
  deviceSelection = [],
  draft,
  isOrderReady = false,
  lang = "ar",
  onPhoneChange,
  onRegenerateReferences,
  onSubmit,
  orderDraft,
  setDeviceSelection,
  setOrderDraft,
  t,
  technicians = [],
}) {
  const updateOrderDraft = (patch) =>
    setOrderDraft((current) => ({ ...current, ...patch }));

  return (
    <form className="cs-action-panel cs-order-panel intake-form" onSubmit={onSubmit}>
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
          <label>{t.sourceChannel}</label>
          <select
            className="input"
            required
            value={orderDraft.sourceChannel}
            onChange={(event) => updateOrderDraft({ sourceChannel: event.target.value })}
          >
            <option value="customer_service">{t.sourceCustomerService}</option>
            <option value="phone">{t.sourcePhone}</option>
            <option value="whatsapp">{t.sourceWhatsapp}</option>
            <option value="showroom">{t.sourceShowroom}</option>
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
            value={orderDraft.city}
            onChange={(event) => updateOrderDraft({ city: event.target.value, technicianId: "" })}
          >
            <option value="">{t.chooseCity}</option>
            {cityOptions.map((city) => (
              <option key={city.key} value={city.ar}>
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
        <label>{t.technician}</label>
        <select
          className="input"
          disabled={!orderDraft.city || !assignableTechnicians.length}
          required
          value={orderDraft.technicianId}
          onChange={(event) => updateOrderDraft({ technicianId: event.target.value })}
        >
          <option value="">{t.chooseTechnician}</option>
          {assignableTechnicians.map((technician) => (
            <option key={`order-technician-${technician.id}`} value={technician.id}>
              {technician.name || technician.email || technician.id}
              {" - "}
              {getTechnicianCoverageLabels(technician.coverageKeys || technician.zone, lang).join("، ")}
            </option>
          ))}
        </select>
        {orderDraft.city && technicians.length && !assignableTechnicians.length ? (
          <p className="field-warning">{t.noTechniciansForCity}</p>
        ) : null}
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
              value={entry.name}
              onChange={(event) => {
                const next = [...deviceSelection];
                next[index] = { ...entry, name: event.target.value, quantity: entry.quantity || 1 };
                setDeviceSelection(next);
              }}
            >
              <option value="">{t.selectDevice}</option>
              {deviceCatalog.map((item) => (
                <option key={item.id} value={item.name}>{item.name}</option>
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
