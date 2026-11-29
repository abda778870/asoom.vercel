"use client";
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
      color: "#7155dc",
      value: counts.completed,
    },
    {
      key: "shipping",
      label: "في الشحن",
      color: "#43a2da",
      value: counts.shipping,
    },
    {
      key: "pending",
      label: "قيد التجهيز",
      color: "#f1ad50",
      value: counts.pending,
    },
  ];
  return (
    <>
      <section className="welcome-banner">
        <div className="banner-content">
          <span className="banner-tag">
            <Sparkles size={13} />
            تفاصيل أقل تعقيداً، نجاح أكثر
          </span>
          <h2>شغفك بالتجارة… يستحق نظاماً يشبهك.</h2>
          <p>طلباتك، عملاؤك، وأرباحك. كل شيء منظّم، وكل خطوة محسوبة.</p>
          <button onClick={() => navigate("orders")}>
            تابعي طلباتك اليوم <ArrowUpLeft size={16} />
          </button>
        </div>
        <div className="banner-art" aria-hidden="true">
          <svg viewBox="0 0 340 190">
            <defs>
              <linearGradient id="bag" x1="0" y1="0" x2="1" y2="1">
                <stop stopColor="#d1b8f5" />
                <stop offset="1" stopColor="#a38bdc" />
              </linearGradient>
              <linearGradient id="card" x2="0" y2="1">
                <stop stopColor="#fff" />
                <stop offset="1" stopColor="#f3edff" />
              </linearGradient>
              <filter id="shadow">
                <feDropShadow
                  dx="0"
                  dy="7"
                  stdDeviation="7"
                  floodColor="#7a5eb5"
                  floodOpacity=".13"
                />
              </filter>
            </defs>
            <ellipse
              cx="174"
              cy="172"
              rx="117"
              ry="10"
              fill="#b0a0d5"
              opacity=".13"
            />
            <circle cx="186" cy="94" r="83" fill="#fff" opacity=".3" />
            <g transform="rotate(-11 132 110)" filter="url(#shadow)">
              <path d="M84 72h88l8 88H75z" fill="url(#bag)" />
              <path
                d="M107 79V58c0-27 43-27 43 0v21"
                fill="none"
                stroke="#8868b8"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <path
                d="m114 119 12 12 24-29"
                fill="none"
                stroke="white"
                strokeWidth="6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
            <g transform="rotate(11 225 109)" filter="url(#shadow)">
              <rect
                x="176"
                y="60"
                width="95"
                height="105"
                rx="13"
                fill="url(#card)"
              />
              <rect
                x="191"
                y="76"
                width="25"
                height="25"
                rx="8"
                fill="#e9dffc"
              />
              <path
                d="m198 88 5 5 8-10"
                stroke="#9e83ce"
                fill="none"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <rect
                x="225"
                y="80"
                width="31"
                height="5"
                rx="2"
                fill="#b7a2d9"
              />
              <rect
                x="225"
                y="91"
                width="21"
                height="4"
                rx="2"
                fill="#ded2ee"
              />
              <rect
                x="191"
                y="114"
                width="64"
                height="5"
                rx="2"
                fill="#e2d8f1"
              />
              <rect
                x="191"
                y="126"
                width="45"
                height="5"
                rx="2"
                fill="#e2d8f1"
              />
              <rect
                x="191"
                y="143"
                width="35"
                height="8"
                rx="4"
                fill="#c3b0e6"
              />
            </g>
            <circle
              cx="268"
              cy="53"
              r="19"
              fill="white"
              filter="url(#shadow)"
            />
            <path
              d="m260 53 6 6 10-13"
              stroke="#9478d0"
              fill="none"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path d="m72 46 3-9 3 9 9 3-9 3-3 9-3-9-9-3z" fill="#b89bdc" />
            <path d="m290 124 2-7 2 7 7 2-7 2-2 7-2-7-7-2z" fill="#b89bdc" />
            <circle cx="218" cy="26" r="4" fill="#d0bae8" />
            <circle cx="53" cy="131" r="4" fill="#d0bae8" />
          </svg>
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
                profile.role === "admin" ||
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
              profile.role === "admin" || profile.permissions.profit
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
                  stroke="#7958dc"
                  strokeWidth="2.7"
                />
                <path
                  d={paidPath}
                  fill="none"
                  stroke="#49a8df"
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
