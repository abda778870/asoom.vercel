"use client";
import { ReactNode, useEffect, useRef } from "react";
import {
  Check,
  ChevronLeft,
  Shirt,
  Smartphone,
  ShoppingBag,
  X,
} from "lucide-react";
import { Currency, currencyLabel, Status, statusLabel } from "@/lib/domain";
import { BRAND_NAME, BRAND_TAGLINE, BRAND_MARK } from "@/lib/brand";
export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div
      className={`brand ${small ? "small" : ""}`}
      dir="ltr"
      aria-label={BRAND_NAME}
    >
      <div className="brand-icon">
        <img src={BRAND_MARK} alt="" width={60} height={64} />
      </div>
      <div className="brand-wordmark">
        <strong>
          <span className="brand-primary">ASOOM</span>
          <span className="brand-secondary">WORLDS</span>
        </strong>
        {!small && <p>{BRAND_TAGLINE}</p>}
      </div>
    </div>
  );
}
export function Badge({ status }: { status: Status }) {
  return (
    <span className={`badge ${status}`}>
      <i />
      {statusLabel[status]}
    </span>
  );
}
export function Avatar({ name, index = 0 }: { name: string; index?: number }) {
  return (
    <span className={`avatar av-${index % 5}`}>
      {name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")}
    </span>
  );
}
export function ProductIcon({
  phone = false,
  large = false,
}: {
  phone?: boolean;
  large?: boolean;
}) {
  return (
    <div
      className={`product-icon ${phone ? "phone" : "fashion"} ${large ? "large" : ""}`}
    >
      {phone ? (
        <Smartphone size={large ? 38 : 22} strokeWidth={1.6} />
      ) : (
        <Shirt size={large ? 38 : 22} strokeWidth={1.6} />
      )}
    </div>
  );
}
export function Empty({
  title = "لا توجد نتائج",
  text = "جرّبي تغيير البحث أو إضافة بيانات جديدة",
  action,
}: {
  title?: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div>
        <ShoppingBag size={32} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
export function CurrencySelect({
  value,
  onChange,
}: {
  value: Currency;
  onChange: (c: Currency) => void;
}) {
  return (
    <div className="currency-tabs" aria-label="العملة">
      {(["SAR", "YER", "USD"] as Currency[]).map((c) => (
        <button
          key={c}
          className={value === c ? "active" : ""}
          onClick={() => onChange(c)}
        >
          {c === "SAR" ? "ريال سعودي" : c === "YER" ? "ريال يمني" : "دولار"}
          <span>{c === "USD" ? "$" : c}</span>
        </button>
      ))}
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const els = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            "button,input,select,textarea,a[href]",
          ) || [],
        ).filter(
          (element) =>
            !element.matches(":disabled") &&
            element.getClientRects().length > 0,
        );
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = original;
      document.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" aria-label="إغلاق" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function Amount({
  value,
  currency,
}: {
  value: string;
  currency: Currency;
}) {
  return (
    <span className="amount">
      {value} <small>{currencyLabel[currency]}</small>
    </span>
  );
}
export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span>{checked && <Check size={10} />}</span>
    </button>
  );
}
export function SectionHead({
  title,
  sub,
  action,
}: {
  title: string;
  sub?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-head">
      <div>
        <h3>{title}</h3>
        {sub && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}
export function ViewAll({
  onClick,
  label = "عرض الكل",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button className="text-btn" onClick={onClick}>
      {label}
      <ChevronLeft size={15} />
    </button>
  );
}
