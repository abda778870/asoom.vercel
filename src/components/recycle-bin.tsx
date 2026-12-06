"use client";
import { useState } from "react";
import {
  ArchiveRestore,
  Trash2,
  LoaderCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  canManageWork,
  currencyLabel,
  dateLabel,
  money,
  Profile,
  TrashKind,
  TrashRecord,
} from "@/lib/domain";
import { Modal, Empty } from "./ui";
import type { ViewProps } from "./sales-app";
export const trashKindLabel: Record<TrashKind, string> = {
  order: "طلب",
  customer: "عميل",
  payment: "دفعة",
  expense: "مصروف",
  activity: "نشاط",
};
export function canRecycle(profile: Profile, kind?: TrashKind) {
  const permitted = canManageWork(profile) || profile.permissions.delete;
  return (
    permitted &&
    (!kind || kind !== "activity" || profile.role === "admin") &&
    (!kind || kind !== "expense" || canManageWork(profile)) &&
    (!kind ||
      kind !== "payment" ||
      canManageWork(profile) ||
      profile.permissions.payment)
  );
}
export function TrashButton({
  props,
  kind,
  id,
  title,
  onDone,
  children,
}: {
  props: Pick<ViewProps, "data" | "profile" | "mutate" | "notify">;
  kind: TrashKind;
  id: string;
  title: string;
  onDone?: () => void;
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  if (!canRecycle(props.profile, kind)) return null;
  return (
    <button
      type="button"
      className="btn secondary trash-record-button"
      disabled={busy || !props.data.trash}
      aria-label={
        kind === "activity"
          ? `حذف ${title} ونقله إلى السلة`
          : `نقل ${title} إلى السلة`
      }
      title={
        !props.data.trash ? "يلزم تطبيق تحديث سلة المحذوفات 009" : undefined
      }
      onClick={async () => {
        const warning =
          kind === "customer"
            ? "ستُخفى طلبات العميل ودفعاتها معه من الحسابات؛ يمكن استرجاعها. تُحذف كلها عند الحذف النهائي للعميل."
            : kind === "order"
              ? "ستُخفى دفعات الطلب معه من الحسابات؛ يمكن استرجاعها."
              : kind === "payment" || kind === "expense"
                ? "سيتغير المدفوع أو المتبقي والتقارير. يمكن استرجاع السجل من السلة."
                : "سيختفي من سجل النشاط، دون حذف الطلب أو العملية الأصلية.";
        if (!confirm(`نقل ${title} إلى سلة المحذوفات؟\n${warning}`)) return;
        setBusy(true);
        try {
          await props.mutate("trash", { kind, id });
          props.notify("تم النقل إلى سلة المحذوفات — يمكنك الاسترجاع منها");
          onDone?.();
        } catch (e) {
          props.notify((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? (
        <LoaderCircle size={16} className="spin" />
      ) : (
        <Trash2 size={16} />
      )}{" "}
      {children || "نقل للسلة"}
    </button>
  );
}
export default function RecycleBin(props: ViewProps) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [target, setTarget] = useState<TrashRecord | null>(null),
    [confirmation, setConfirmation] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [restoring, setRestoring] = useState("");
  if (!canRecycle(props.profile))
    return (
      <div className="info-banner">لا توجد صلاحية لعرض سلة المحذوفات.</div>
    );
  if (!props.data.trash)
    return (
      <div role="alert" className="form-error">
        سلة المحذوفات تحتاج تحديث قاعدة البيانات 009. لم يتم حذف أي سجلات.
      </div>
    );
  const rows = props.data.trash.filter(
    (r) =>
      (filter === "all" || r.kind === filter) &&
      `${r.title} ${r.deletedBy}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="recycle-bin">
      <div className="info-banner">
        <ShieldCheck size={22} />
        <p>
          السجلات في السلة لا تظهر في الحسابات والتقارير. استرجاع العميل أو
          الطلب يعيد سجلاته التابعة، باستثناء ما نُقل للسلة بشكل مستقل. لا يوجد
          حذف تلقائي. الحذف النهائي لإدارة النظام فقط.
        </p>
      </div>
      <div className="panel">
        <div className="list-toolbar">
          <label className="search-field">
            <Search size={18} />
            <input
              aria-label="البحث في سلة المحذوفات"
              placeholder="ابحثي بالاسم أو رقم الطلب…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            aria-label="نوع المحذوفات"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">كل السجلات ({props.data.trash.length})</option>
            {(Object.keys(trashKindLabel) as TrashKind[])
              .filter((kind) => canRecycle(props.profile, kind))
              .map((kind) => (
                <option key={kind} value={kind}>
                  {trashKindLabel[kind]}
                </option>
              ))}
          </select>
        </div>
        <div className="trash-list">
          {rows.map((row) => (
            <article className="trash-card" key={`${row.kind}-${row.id}`}>
              <div className="trash-card-main">
                <span className="trash-type">{trashKindLabel[row.kind]}</span>
                <h3>{row.title}</h3>
                <p>
                  نُقل للسلة {dateLabel(row.deletedAt)} · بواسطة {row.deletedBy}
                </p>
                {row.amount !== null && row.currency && (
                  <strong>
                    {money(row.amount)} {currencyLabel[row.currency]}
                  </strong>
                )}
                {(row.kind === "order" || row.kind === "customer") && (
                  <p>
                    مرتبط به:{" "}
                    {row.kind === "customer" ? `${row.orderCount} طلب · ` : ""}
                    {row.paymentCount} دفعة. الحذف النهائي يشملها أيضاً.
                  </p>
                )}
                {row.blockedReason && (
                  <p className="trash-blocked">{row.blockedReason}</p>
                )}
              </div>
              <div className="trash-card-actions">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!!restoring || !!row.blockedReason}
                  onClick={async () => {
                    setRestoring(`${row.kind}-${row.id}`);
                    try {
                      await props.mutate("restore", {
                        kind: row.kind,
                        id: row.id,
                      });
                      props.notify("تم استرجاع السجل وتحديث الحسابات");
                    } catch (e) {
                      props.notify((e as Error).message);
                    } finally {
                      setRestoring("");
                    }
                  }}
                >
                  {restoring === `${row.kind}-${row.id}` ? (
                    <LoaderCircle size={17} className="spin" />
                  ) : (
                    <ArchiveRestore size={17} />
                  )}
                  استرجاع
                </button>
                {props.profile.role === "admin" && (
                  <button
                    type="button"
                    className="btn secondary danger-text"
                    disabled={!!restoring}
                    onClick={() => {
                      setTarget(row);
                      setConfirmation("");
                      setError("");
                    }}
                  >
                    <Trash2 size={17} />
                    حذف نهائي
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
        {!rows.length && (
          <Empty
            title={
              props.data.trash.length
                ? "لا توجد سجلات مطابقة"
                : "سلة المحذوفات فارغة"
            }
            text="كل سجل تنقلينه للسلة سيظهر هنا مع خيار الاسترجاع."
          />
        )}
      </div>
      {target && (
        <Modal
          title="تأكيد الحذف النهائي"
          onClose={() => {
            if (!busy) setTarget(null);
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || confirmation !== "حذف نهائي") return;
              setBusy(true);
              setError("");
              try {
                await props.mutate("purge", {
                  id: target.id,
                  kind: target.kind,
                  confirmation,
                });
                setTarget(null);
                props.notify("تم الحذف النهائي من النظام");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="purge-warning">
              سيُحذف <b>{target.title}</b> من النظام نهائياً، ولن يمكن استرجاعه من
              السلة.
              {(target.kind === "customer" || target.kind === "order") &&
                ` يشمل ${target.orderCount} طلب و${target.paymentCount} دفعة مرتبطة به.`}
            </p>
            <p className="form-note">
              نسخ البيانات السابقة والصور المؤرشفة في تليجرام لا تُمحى بهذه
              العملية.
            </p>
            <label>
              اكتبي «حذف نهائي» للتأكيد
              <input
                aria-label="عبارة تأكيد الحذف النهائي"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                autoComplete="off"
                maxLength={30}
                disabled={busy}
                required
              />
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button
                type="submit"
                className="btn primary danger-button"
                disabled={busy || confirmation !== "حذف نهائي"}
              >
                {busy ? "جارٍ الحذف…" : "حذف نهائي"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setTarget(null)}
              >
                إلغاء
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
