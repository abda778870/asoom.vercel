"use client";
import PasswordInput from "@/components/password-input";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Search,
  Plus,
  LayoutDashboard,
  ShoppingBag,
  Users,
  Wallet,
  Layers3,
  ChartNoAxesCombined,
  Settings,
  LogOut,
  ChevronDown,
  Sparkles,
  ArrowUpLeft,
  Menu,
  X,
  CircleHelp,
  Download,
  History,
  Hand,
  WifiOff,
} from "lucide-react";
import {
  AppData,
  Currency,
  emptyData,
  Order,
  Page,
  Profile,
} from "@/lib/domain";
import {
  loadLocalData,
  LOCAL_DATA_KEY,
  saveLocalData,
  localProfile,
} from "@/lib/local-data";
import { applyLocalCommand, Command } from "@/lib/operations";
import {
  api,
  isConfigured,
  isLocalMode,
  supabase,
  supabaseConfig,
} from "@/lib/supabase";
import { Brand, Avatar } from "./ui";
import { BRAND_NAME, BRAND_MARK } from "@/lib/brand";
import Dashboard from "./dashboard";
import {
  OrdersView,
  CustomersView,
  PaymentsView,
  BatchesView,
  ReportsView,
  ActivityView,
  SettingsView,
} from "./views";
import Forms from "./forms";
export type ModalState = {
  type:
    | "order"
    | "customer"
    | "payment"
    | "expense"
    | "invoice"
    | "staff"
    | "department"
    | "help";
  order?: Order;
  id?: string;
} | null;
export interface ViewProps {
  data: AppData;
  profile: Profile;
  currency: Currency;
  setCurrency: (c: Currency) => void;
  open: (m: NonNullable<ModalState>) => void;
  navigate: (p: Page) => void;
  mutate: (action: Command, payload: Record<string, unknown>) => Promise<void>;
  notify: (text: string) => void;
  search: string;
}
const navigation = [
  { id: "dashboard", label: "لوحة التحكم", icon: LayoutDashboard },
  { id: "orders", label: "الطلبات", icon: ShoppingBag },
  { id: "customers", label: "العملاء", icon: Users },
  { id: "payments", label: "المدفوعات", icon: Wallet },
  { id: "batches", label: "الدفعات والشحنات", icon: Layers3 },
  { id: "reports", label: "التقارير والإحصائيات", icon: ChartNoAxesCombined },
] as const;
const pageNames: Record<Page, string> = {
  dashboard: "لوحة التحكم",
  orders: "إدارة الطلبات",
  customers: "العملاء",
  payments: "المدفوعات والمصاريف",
  batches: "الدفعات والشحنات",
  reports: "التقارير والإحصائيات",
  activity: "سجل النشاط",
  settings: "الإعدادات",
};
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export default function SalesApp() {
  const [data, setData] = useState<AppData>(emptyData),
    [profile, setProfile] = useState<Profile>(localProfile),
    [page, setPage] = useState<Page>("dashboard"),
    [currency, setCurrency] = useState<Currency>("SAR"),
    [modal, setModal] = useState<ModalState>(null),
    [ready, setReady] = useState(false),
    [authed, setAuthed] = useState(!isConfigured),
    [search, setSearch] = useState(""),
    [toast, setToast] = useState(""),
    [notifications, setNotifications] = useState(false),
    [mobileMenu, setMobileMenu] = useState(false),
    [clock, setClock] = useState<Date | null>(null),
    [offline, setOffline] = useState(false),
    [install, setInstall] = useState<InstallPrompt | null>(null),
    [authError, setAuthError] = useState(""),
    [localError, setLocalError] = useState(false),
    [busy, setBusy] = useState(false);
  const closeModal = useCallback(() => setModal(null), []);
  const dataRef = useRef(data);
  dataRef.current = data;
  const notify = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4200);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const load = useCallback(async () => {
    const result = await api<{ data: AppData; profile: Profile }>("load");
    const currentSession = (await supabase!.auth.getSession()).data.session;
    if (!currentSession || currentSession.user.id !== result.profile.id) return;
    setData(result.data);
    setProfile(result.profile);
    setAuthed(true);
  }, []);
  useEffect(() => {
    let alive = true;
    const init = async () => {
      if (isConfigured) {
        try {
          const session = (await supabase!.auth.getSession()).data.session;
          if (session) await load();
        } catch (e) {
          setAuthError((e as Error).message);
        }
      } else if (isLocalMode) {
        try {
          setData(loadLocalData(localStorage));
        } catch {
          // Never replace unreadable owner records with an empty workspace.
          setLocalError(true);
        }
      }
      if (alive) setReady(true);
    };
    init();
    setClock(new Date());
    const interval = setInterval(() => setClock(new Date()), 1000);
    const onOnline = () => setOffline(!navigator.onLine);
    onOnline();
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOnline);
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstall(e as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production")
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      alive = false;
      clearInterval(interval);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOnline);
      window.removeEventListener("beforeinstallprompt", onInstall);
    };
  }, [load]);
  useEffect(() => {
    if (!isConfigured || !ready || !authed) return;
    const refresh = () => {
      if (document.visibilityState === "visible" && navigator.onLine)
        load().catch(() => {});
    };
    const interval = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    const { data: listener } = supabase!.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setAuthed(false);
        setData(emptyData);
      }
    });
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      listener.subscription.unsubscribe();
    };
  }, [ready, authed, load]);
  const mutate = async (action: Command, payload: Record<string, unknown>) => {
    if (isConfigured) {
      if (!navigator.onLine)
        throw new Error("تحتاج هذه العملية اتصالاً بالإنترنت");
      await api(action, payload);
      await load();
    } else {
      if (!isLocalMode || localError)
        throw new Error("تعذر فتح مساحة العمل بأمان");
      const next = applyLocalCommand(dataRef.current, action, payload, profile);
      saveLocalData(localStorage, next);
      dataRef.current = next;
      setData(next);
    }
  };
  const navigate = (p: Page) => {
    setPage(p);
    setSearch("");
    setMobileMenu(false);
    setNotifications(false);
  };
  const props: ViewProps = {
    data,
    profile,
    currency,
    setCurrency,
    open: setModal,
    navigate,
    mutate,
    notify,
    search,
  };
  const login = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setAuthError("");
    const f = new FormData(e.currentTarget);
    try {
      const login = String(f.get("login")).trim();
      const password = String(f.get("password"));
      if (login.includes("@")) {
        const { error } = await supabase!.auth.signInWithPassword({
          email: login,
          password,
        });
        if (error) throw error;
      } else {
        const res = await fetch("/api/auth/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: login, password }),
        });
        const result = await res.json();
        if (!res.ok) throw new Error(result.error);
        await supabase!.auth.setSession(result.session);
      }
      await load();
    } catch {
      setAuthError("تعذر تسجيل الدخول. راجعي البيانات وتفعيل الحساب.");
    } finally {
      setBusy(false);
    }
  };
  const resetPassword = async () => {
    const email = prompt("أدخلي البريد الإلكتروني لحساب الأدمن");
    if (!email) return;
    const { error } = await supabase!.auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/reset-password`,
    });
    notify(
      error
        ? "تعذر إرسال رابط الاستعادة"
        : "إذا كان البريد مسجلاً سيصلك رابط استعادة كلمة المرور",
    );
  };
  if (supabaseConfig.error || localError)
    return (
      <div
        className="auth-screen"
        style={{ display: "grid", gridTemplateColumns: "1fr" }}
      >
        <div className="auth-card">
          <Brand />
          <h1>
            {localError
              ? "تعذر قراءة البيانات المحفوظة"
              : "راجعي إعدادات الربط"}
          </h1>
          <p role="alert">
            {supabaseConfig.error ||
              "لم نغيّر أو نحذف بياناتك. لا تمسحي بيانات المتصفح؛ نزّلي نسخة من الحفظ الموجود قبل طلب المساعدة."}
          </p>
          {localError && (
            <button
              className="btn secondary"
              onClick={() => {
                try {
                  const raw = localStorage.getItem(LOCAL_DATA_KEY);
                  if (raw === null) throw new Error("missing");
                  const url = URL.createObjectURL(
                    new Blob([raw], { type: "application/json" }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "asoom-local-recovery.json";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch {
                  setAuthError(
                    "تعذر تنزيل النسخة. تأكدي أن المتصفح يسمح بالوصول إلى تخزين الموقع.",
                  );
                }
              }}
            >
              تنزيل نسخة للاستعادة
            </button>
          )}
          {authError && <p role="status">{authError}</p>}
          <button
            className="btn primary full"
            onClick={() => location.reload()}
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  if (!ready)
    return (
      <div
        className="auth-screen"
        style={{ display: "grid", gridTemplateColumns: "1fr" }}
      >
        <div className="auth-card">
          <Brand />
          <p role="status">جارٍ فتح مساحة العمل بأمان…</p>
        </div>
      </div>
    );
  if (!authed)
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <Brand />
          <span className="eyebrow">أهلاً بعودتك إلى مساحة عملك</span>
          <h1>
            كل تفاصيل تجارتك،
            <br />
            <em>في مكان واحد.</em>
          </h1>
          <p>سجّلي الدخول وابدئي يوماً مليئاً بالإنجاز ✨</p>
          <form onSubmit={login}>
            <label>
              البريد الإلكتروني أو اسم المستخدم
              <input
                name="login"
                autoComplete="username"
                placeholder="أدخلي بريدك أو اسم المستخدم"
                required
              />
            </label>
            <label>
              كلمة المرور
              <PasswordInput
                name="password"
                autoComplete="current-password"
                placeholder="••••••••"
                required
                minLength={8}
              />
            </label>
            {authError && <p className="form-error">{authError}</p>}
            <button className="btn primary full" disabled={busy}>
              {busy ? "جارٍ تسجيل الدخول…" : "تسجيل الدخول"}
              <ArrowUpLeft size={18} />
            </button>
          </form>
          <button className="text-btn" onClick={resetPassword}>
            نسيتِ كلمة المرور؟
          </button>
          <small>ASOOM WORLDS · INFINITE WORLDS</small>
        </div>
        <div className="auth-art">
          <div className="art-orbit" />
          <img
            className="auth-brand-art"
            src={BRAND_MARK}
            alt=""
            width={260}
            height={260}
          />
          <h2>
            شغفك بالتجارة،
            <br />
            واهتمامنا بالتفاصيل.
          </h2>
        </div>
        {toast && <div className="toast">{toast}</div>}
      </div>
    );
  return (
    <div className="app-shell">
      {mobileMenu && (
        <div className="sidebar-overlay" onClick={() => setMobileMenu(false)} />
      )}
      <aside className={`sidebar ${mobileMenu ? "visible" : ""}`}>
        <div className="sidebar-brand">
          <button
            className="brand-home"
            aria-label="ASOOM WORLDS · الرئيسية"
            onClick={() => navigate("dashboard")}
          >
            <Brand />
          </button>
          <button
            className="icon-btn mobile-only"
            onClick={() => setMobileMenu(false)}
            aria-label="إغلاق القائمة"
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace">
          <span className="workspace-icon">
            <img src={BRAND_MARK} alt="" width={29} height={29} />
          </span>
          <div>
            <strong>مساحتك الخاصة</strong>
            <span>
              <i /> {isConfigured ? "متصل وآمن" : "إدارة المبيعات"}
            </span>
          </div>
          <ChevronDown size={15} />
        </div>
        <span className="nav-caption">القائمة الرئيسية</span>
        <nav>
          {navigation.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "active" : ""}
              onClick={() => navigate(item.id)}
            >
              <item.icon size={20} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.id === "orders" && (
                <b>
                  {
                    data.orders.filter(
                      (o) =>
                        o.status !== "completed" && o.status !== "cancelled",
                    ).length
                  }
                </b>
              )}
              {page === item.id && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-divider" />
        <span className="nav-caption">إدارة المساحة</span>
        <nav>
          <button
            className={page === "activity" ? "active" : ""}
            onClick={() => navigate("activity")}
          >
            <History size={20} />
            <span>سجل النشاط</span>
            <span className="new-dot" />
          </button>
          <button
            className={page === "settings" ? "active" : ""}
            onClick={() => navigate("settings")}
          >
            <Settings size={20} />
            <span>الإعدادات</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <div className="tip-icon">
              <Sparkles size={21} />
            </div>
            <h4>تفاصيل مرتبة، عالم أجمل</h4>
            <p>
              كل طلب، كل عميل، وكل التفاصيل
              <br />
              مرتّبة في مكان واحد.
            </p>
            <button
              onClick={() =>
                install ? install.prompt() : setModal({ type: "help" })
              }
            >
              {install ? "تثبيت التطبيق" : "اكتشفي مساحتك"}
              <ArrowUpLeft size={15} />
            </button>
            <span className="tip-star one">✦</span>
            <span className="tip-star two">✧</span>
          </div>
          <button
            className="profile-button"
            onClick={() => navigate("settings")}
          >
            <Avatar name={profile.name} />
            <div>
              <strong>{profile.name}</strong>
              <small>
                {profile.role === "admin" ? "مالكة المساحة" : "موظفة المبيعات"}
              </small>
            </div>
            <Settings size={17} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-location">
            <button
              className="icon-btn mobile-only"
              onClick={() => setMobileMenu(true)}
              aria-label="فتح القائمة"
            >
              <Menu size={22} />
            </button>
            <div className="mobile-brand">
              <Brand small />
            </div>
            <span>مساحة العمل</span>
            <span className="slash">/</span>
            <strong>{pageNames[page]}</strong>
          </div>
          <div className="topbar-end">
            <div className="live-clock">
              <strong dir="ltr">
                {clock
                  ? new Intl.DateTimeFormat("ar-YE", {
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: true,
                      timeZone: "Asia/Aden",
                    }).format(clock)
                  : "--:--"}
                <i />
              </strong>
              <span>
                {clock
                  ? new Intl.DateTimeFormat("ar", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                      timeZone: "Asia/Aden",
                    }).format(clock)
                  : "…"}
              </span>
              <span className="hijri">
                {clock
                  ? new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                      timeZone: "Asia/Aden",
                    }).format(clock)
                  : ""}
              </span>
            </div>
            <div className="header-separator" />
            <div className="notification-wrap">
              <button
                className={`icon-btn notification-btn ${notifications ? "selected" : ""}`}
                aria-label="الإشعارات"
                onClick={() => setNotifications(!notifications)}
              >
                <Bell size={21} />
                {data.orders.some((o) => o.status === "pending") && <i />}
              </button>
              {notifications && (
                <div className="notification-popover">
                  <h3>
                    متابعة سريعة <Bell size={17} />
                  </h3>
                  <p>
                    لديك{" "}
                    {data.orders.filter((o) => o.status === "pending").length}{" "}
                    طلبات بانتظار التجهيز
                  </p>
                  <p>
                    {data.orders.filter((o) => o.status === "shipping").length}{" "}
                    طلبات في طريقها إلى العملاء
                  </p>
                  <button
                    className="text-btn"
                    onClick={() => navigate("orders")}
                  >
                    متابعة الطلبات <ArrowUpLeft size={15} />
                  </button>
                </div>
              )}
            </div>
            <button
              className="top-avatar"
              aria-label="حسابي"
              onClick={() => navigate("settings")}
            >
              <Avatar name={profile.name} />
              <ChevronDown size={14} />
            </button>
          </div>
        </header>
        <main className="main-content">
          {offline && (
            <div className="offline-banner">
              <WifiOff size={16} /> أنت غير متصل بالإنترنت.{" "}
              {isConfigured
                ? "البيانات المعروضة آخر نسخة محملة؛ لا يمكن إجراء عمليات مالية الآن."
                : "التعديلات محفوظة على هذا المتصفح فقط."}
            </div>
          )}
          <div className="page-heading">
            <div>
              <div className="greeting-kicker">
                <span />
                {page === "dashboard"
                  ? "مساحة صغيرة، لإنجازات كبيرة"
                  : BRAND_NAME}
              </div>
              <h1>
                {page === "dashboard" ? (
                  <>
                    أهلاً {profile.name}، يومك مليء بالإنجازات{" "}
                    <span className="wave" aria-hidden="true">
                      <Hand size={24} strokeWidth={1.7} />
                    </span>
                  </>
                ) : (
                  pageNames[page]
                )}
              </h1>
              <p>
                {page === "dashboard"
                  ? "كل تفاصيل تجارتك بين يديك، خلّينا نبدأ يوماً مميزاً."
                  : "تفاصيل مرتّبة، وقرارات أوضح. كل ما تحتاجينه في مكان واحد."}
              </p>
            </div>
            <div className="heading-actions">
              <button
                className="btn secondary report-button"
                onClick={() => navigate("reports")}
              >
                <Download size={16} />
                تصدير تقرير
              </button>
              {(profile.role === "admin" || profile.permissions.add) && (
                <button
                  className="btn primary"
                  onClick={() => setModal({ type: "order" })}
                >
                  <Plus size={19} />
                  إضافة طلب جديد
                </button>
              )}
            </div>
          </div>
          <div key={page} className="workspace-view">
            {page === "dashboard" ? (
              <Dashboard {...props} />
            ) : page === "orders" ? (
              <OrdersView {...props} />
            ) : page === "customers" ? (
              <CustomersView {...props} />
            ) : page === "payments" ? (
              <PaymentsView {...props} />
            ) : page === "batches" ? (
              <BatchesView {...props} />
            ) : page === "reports" ? (
              <ReportsView {...props} />
            ) : page === "activity" ? (
              <ActivityView {...props} />
            ) : (
              <SettingsView
                {...props}
                onLogout={async () => {
                  if (!isConfigured || !supabase) return;
                  try {
                    const { error } = await supabase.auth.signOut({
                      scope: "local",
                    });
                    if (error) throw error;
                    setAuthed(false);
                    setData(emptyData);
                    setModal(null);
                    setAuthError("");
                  } catch {
                    notify(
                      "تعذر تسجيل الخروج. حاولي مرة أخرى؛ لم تُحذف أي بيانات.",
                    );
                  }
                }}
                onInstall={async () => {
                  if (install) await install.prompt();
                  else setModal({ type: "help" });
                }}
              />
            )}
          </div>
          <footer className="page-footer">
            <span>
              صُنع بحب، ليكبر شغفك <span>♡</span>
            </span>
            <span>
              <bdi>{BRAND_NAME}</bdi> <i />{" "}
              {isConfigured
                ? "اتصال محمي"
                : "البيانات محفوظة على هذا المتصفح فقط"}
            </span>
            <button onClick={() => setModal({ type: "help" })}>
              <CircleHelp size={14} />
              مركز المساعدة
            </button>
          </footer>
        </main>
      </div>
      <nav className="bottom-nav">
        {[
          { id: "dashboard", label: "الرئيسية", icon: LayoutDashboard },
          { id: "orders", label: "الطلبات", icon: ShoppingBag },
          { id: "customers", label: "العملاء", icon: Users },
          { id: "settings", label: "الإعدادات", icon: Settings },
        ].map((n) => (
          <button
            className={page === n.id ? "active" : ""}
            key={n.id}
            onClick={() => navigate(n.id as Page)}
          >
            <n.icon size={21} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      {modal && <Forms {...props} modal={modal} onClose={closeModal} />}
      {toast && (
        <div role="status" className="toast">
          <span>✓</span>
          {toast}
          <button onClick={() => setToast("")} aria-label="إغلاق التنبيه">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
