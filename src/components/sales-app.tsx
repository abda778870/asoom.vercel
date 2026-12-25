"use client";
import { clearPageFilters } from "./use-page-filter";
import { Desk } from "./task-desk";
import { frozenInvoiceDocument } from "@/lib/operations/frozen-invoice-document";
import { createProductionOperationsPort } from "@/lib/operations/production-client";
import PricingPolicyEditor from "./pricing-policy";
import PurchaseWorkspace, { PurchaseHelp } from "./purchase-workspace";
import FinanceWorkspace from "./finance-workspace";
import AdvisorWorkspace from "./advisor-workspace";
import RecycleBin, { canRecycle } from "./recycle-bin";
import AccountSecurity from "./account-security";
import AuthShell from "./auth-shell";
import PasswordRecovery from "./password-recovery";
import { authFeedback } from "@/lib/auth-feedback";
import PasswordInput from "@/components/password-input";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bell,
  Search,
  Plus,
  LayoutDashboard,
  ShoppingBag,
  Users,
  Wallet,
  Layers3,
  Settings,
  LogOut,
  ChevronDown,
  Sparkles,
  ArrowUpLeft,
  Menu,
  X,
  CircleHelp,
  ChartColumn,
  History,
  Trash2,
  Hand,
  WifiOff,
  LoaderCircle,
} from "lucide-react";
import {
  canManageWork,
  AppData,
  Currency,
  emptyData,
  Order,
  Page,
  Profile,
} from "@/lib/domain";
import type { Command } from "@/lib/commands";
import { api, isConfigured, supabase, supabaseConfig } from "@/lib/supabase";
import LegacyLocalRecovery from "./legacy-local-recovery";
import { Brand, Avatar } from "./ui";
import { BRAND_NAME, BRAND_MARK } from "@/lib/brand";
import Workday from "./workday";
import Dashboard from "./dashboard";
import {
  CustomersView,
  PaymentsView,
  BatchesView,
  ReportsView,
  ActivityView,
  SettingsView,
} from "./views";
import Forms from "./forms";
import OrderDesk from "./order-desk";
import OperationsWorkspace from "./operations-workspace";
import OperationsHome from "./operations-home";
import IntelligenceLibrary from "./intelligence-library";
import ProductHistory from "./product-history";
import CustomerWorkspace from "./customer-workspace";
import IntegratedDesk from "./integrated-desk";
import type { OperationsPort } from "@/lib/operations-ui";
import type { WorkspaceConnection } from "@/lib/operations/client";
import {
  visibleDestination,
  operationEntries,
  operationEntry,
  entrySection,
  type WorkspacePage,
} from "@/lib/workspace-navigation";
export type ModalState = {
  type:
    | "order"
    | "customer"
    | "payment"
    | "expense"
    | "invoice"
    | "statement"
    | "staff"
    | "department"
    | "help";
  order?: Order;
  seedProduct?: {
    name: string;
    details: string;
    imagePath?: string;
    imageUrl?: string;
  };
  id?: string;
} | null;
export interface ViewProps {
  onOpenCustomer?: (id: string) => void;
  onReload?: () => Promise<void>;
  invoiceDocument?: WorkspaceConnection["invoiceDocument"];
  uploadImage?: (image: string, caption: string) => Promise<string>;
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
  { id: "dashboard", label: "اليوم", icon: LayoutDashboard },
  { id: "orders", label: "الطلبات", icon: ShoppingBag },
  { id: "customers", label: "العملاء", icon: Users },
  { id: "payments", label: "المالية", icon: Wallet },
  { id: "operations", label: "مركز العمليات", icon: Layers3 },
] as const;
const pageNames: Record<WorkspacePage, string> = {
  ...Object.fromEntries(operationEntries),
  operations: "مركز العمليات",
  intake: "استقبال طلبات العميلات",
  advisor: "المستشار التجاري",
  wallets: "المحافظ والتسويات",
  purchase: "الشراء",
  shipping: "الشحن والتسليم",
  extension: "مساعد الشراء",
  catalog: "مكتبة المنتجات",
  pricing: "التسعير",
  invoices: "الفواتير",
  returns: "المرتجعات",
  dashboard: "عمل اليوم",
  orders: "إدارة الطلبات",
  customers: "العملاء",
  payments: "المدفوعات والمصاريف",
  batches: "الدفعات والشحنات",
  reports: "التقارير والإحصائيات",
  activity: "سجل النشاط",
  settings: "الإعدادات",
  trash: "سلة المحذوفات",
};
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export default function SalesApp({
  operationsPort: suppliedOperationsPort,
  productionOperations = false,
  initialPage = "dashboard",
  release,
  workspace,
}: {
  operationsPort?: OperationsPort;
  productionOperations?: boolean;
  initialPage?: WorkspacePage;
  release?: string;
  workspace?: WorkspaceConnection;
} = {}) {
  const operationsPort = useMemo(
    () =>
      suppliedOperationsPort ||
      (productionOperations ? createProductionOperationsPort() : undefined),
    [suppliedOperationsPort, productionOperations],
  );
  const [data, setData] = useState<AppData>(emptyData),
    [profile, setProfile] = useState<Profile>({
      id: "",
      name: "",
      username: "",
      role: "staff",
      active: false,
      permissions: { add: false, payment: false, delete: false, profit: false },
    }),
    [purchaseOrder, setPurchaseOrder] = useState<string | undefined>(undefined),
    [workflowTask, setWorkflowTask] = useState<string | null>(null),
    [selectedCustomer, setSelectedCustomer] = useState<string | null>(null),
    [requestedPage, setPage] = useState<WorkspacePage>(initialPage),
    [currency, setCurrency] = useState<Currency>("SAR"),
    [modal, setModal] = useState<ModalState>(null),
    [ready, setReady] = useState(false),
    [authed, setAuthed] = useState(false),
    [search, setSearch] = useState(""),
    [toast, setToast] = useState(""),
    [notifications, setNotifications] = useState(false),
    [mobileMenu, setMobileMenu] = useState(false),
    [clock, setClock] = useState<Date | null>(null),
    [offline, setOffline] = useState(false),
    [install, setInstall] = useState<InstallPrompt | null>(null),
    [authError, setAuthError] = useState(""),
    [busy, setBusy] = useState(false);
  const page = visibleDestination(profile, requestedPage)
    ? requestedPage
    : "dashboard";
  const closeModal = useCallback(() => setModal(null), []);
  const notify = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4200);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const load = useCallback(async () => {
    if (workspace) {
      const result = await workspace.load();
      setData(result.data);
      setProfile(result.profile);
      setAuthed(true);
      return;
    }
    const result = await api<{ data: AppData; profile: Profile }>("load");
    const currentSession = (await supabase!.auth.getSession()).data.session;
    if (!currentSession || currentSession.user.id !== result.profile.id) return;
    setData(result.data);
    setProfile(result.profile);
    setAuthed(true);
  }, [workspace]);
  useEffect(() => {
    let alive = true;
    const init = async () => {
      if (workspace) {
        try {
          await load();
        } catch {
          /* isolated session may not exist yet */
        }
      } else if (isConfigured) {
        try {
          const session = (await supabase!.auth.getSession()).data.session;
          if (session) await load();
        } catch (e) {
          setAuthError((e as Error).message);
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
    if (
      !workspace &&
      "serviceWorker" in navigator &&
      process.env.NODE_ENV === "production"
    )
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      alive = false;
      clearInterval(interval);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOnline);
      window.removeEventListener("beforeinstallprompt", onInstall);
    };
  }, [load, workspace]);
  useEffect(() => {
    if (workspace || !isConfigured || !ready || !authed) return;
    const refresh = () => {
      if (document.visibilityState === "visible" && navigator.onLine)
        load().catch(() => {});
    };
    const interval = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    const { data: listener } = supabase!.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        clearPageFilters();
        setAuthed(false);
        setData(emptyData);
      }
    });
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      listener.subscription.unsubscribe();
    };
  }, [ready, authed, load, workspace]);
  const mutate = async (action: Command, payload: Record<string, unknown>) => {
    if (!workspace && !isConfigured)
      throw new Error(
        "الحفظ يتطلب إعداد Supabase وتسجيل الدخول؛ لا يوجد حفظ محلي بديل.",
      );
    if (!navigator.onLine)
      throw new Error("تحتاج هذه العملية اتصالاً بالإنترنت؛ لم تُحفظ محلياً.");
    if (workspace) await workspace.mutate(action, payload);
    else await api(action, payload);
    try {
      await load();
    } catch (error) {
      if (["trash", "restore", "purge", "deleteOrder"].includes(action))
        throw new Error(
          "تمت العملية على الخادم، لكن تعذر تحديث العرض. حدّثي الصفحة قبل إعادة المحاولة.",
        );
      throw error;
    }
  };
  useEffect(() => {
    const restore = () => {
      const params = new URLSearchParams(location.search),
        entry = operationEntry(params.get("workspace")),
        legacy = params.get("page");
      if (entry) setPage(entry);
      else if (
        legacy &&
        [
          "dashboard",
          "orders",
          "customers",
          "payments",
          "batches",
          "reports",
          "activity",
          "settings",
          "trash",
        ].includes(legacy)
      )
        setPage(legacy as Page);
      else setPage(initialPage);
      setSelectedCustomer(params.get("customer"));
      setPurchaseOrder(params.get("order") || undefined);
      setWorkflowTask(params.get("task"));
      setMobileMenu(false);
      setNotifications(false);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const navigate = (p: WorkspacePage, task?: string) => {
    const url = new URL(location.href);
    if (operationEntry(p)) {
      url.searchParams.set("workspace", p);
      url.searchParams.delete("page");
    } else {
      url.searchParams.delete("workspace");
      url.searchParams.set("page", p);
    }
    url.searchParams.delete("customer");
    url.searchParams.delete("order");
    if (task) url.searchParams.set("task", task);
    else url.searchParams.delete("task");
    setWorkflowTask(task || null);
    setPurchaseOrder(undefined);
    history.pushState({ asoomParent: true }, "", url);
    setPage(p);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(".page-heading h1")
        ?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
    setSelectedCustomer(null);
    setSearch("");
    setMobileMenu(false);
    setNotifications(false);
  };
  function goBack(fallback: WorkspacePage) {
    if (history.state?.asoomParent) history.back();
    else navigate(fallback);
  }
  const props: ViewProps = {
    onOpenCustomer: (id) => {
      const url = new URL(location.href);
      url.searchParams.set("customer", id);
      history.pushState({ asoomParent: true }, "", url);
      setSelectedCustomer(id);
    },
    onReload: load,
    invoiceDocument:
      workspace?.invoiceDocument ||
      ((id: string) =>
        data.invoices?.[id]
          ? frozenInvoiceDocument(data.invoices[id], data.payments)
          : undefined),
    uploadImage: workspace?.uploadImage,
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
  const connectedOperationsPort = useMemo(
    () =>
      operationsPort
        ? {
            ...operationsPort,
            async execute(input: Parameters<OperationsPort["execute"]>[0]) {
              const result = await operationsPort.execute(input);
              try {
                await load();
              } catch {
                return {
                  ...result,
                  message:
                    result.message +
                    " تعذر تحديث بيانات النظام؛ أعيدي تحميلها قبل إجراء جديد.",
                };
              }
              return result;
            },
          }
        : undefined,
    [operationsPort, load],
  );
  const logout = async () => {
    if ((!workspace && !supabase) || busy) return;
    setBusy(true);
    try {
      if (workspace) await workspace.logout();
      else {
        const { error } = await supabase!.auth.signOut({ scope: "local" });
        if (error) throw error;
      }
      clearPageFilters();
      setAuthed(false);
      setData(emptyData);
      setPage("dashboard");
      setSearch("");
      setModal(null);
      setAuthError("");
      setMobileMenu(false);
      setNotifications(false);
    } catch {
      notify("تعذر تسجيل الخروج؛ لم تُحذف أي بيانات. حاولي مجدداً.");
    } finally {
      setBusy(false);
    }
  };
  const login = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setAuthError("");
    const f = new FormData(e.currentTarget);
    let credentialsAccepted = false;
    try {
      const login = String(f.get("login")).trim();
      const password = String(f.get("password"));
      if (workspace) await workspace.login(login, password);
      else if (login.includes("@")) {
        const { error } = await supabase!.auth.signInWithPassword({
          email: login.toLowerCase(),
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
        const { error } = await supabase!.auth.setSession(result.session);
        if (error) throw error;
      }
      credentialsAccepted = true;
      await load();
    } catch (error) {
      setAuthError(
        credentialsAccepted
          ? `تعذر تسجيل الدخول إلى مساحة العمل بعد التحقق من الحساب: ${error instanceof Error ? error.message : "راجعي تجهيز الجداول وصلاحيات الحساب."}`
          : workspace && error instanceof Error
            ? error.message
            : authFeedback(error as { code?: string; status?: number }),
      );
    } finally {
      setBusy(false);
    }
  };
  if (!workspace && supabaseConfig.error)
    return (
      <AuthShell variant="setup">
        <div className="auth-intro">
          <span className="auth-kicker">لنجهّز مساحتك أولاً</span>
          <h1>راجعي إعدادات الربط</h1>
        </div>
        <p role="alert" className="auth-feedback">
          {supabaseConfig.error}
        </p>
        <p>
          لم نفتح مساحة محلية بديلة، ولم نغيّر أو نحذف أي بيانات. إعداد الاتصال
          لا يعني أن الجداول وحساب المالك جُهّزا.
        </p>
        <details className="auth-setup-help">
          <summary>إرشادات إعداد الاتصال</summary>
          <p>
            في Vercel تأكدي من وجود المتغيرين للبيئة المطلوبة ومن أنهما يخصّان
            نفس مشروعك، ثم أعيدي النشر. لا تضعي مفاتيح الإدارة في المتغيرات
            العامة.
          </p>
        </details>
        <LegacyLocalRecovery />
        <button className="btn primary full" onClick={() => location.reload()}>
          إعادة المحاولة
        </button>
      </AuthShell>
    );
  if (!ready)
    return (
      <AuthShell variant="loading">
        <div className="auth-loading" role="status">
          <LoaderCircle size={28} className="auth-spinner" aria-hidden="true" />
          <h1>لحظات ونفتح مساحتك</h1>
          <p>جارٍ فتح مساحة العمل بأمان…</p>
        </div>
      </AuthShell>
    );
  if (!authed)
    return (
      <AuthShell variant="login" artwork>
        <div className="auth-intro">
          <h1>
            أهلاً بعودتكِ<span className="auth-title-dot">.</span>
          </h1>
        </div>
        <form onSubmit={login} className="auth-form" aria-busy={busy}>
          <label>
            البريد الإلكتروني أو اسم المستخدم
            <input
              name="login"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="بريدك أو اسم المستخدم"
              required
              disabled={busy}
            />
          </label>
          <label>
            كلمة المرور
            <PasswordInput
              name="password"
              autoComplete="current-password"
              placeholder="أدخلي كلمة المرور"
              required
              minLength={6}
              maxLength={128}
              disabled={busy}
            />
          </label>
          {authError && (
            <p className="form-error auth-feedback" role="alert">
              {authError}
            </p>
          )}
          <button className="btn primary full auth-submit" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle
                  size={18}
                  className="auth-spinner"
                  aria-hidden="true"
                />
                جارٍ تسجيل الدخول…
              </>
            ) : (
              <>
                تسجيل الدخول
                <ArrowUpLeft size={18} aria-hidden="true" />
              </>
            )}
          </button>
        </form>
        {!workspace && <PasswordRecovery />}
        {toast && (
          <p role="status" className="auth-feedback">
            {toast}
          </p>
        )}
      </AuthShell>
    );
  if (profile.taskOnly) return <Desk key={profile.id} logout={logout} />;
  return (
    <div className="app-shell" data-app-release={release}>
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
              <i /> {"مساحة حسابك"}
            </span>
          </div>
          <ChevronDown size={15} />
        </div>
        <span className="nav-caption">القائمة الرئيسية</span>
        <nav>
          {navigation.map((item) => (
            <button
              key={item.id}
              className={
                page === item.id ||
                (item.id === "operations" &&
                  operationEntry(page) &&
                  page !== "advisor")
                  ? "active"
                  : ""
              }
              aria-current={page === item.id ? "page" : undefined}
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
          {visibleDestination(profile, "reports") && (
            <button
              className={page === "reports" ? "active" : ""}
              onClick={() => navigate("reports")}
            >
              <ChartColumn size={20} />
              <span>التقارير</span>
            </button>
          )}
          {canRecycle(profile) && (
            <button
              className={page === "trash" ? "active" : ""}
              onClick={() => navigate("trash")}
            >
              <Trash2 size={20} />
              <span>سلة المحذوفات</span>
              {!!data.trash?.length && <b>{data.trash.length}</b>}
            </button>
          )}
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
          {release && <small dir="ltr">ASOOM · {release.slice(0, 7)}</small>}
          <button className="sidebar-logout" onClick={logout} disabled={busy}>
            <LogOut size={19} />
            <span>{busy ? "جارٍ الخروج…" : "تسجيل الخروج"}</span>
          </button>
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
                {profile.role === "admin"
                  ? "إدارة النظام"
                  : profile.permissions.workAdmin
                    ? "إدارة العمل"
                    : "موظفة المبيعات"}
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
              {
                "البيانات المعروضة آخر نسخة محملة في الذاكرة؛ لا يمكن حفظ عمليات دون اتصال."
              }
            </div>
          )}
          {page !== "dashboard" && !selectedCustomer && (
            <button
              type="button"
              className="back-link"
              onClick={() =>
                goBack(
                  operationEntry(page) && page !== "operations"
                    ? "operations"
                    : "dashboard",
                )
              }
            >
              <ArrowRight size={18} />
              رجوع
            </button>
          )}
          <div className="page-heading" data-section={page}>
            <div>
              <div className="greeting-kicker">
                <span />
                {page === "dashboard"
                  ? "مساحة صغيرة، لإنجازات كبيرة"
                  : BRAND_NAME}
              </div>
              <h1 tabIndex={-1}>
                {page === "dashboard" ? (
                  <>
                    أهلاً {profile.name}{" "}
                    <span className="wave" aria-hidden="true">
                      <Hand size={24} strokeWidth={1.7} />
                    </span>
                  </>
                ) : (
                  pageNames[page]
                )}
              </h1>
              {!operationEntry(page) && (
                <p>
                  {page === "dashboard"
                    ? "اختاري المهمة، والباقي خطوة بخطوة."
                    : "تابعي بيانات المتجر من هنا."}
                </p>
              )}
            </div>
            {["orders", "customers"].includes(page) && (
              <div className="heading-actions">
                {(canManageWork(profile) || profile.permissions.add) && (
                  <button
                    className="btn primary"
                    onClick={() => setModal({ type: "order" })}
                  >
                    <Plus size={19} />
                    إضافة طلب جديد
                  </button>
                )}
              </div>
            )}
          </div>
          {!workspace && (
            <AccountSecurity key={profile.id} profile={profile} onlyTechnical />
          )}
          <div key={page} className="workspace-view">
            {page === "dashboard" ? (
              <>
                <Workday
                  admin={profile.role === "admin"}
                  data={data}
                  navigate={navigate}
                  onNewOrder={
                    canManageWork(profile) || profile.permissions.add
                      ? () => setModal({ type: "order" })
                      : undefined
                  }
                />
                {!workspace && profile.role === "admin" && <Desk admin />}
                {canManageWork(profile) && (
                  <details className="daily-indicators">
                    <summary>مؤشرات المتجر والتقارير</summary>
                    <Dashboard {...props} />
                  </details>
                )}
              </>
            ) : operationEntry(page) ? (
              <>
                <nav className="operation-breadcrumb" aria-label="مسار التنقل">
                  <button onClick={() => navigate("dashboard")}>
                    الرئيسية
                  </button>
                  <span> / </span>
                  {page !== "operations" && (
                    <>
                      <button onClick={() => navigate("operations")}>
                        مركز العمليات
                      </button>
                      <span> / </span>
                    </>
                  )}
                  <strong>{pageNames[page]}</strong>
                </nav>
                {page !== "operations" && (
                  <label className="task-switch">
                    الانتقال إلى مهمة أخرى
                    <select
                      value={page}
                      onChange={(e) => {
                        const next = operationEntry(e.target.value);
                        if (next) navigate(next);
                      }}
                    >
                      {operationEntries
                        .filter(
                          ([id]) =>
                            visibleDestination(profile, id) &&
                            (id !== "extension" || page === "extension"),
                        )
                        .map(([id, label]) => (
                          <option value={id} key={id}>
                            {label}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {page === "operations" ? (
                  <OperationsHome navigate={navigate} profile={profile} />
                ) : page === "catalog" ? (
                  <>
                    {profile.role === "admin" && (
                      <details className="panel purchase-helper">
                        <summary>
                          بحث المنتجات المستقبلة والروابط والمطابقات
                        </summary>
                        <IntelligenceLibrary
                          production={productionOperations}
                        />
                      </details>
                    )}
                    <ProductHistory {...props} />
                  </>
                ) : null}
                {page === "purchase" && (workspace || productionOperations) && (
                  <PurchaseWorkspace
                    key={`purchase-${purchaseOrder || "all"}`}
                    {...props}
                    port={connectedOperationsPort}
                    production={productionOperations}
                    initialOrderId={purchaseOrder}
                  />
                )}
                {page === "extension" && <PurchaseHelp />}
                {page === "pricing" &&
                  (workspace || productionOperations) &&
                  profile.role === "admin" && (
                    <details className="panel purchase-helper">
                      <summary>
                        إعداد سياسة التسعير العامة واستثناءات العميلات والمنتجات
                      </summary>
                      <PricingPolicyEditor production={productionOperations} />
                    </details>
                  )}
                {![
                  "operations",
                  "purchase",
                  "catalog",
                  "intake",
                  "wallets",
                  "advisor",
                ].includes(page) && (
                  <OperationsWorkspace
                    key={`order-${page}-${purchaseOrder || ""}`}
                    {...props}
                    initialSection={entrySection(operationEntry(page)!)}
                    initialOrderId={purchaseOrder}
                    port={connectedOperationsPort}
                  />
                )}
                {page === "advisor" && (
                  <AdvisorWorkspace
                    {...props}
                    production={productionOperations}
                    port={connectedOperationsPort}
                  />
                )}
                {(workspace || productionOperations) && page === "wallets" && (
                  <FinanceWorkspace
                    key={`finance-${purchaseOrder || "all"}-${workflowTask || ""}`}
                    {...props}
                    production={productionOperations}
                    port={connectedOperationsPort}
                    initialOrderId={purchaseOrder}
                    initialTask={workflowTask}
                  />
                )}
                {(workspace || productionOperations) && page === "intake" && (
                  <IntegratedDesk
                    key="desk-intake"
                    view="intake"
                    data={data}
                    profile={profile}
                    reload={load}
                    production={productionOperations}
                    saveCustomer={(entry) => mutate("customer", { ...entry })}
                    editCustomer={(id) => props.open({ type: "customer", id })}
                  />
                )}
              </>
            ) : page === "orders" ? (
              <OrderDesk
                key={workflowTask || "all"}
                {...props}
                initialStatus={workflowTask}
              />
            ) : page === "customers" ? (
              selectedCustomer ? (
                <CustomerWorkspace
                  {...props}
                  customerId={selectedCustomer}
                  onBack={() => goBack("customers")}
                  operationsEnabled={Boolean(workspace || productionOperations)}
                  production={productionOperations}
                />
              ) : (
                <CustomersView {...props} />
              )
            ) : page === "payments" ? (
              <PaymentsView {...props} />
            ) : page === "batches" ? (
              <BatchesView {...props} isolated={Boolean(workspace)} />
            ) : page === "reports" ? (
              <ReportsView {...props} />
            ) : page === "trash" ? (
              <RecycleBin {...props} />
            ) : page === "activity" ? (
              <ActivityView {...props} />
            ) : workspace ? (
              <section className="panel" style={{ padding: 24 }}>
                إعدادات المزودين والنسخ الخارجية معزولة عن هذه المعاينة. لم يتم
                تعديل أي اتصال أصلي.
              </section>
            ) : (
              <SettingsView
                {...props}
                onInstall={async () => {
                  if (install) await install.prompt();
                  else setModal({ type: "help" });
                }}
              />
            )}
          </div>
          <footer className="page-footer">
            <bdi>{BRAND_NAME}</bdi>
            <button onClick={() => setModal({ type: "help" })}>
              <CircleHelp size={14} />
              مركز المساعدة
            </button>
          </footer>
        </main>
      </div>
      <nav className="bottom-nav" aria-label="التنقل الرئيسي">
        {[
          { id: "dashboard", label: "اليوم", icon: LayoutDashboard },
          { id: "orders", label: "الطلبات", icon: ShoppingBag },
          { id: "customers", label: "العميلات", icon: Users },
          { id: "payments", label: "المالية", icon: Wallet },
          { id: "operations", label: "المزيد", icon: Layers3 },
        ].map((n) => (
          <button
            className={
              page === n.id || (n.id === "operations" && operationEntry(page))
                ? "active"
                : ""
            }
            key={n.id}
            aria-current={
              page === n.id || (n.id === "operations" && operationEntry(page))
                ? "page"
                : undefined
            }
            onClick={() => navigate(n.id as WorkspacePage)}
          >
            <n.icon size={21} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      {modal && (
        <Forms {...props} modal={modal} onClose={closeModal} guidedOrder />
      )}
      {toast && (
        <div role="status" className="toast">
          <Bell size={18} aria-hidden="true" />
          {toast}
          <button onClick={() => setToast("")} aria-label="إغلاق التنبيه">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
