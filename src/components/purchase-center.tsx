"use client";
import { normalizeOrderSearch } from "@/lib/order-query";
import { useCallback, useEffect, useState, useRef } from "react";
import type { AppData } from "@/lib/domain";
import { smartApi } from "@/lib/intake/admin-api";
import ProductPhoto from "./product-photo";
import CopyShare from "./copy-share";
import type {
  PurchaseVariant,
  PurchaseOwner,
} from "@/lib/operations/purchase-overview";
type Basket = {
  id: string;
  signature: string;
  status: "ready" | "held" | "added";
  version: number;
  canConfirm: boolean;
  canRelease: boolean;
  at?: string;
  lines: string[];
  count: number;
};
export default function PurchaseCenter({
  production,
  data,
  onSelect,
  query,
  setQuery,
  filter,
  setFilter,
}: {
  query: string;
  setQuery: (value: string) => void;
  filter: string;
  setFilter: (value: string) => void;
  production: boolean;
  data: AppData;
  onSelect: (id: string) => void;
}) {
  const [baskets, setBaskets] = useState<Basket[]>([]);
  const [groups, setGroups] = useState<PurchaseVariant[]>([]);
  const [message, setMessage] = useState(""),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false);
  const sequence = useRef(0),
    version = useRef(0),
    lock = useRef(false);
  const load = useCallback(async () => {
    const id = ++sequence.current;
    setLoading(true);
    try {
      const list = await smartApi<{
        groups: PurchaseVariant[];
        cartVersion?: number;
        sharedBaskets?: Basket[];
      }>(production, "purchase-overview");
      if (id !== sequence.current) return;
      version.current = list.cartVersion ?? 0;
      setGroups(list.groups);
      setBaskets(list.sharedBaskets || []);
      setMessage("");
    } catch {
      if (id === sequence.current) {
        setGroups([]);
        setBaskets([]);
        setMessage("تعذر عرض القائمة. حاولي التحديث.");
      }
    } finally {
      if (id === sequence.current) setLoading(false);
    }
  }, [production]);
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [data, load]);
  useEffect(() => {
    function refresh() {
      if (!document.hidden && !lock.current) void load();
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  async function changeBasket(
    b: Basket,
    action: "open" | "confirm" | "release",
  ) {
    if (lock.current || loading) return;
    if (
      action !== "open" &&
      !window.confirm(
        action === "confirm"
          ? "تأكدتِ من إضافة جميع القطع بالكميات الصحيحة؟ سيُغلق رابط السلة على كل الأجهزة."
          : "تأكدتِ من عدم إضافة أي قطعة وأغلقتِ رابط شي إن؟ ستتاح السلة مجددًا للجميع.",
      )
    )
      return;
    lock.current = true;
    setSaving(true);
    const tab = action === "open" ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const r = await smartApi<{ url?: string }>(
        production,
        "purchase-basket",
        "POST",
        {
          id: b.id,
          version: b.version,
          signature: b.signature,
          action,
          operationId: crypto.randomUUID(),
        },
      );
      if (action === "open") {
        if (!r.url) throw Error();
        if (tab && !tab.closed) tab.location.replace(r.url);
        else window.location.assign(r.url);
      }
      await load();
    } catch {
      tab?.close();
      await load();
      setMessage(
        "تغيّرت حالة السلة أو تعذّر التأكيد. راجعي حالتها قبل المتابعة.",
      );
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  async function mark(
    o: PurchaseOwner,
    status: NonNullable<PurchaseOwner["cartStatus"]>,
  ) {
    if (lock.current || loading || !o.ticket) return;
    lock.current = true;
    setSaving(true);
    setMessage("");
    try {
      const result = await smartApi<{ confirmed: boolean; version: number }>(
        production,
        "purchase-journey",
        "POST",
        {
          ticket: o.ticket,
          status,
          version: version.current,
          operationId: crypto.randomUUID(),
        },
      );
      if (!result.confirmed) throw Error();
      await load();
    } catch {
      await load();
      setMessage("تعذر تأكيد التغيير. راجعي حالة المنتج قبل المحاولة مجددًا.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  const orders = new Map(data.orders.map((o) => [o.id, o]));
  const ready = groups.flatMap((g) => g.owners.filter((o) => o.eligible));
  const sum = (owners: PurchaseOwner[]) =>
    owners.reduce((n, o) => n + o.quantity - o.purchased, 0);
  const added = sum(ready.filter((o) => o.cartStatus === "added"));
  const term = normalizeOrderSearch(query);
  const visible = groups
    .map((g) => ({
      ...g,
      owners: g.owners.filter(
        (o) =>
          (filter === "all" ||
            (o.eligible &&
              (filter === "eligible" || o.cartStatus === filter))) &&
          normalizeOrderSearch(
            [
              g.name,
              g.sku,
              g.size,
              g.color,
              o.customerName,
              o.orderNumber,
            ].join(" "),
          ).includes(term),
      ),
    }))
    .filter((g) => g.owners.length);
  return (
    <section className="panel bag-board" aria-label="تجميع المنتجات للشراء">
      <header>
        <h2>سلة شي إن</h2>
        <button
          className="btn secondary"
          disabled={saving || loading}
          onClick={() => void load()}
        >
          تحديث القائمة
        </button>
      </header>
      <p>
        افتحي المنتجات بنفس حساب شي إن، ثم حدّدي ما أضفتِه. الحفظ هنا للمتابعة
        فقط.
      </p>
      {ready.some((o) => o.ticket) && (
        <div className="bag-progress">
          <strong>
            في السلة {added} من {sum(ready)} قطعة
          </strong>
          <progress value={added} max={sum(ready) || 1} />
          <small>حسب تأكيدك · محفوظ في حسابك</small>
        </div>
      )}
      <div className="bag-controls">
        <input
          aria-label="بحث في الشراء"
          placeholder="منتج، عميلة، مقاس أو رقم طلب"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          type="search"
        />
        <select
          aria-label="عرض المنتجات"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="eligible">المدفوعة</option>
          {(ready.some((o) => o.ticket) ||
            !["eligible", "all"].includes(filter)) && (
            <>
              <option value="pending">بانتظار الإضافة</option>
              <option value="added">في السلة</option>
              <option value="unavailable">غير متوفر</option>
            </>
          )}
          <option value="all">الكل مع المعلّق</option>
        </select>
      </div>
      {(message || saving || loading) && (
        <p role="status">
          {message || (saving ? "جارٍ الحفظ…" : "جارٍ التحديث…")}
        </p>
      )}
      {!message && !loading && !visible.length && (
        <p>
          {query || filter !== "eligible"
            ? "لا توجد نتائج. غيّري البحث أو العرض."
            : "ستظهر المنتجات هنا بعد اعتماد الفاتورة واكتمال الدفع."}
        </p>
      )}
      {!loading &&
        baskets.map((b, i) => {
          const ids = new Set(b.lines);
          if (
            !visible.some((g) =>
              g.owners.some((o) => o.ticket && ids.has(o.ticket)),
            )
          )
            return null;
          const rows = groups.flatMap((g) =>
            g.owners
              .filter((o) => o.ticket && ids.has(o.ticket))
              .map((o) => ({ o, g })),
          );
          return (
            <article className="shared-basket" key={b.id}>
              <strong>
                سلة{" "}
                {[...new Set(rows.map(({ o }) => o.customerName))].join("، ")} (
                {i + 1}) · {b.count} قطعة
              </strong>
              <details>
                <summary>المقاسات والألوان والكميات</summary>
                {rows.map(({ o, g }) => (
                  <p key={o.ticket}>
                    {o.customerName} · #{o.orderNumber} · {g.name} ·{" "}
                    {g.size || "راجعي المقاس"} · {g.color || "راجعي اللون"} ×{" "}
                    {o.quantity}
                  </p>
                ))}
              </details>
              {b.status === "ready" ? (
                <>
                  <small>
                    بعد الفتح اختاري «إضافة الكل» في شي إن، ثم عودي للتأكيد.
                  </small>
                  <button
                    className="btn primary"
                    disabled={saving}
                    onClick={() => void changeBasket(b, "open")}
                  >
                    فتح السلة المشتركة
                  </button>
                </>
              ) : b.status === "added" ? (
                <strong>
                  تم تأكيد الإضافة إلى شي إن ·{" "}
                  {b.at && new Date(b.at).toLocaleString("ar")}
                </strong>
              ) : (
                <>
                  <strong>قيد المتابعة · محجوزة على جميع الأجهزة</strong>
                  {b.canConfirm && (
                    <button
                      className="btn primary"
                      disabled={saving}
                      onClick={() => void changeBasket(b, "confirm")}
                    >
                      تأكيد إضافة الكل
                    </button>
                  )}
                  {b.canRelease && (
                    <button
                      className="btn secondary"
                      disabled={saving}
                      onClick={() => void changeBasket(b, "release")}
                    >
                      لم تتم الإضافة · تحرير السلة
                    </button>
                  )}
                </>
              )}
            </article>
          );
        })}
      <div className="bag-groups">
        {visible.map((g) => {
          const eligible = g.owners.filter((o) => o.eligible);
          const left = sum(
            eligible.filter((o) => !o.cartStatus || o.cartStatus === "pending"),
          );
          const photo = (o: PurchaseOwner) => {
            const order = orders.get(o.orderId);
            return (
              order?.items?.[o.itemIndex]?.imageUrl ||
              (!o.itemIndex ? order?.image : undefined)
            );
          };
          const image = g.owners.map(photo).find(Boolean);
          return (
            <article className="bag-product" key={g.key}>
              <div className="bag-description">
                <ProductPhoto src={image} name={g.name} large />
                <div>
                  <h3>{g.name}</h3>
                  <p>
                    المقاس <bdi>{g.size || "غير محدد"}</bdi> · اللون{" "}
                    <bdi>{g.color || "غير محدد"}</bdi>
                  </p>
                  {g.sku && (
                    <small>
                      الكود <bdi>{g.sku}</bdi>
                    </small>
                  )}
                  <strong>
                    {eligible.length > 0
                      ? "المطلوب " + sum(eligible) + " · للإضافة " + left
                      : "معلّق"}
                  </strong>
                </div>
              </div>
              {eligible.some((o) => !o.basket) && (
                <div className="bag-links">
                  {g.url ? (
                    <>
                      <a
                        className="btn primary"
                        target="_blank"
                        rel="noopener noreferrer"
                        href={g.url}
                      >
                        فتح المنتج
                      </a>
                      <CopyShare text={g.url} label="نسخ رابط المنتج" />
                    </>
                  ) : (
                    <>
                      <small>ابحثي في شي إن بالاسم أو الصورة</small>
                      <CopyShare label="نسخ للبحث" text={g.sku || g.name} />
                    </>
                  )}
                </div>
              )}
              {g.owners.map((o) => (
                <section className="bag-share" key={o.orderId + ":" + o.lineId}>
                  <div className="bag-owner">
                    <strong>
                      {o.customerName} · <bdi>#AS-{o.orderNumber}</bdi>
                    </strong>
                    <span>{o.quantity - o.purchased} قطعة</span>
                  </div>
                  {o.blockedReason && <p>{o.blockedReason}</p>}
                  {o.pendingPurchase > 0 && (
                    <p>محجوز ينتظر الشراء: {o.pendingPurchase}</p>
                  )}
                  {o.eligible && o.ticket && !o.basket && (
                    <label className="bag-mark">
                      حالة السلة
                      <select
                        aria-label={
                          "حالة السلة " + o.customerName + " " + g.name
                        }
                        disabled={saving || loading}
                        value={o.cartStatus}
                        onChange={(e) =>
                          void mark(
                            o,
                            e.target.value as NonNullable<
                              PurchaseOwner["cartStatus"]
                            >,
                          )
                        }
                      >
                        <option value="pending">بانتظار الإضافة</option>
                        <option value="added">أضفتها للسلة</option>
                        <option value="unavailable">غير متوفر</option>
                      </select>
                    </label>
                  )}
                  <details>
                    <summary>تفاصيل الحصة</summary>
                    {photo(o) && photo(o) !== image && (
                      <ProductPhoto src={photo(o)} name={g.name} large />
                    )}
                    <p>
                      المشترى {o.purchased} · المتاح للحجز {o.available}
                    </p>
                    <p>الصافي {o.approvedSaleNet}</p>
                    <p>السعر المرجعي {o.referencePrice}</p>
                    {o.reference.length > 0 && (
                      <p>طلبات المورد {o.reference.join("، ")}</p>
                    )}
                  </details>
                  <button
                    className="back-link"
                    disabled={saving}
                    onClick={() => onSelect(o.orderId)}
                  >
                    متابعة حصة العميلة
                  </button>
                </section>
              ))}
            </article>
          );
        })}
      </div>
    </section>
  );
}
