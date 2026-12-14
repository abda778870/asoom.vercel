"use client";
import { canManageWork } from "@/lib/domain";
import { useState } from "react";
import {
  ArrowUpLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  PackageCheck,
  Plus,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Truck,
  Wallet,
} from "lucide-react";
import {
  businessDayStart,
  currencyLabel,
  dateLabel,
  money,
  totals,
} from "@/lib/domain";
import { ViewProps } from "./sales-app";
import { CurrencySelect, Empty, SectionHead, ViewAll } from "./ui";
import { OrderTable } from "./views";
import { BRAND_MARK } from "@/lib/brand";
export default function Dashboard(props: ViewProps) {
  const { data, currency, setCurrency, profile, navigate, open } = props;
  const [period, setPeriod] = useState("month"),
    [hover, setHover] = useState<number | null>(null);
  const days = period === "week" ? 7 : 30;
  const since = businessDayStart(days - 1);
  const stats = totals(data, currency, since);
  const relevant = data.orders.filter(
    (o) =>
      o.currency === currency &&
      o.status !== "cancelled" &&
      new Date(o.createdAt).getTime() >= since,
  );
  const chart = Array.from({ length: 7 }, (_, i) => {
    const start = since + Math.floor((i * days) / 7) * 86400000;
    const end = since + Math.floor(((i + 1) * days) / 7) * 86400000 - 1;
    return {
      label: dateLabel(new Date(end).toISOString()),
      sales: relevant
        .filter(
          (o) =>
            new Date(o.createdAt).getTime() >= start &&
            new Date(o.createdAt).getTime() <= end,
        )
        .reduce((s, o) => s + o.total, 0),
      paid: data.payments
        .filter((p) => {
          const o = relevant.find((o) => o.id === p.orderId);
          return (
            o &&
            new Date(p.createdAt).getTime() >= start &&
            new Date(p.createdAt).getTime() <= end
          );
        })
        .reduce((s, p) => s + p.amount, 0),
    };
  });
  const max = Math.max(
    ...chart.map((c) => c.sales),
    ...chart.map((c) => c.paid),
    100,
  );
  const scale = Math.ceil(max / 1000) * 1000 || 100;
  const points = (key: "sales" | "paid") =>
    chart.map((v, i) => [42 + i * 94, 178 - (v[key] / scale) * 148]);
  const smooth = (pts: number[][]) =>
    pts
      .map((p, i) =>
        i === 0
          ? `M${p[0]},${p[1]}`
          : `C${pts[i - 1][0] + 47},${pts[i - 1][1]} ${p[0] - 47},${p[1]} ${p[0]},${p[1]}`,
      )
      .join(" ");
  const salesPath = smooth(points("sales")),
    paidPath = smooth(points("paid"));
  const counts = {
    completed: relevant.filter((o) => o.status === "completed").length,
    shipping: relevant.filter((o) => o.status === "shipping").length,
    pending: relevant.filter((o) => o.status === "pending").length,
  };
  const total = Object.values(counts).reduce((s, v) => s + v, 0);
  let offset = 0;
  const segments = [
    {
      key: "completed",
      label: "مكتمل",
      color: "#9673a7",
      value: counts.completed,
    },
    {
      key: "shipping",
      label: "في الشحن",
      color: "#88b1bf",
      value: counts.shipping,
    },
    {
      key: "pending",
      label: "قيد التجهيز",
      color: "#d4ac75",
      value: counts.pending,
    },
  ];
  return (
    <>
      <section className="welcome-banner">
        <div className="banner-content">
          <span className="banner-tag">
            <Sparkles size={13} />
            {currencyLabel[currency]} · آخر {days} يومًا
          </span>
          <h2>
            {total
              ? `طلبات الفترة · ${total}`
              : "لا توجد طلبات نشطة أو مكتملة في الفترة"}
          </h2>
          <p>
            قيد التجهيز {counts.pending} · في الشحن {counts.shipping} · مكتملة{" "}
            {counts.completed}
          </p>
          <button onClick={() => navigate("orders")}>
            عرض كل الطلبات <ArrowUpLeft size={16} />
          </button>
        </div>
        <div className="banner-art brand-hero-art" aria-hidden="true">
          <span className="hero-orbit" />
          <img src={BRAND_MARK} alt="" width={220} height={220} />
          <span className="hero-brand-caption" dir="ltr">
            INFINITE WORLDS
          </span>
        </div>
      </section>
      <section
        className="quick-panel quick-start"
        aria-label="الاختصارات السريعة"
      >
        <div className="quick-title">
          <span>
            <Sparkles size={19} />
          </span>
          <div>
            <h3>ماذا تريدين إنجازه؟</h3>
            <p>ابدئي مباشرة، بضغطة واحدة</p>
          </div>
        </div>
        <div className="quick-grid">
          {[
            { type: "order", label: "طلب جديد", icon: ShoppingBag },
            { type: "customer", label: "إضافة عميل", icon: Plus },
            { type: "payment", label: "تسجيل دفعة", icon: Wallet },
            { type: "expense", label: "تسجيل مصروف", icon: CircleDollarSign },
          ]
            .filter(
              (x) =>
                canManageWork(profile) ||
                (x.type === "expense"
                  ? false
                  : x.type === "payment"
                    ? profile.permissions.payment
                    : profile.permissions.add),
            )
            .map((item) => (
              <button
                key={item.type}
                onClick={() =>
                  open({
                    type: item.type as
                      "order" | "customer" | "payment" | "expense",
                  })
                }
              >
                <item.icon size={20} />
                <span>{item.label}</span>
                <ArrowUpLeft size={14} />
              </button>
            ))}
        </div>
      </section>
      <div className="overview-toolbar">
        <div>
          <h2>
            نظرة على أعمالك{" "}
            <span aria-hidden="true">
              <Sparkles size={16} />
            </span>
          </h2>
          <p>أرقام واضحة، لقرارات أكثر ثقة</p>
        </div>
        <div className="overview-filters">
          <CurrencySelect value={currency} onChange={setCurrency} />
          <div className="select-icon">
            <CalendarDays size={15} />
            <select
              aria-label="الفترة الزمنية"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              <option value="month">آخر 30 يوماً</option>
              <option value="week">آخر 7 أيام</option>
            </select>
            <ChevronDown size={13} />
          </div>
        </div>
      </div>
      <div className="stats-grid">
        {[
          {
            label: "إجمالي المبيعات",
            value: money(stats.sales),
            icon: Wallet,
            tone: "purple",
            note: `${stats.count} طلب خلال الفترة`,
          },
          {
            label: "المبالغ المستحقة",
            value: money(stats.due),
            icon: Clock3,
            tone: "orange",
            note: `${relevant.filter((o) => o.total > data.payments.filter((p) => p.orderId === o.id).reduce((s, p) => s + p.amount, 0)).length} طلبات بانتظار السداد`,
          },
          {
            label: "صافي الربح",
            value:
              canManageWork(profile) || profile.permissions.profit
                ? money(stats.profit)
                : "••••",
            icon: TrendingUp,
            tone: "green",
            note: stats.unknownCosts
              ? `بدون ${stats.unknownCosts} طلبات غير محددة التكلفة`
              : "بعد خصم التكاليف والمصاريف",
          },
          {
            label: "إجمالي الطلبات",
            value: String(stats.count).padStart(2, "0"),
            icon: ShoppingBag,
            tone: "blue",
            note: `${counts.completed} طلبات مكتملة`,
          },
        ].map((card, i) => (
          <article key={card.label} className={`stat-card ${card.tone}`}>
            <div className="stat-top">
              <span>{card.label}</span>
              <div className="stat-icon">
                <card.icon size={21} strokeWidth={1.7} />
              </div>
            </div>
            <div className="stat-value">
              {card.value}
              {i !== 3 && <small>{currencyLabel[currency]}</small>}
            </div>
            <div className="stat-bottom">
              <span>
                {i === 1 && <Clock3 size={12} />} {card.note}
              </span>
            </div>
          </article>
        ))}
      </div>
      <div className="charts-grid">
        <section className="panel sales-chart">
          <SectionHead
            title="المبيعات والتحصيل"
            sub="كل رقم يحكي خطوة من نجاحك"
            action={
              <div className="chart-legend">
                <span>
                  <i className="purple-dot" />
                  المبيعات
                </span>
                <span>
                  <i className="blue-dot" />
                  المحصّل
                </span>
              </div>
            }
          />
          <div className="chart-top-line">
            <strong>
              {money(stats.sales)} <small>{currencyLabel[currency]}</small>
            </strong>
            <span>إجمالي الفترة المحددة</span>
          </div>
          {relevant.length === 0 ? (
            <Empty
              title="بانتظار أول طلب"
              text="ستظهر المبيعات والتحصيل هنا بعد إضافة طلباتك."
            />
          ) : (
            <div className="chart-wrapper" dir="ltr">
              <svg
                viewBox="0 0 648 216"
                role="img"
                aria-label="رسم المبيعات والتحصيل خلال الفترة"
              >
                <defs>
                  <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                    <stop stopColor="#9f83e7" stopOpacity=".2" />
                    <stop offset="1" stopColor="#9f83e7" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                  <g key={v}>
                    <line
                      x1="42"
                      x2="622"
                      y1={178 - v * 148}
                      y2={178 - v * 148}
                      stroke="#eeedf5"
                      strokeDasharray="4 5"
                    />
                    <text
                      x="29"
                      y={182 - v * 148}
                      textAnchor="end"
                      fill="#aaa7ba"
                      fontSize="10"
                    >
                      {scale * v >= 1000
                        ? `${money((scale * v) / 1000)}k`
                        : money(scale * v)}
                    </text>
                  </g>
                ))}
                <path d={`${salesPath} L606,178 L42,178 Z`} fill="url(#area)" />
                <path
                  d={salesPath}
                  fill="none"
                  stroke="#9875aa"
                  strokeWidth="2.7"
                />
                <path
                  d={paidPath}
                  fill="none"
                  stroke="#8bb6c3"
                  strokeWidth="2.5"
                  strokeDasharray="5 4"
                />
                {chart.map((v, i) => (
                  <g
                    key={i}
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => setHover(i)}
                    tabIndex={0}
                    role="img"
                    aria-label={`${v.label}: مبيعات ${v.sales}، محصل ${v.paid}`}
                  >
                    <rect
                      x={20 + i * 94}
                      y="10"
                      width="70"
                      height="175"
                      fill="transparent"
                    />
                    <text
                      x={42 + i * 94}
                      y="207"
                      textAnchor="middle"
                      fill="#a6a2b6"
                      fontSize="10"
                    >
                      {v.label}
                    </text>
                    {hover === i && (
                      <>
                        <line
                          x1={42 + i * 94}
                          x2={42 + i * 94}
                          y1="20"
                          y2="178"
                          stroke="#b5a0de"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={42 + i * 94}
                          cy={points("sales")[i][1]}
                          r="5"
                          fill="#9272da"
                          stroke="#fff"
                          strokeWidth="3"
                        />
                      </>
                    )}
                  </g>
                ))}
              </svg>
              {hover !== null && (
                <div className="chart-tooltip">
                  {chart[hover].label} · {money(chart[hover].sales)}{" "}
                  {currencyLabel[currency]}
                </div>
              )}
            </div>
          )}
        </section>
        <section className="panel status-chart">
          <SectionHead
            title="حالة الطلبات"
            sub="من أول طلب… حتى آخر تسليم"
            action={
              <span className="mini-icon">
                <PackageCheck size={18} />
              </span>
            }
          />
          <div className="donut">
            <svg viewBox="0 0 180 180">
              <circle
                cx="90"
                cy="90"
                r="67"
                fill="none"
                stroke="#f2f0f8"
                strokeWidth="20"
              />
              {segments
                .filter((s) => s.value > 0)
                .map((s) => {
                  const len = total ? (s.value / total) * 420.97 : 0;
                  const off = offset;
                  offset += len;
                  return (
                    <circle
                      key={s.key}
                      cx="90"
                      cy="90"
                      r="67"
                      fill="none"
                      stroke={s.color}
                      strokeWidth="20"
                      strokeDasharray={`${Math.max(0, len - 5)} ${420.97 - Math.max(0, len - 5)}`}
                      strokeDashoffset={-off}
                      transform="rotate(-90 90 90)"
                      strokeLinecap="round"
                    />
                  );
                })}
            </svg>
            <div>
              <strong>{total}</strong>
              <span>إجمالي الطلبات</span>
            </div>
          </div>
          <div className="status-legend">
            {segments.map((s) => (
              <div key={s.key}>
                <span>
                  <i style={{ background: s.color }} />
                  {s.label}
                </span>
                <strong>
                  {s.value}
                  <small>
                    {total ? Math.round((s.value / total) * 100) : 0}%
                  </small>
                </strong>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="panel recent-orders">
        <SectionHead
          title="أحدث الطلبات"
          sub="كل طلب جديد، بداية حكاية جميلة"
          action={<ViewAll onClick={() => navigate("orders")} />}
        />
        <OrderTable {...props} orders={data.orders.slice(0, 5)} compact />
      </section>
      <div className="dashboard-bottom">
        <section className="panel activity-panel">
          <SectionHead
            title="آخر النشاطات"
            action={<ViewAll onClick={() => navigate("activity")} />}
          />
          {data.activities.length === 0 && (
            <Empty
              title="لا توجد نشاطات بعد"
              text="يظهر هنا سجل العمليات التي تنفذها أنت وفريقك."
            />
          )}
          {data.activities.slice(0, 3).map((a, i) => (
            <div key={a.id} className="activity-item">
              <span className={`activity-icon ${a.kind}`}>
                {a.kind === "payment" ? (
                  <Wallet size={17} />
                ) : a.kind === "order" ? (
                  <ShoppingBag size={17} />
                ) : (
                  <Truck size={17} />
                )}
              </span>
              <div>
                <p>
                  <b>{a.user}</b> {a.text}
                </p>
                <small>
                  {dateLabel(a.createdAt)} ·{" "}
                  {new Intl.DateTimeFormat("ar", {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: "Asia/Aden",
                  }).format(new Date(a.createdAt))}
                </small>
              </div>
              <span className="activity-dot" />
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
