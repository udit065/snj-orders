import { NavLink, useLocation } from "react-router-dom";
import ProductionTabs, { PRODUCTION_PATHS } from "./ProductionTabs.jsx";
import { niceTime } from "../format.js";
import { useLang, useT } from "../i18n.jsx";

const STAFF_NAV = [
  { to: "/orders/sales", label: "Sales" },
  { to: "/orders/purchase", label: "Purchases" },
  { to: "/new-order", label: "New order" },
  { to: "/entries", label: "Entries" },
  { to: "/photo-orders", label: "Requests" },
  { to: "/accounts", label: "Accounts" },
  { to: "/payments", label: "Payments" },
  { to: "/claims", label: "Claims" },
  { to: "/news", label: "News" },
  { to: "/catalogue", label: "Catalogue" },
  { to: "/distributors", label: "Distributors" },
  { to: "/challans", label: "Production", also: PRODUCTION_PATHS },
  { to: "/data-map", label: "Data map" },
];
const MAKER_NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/hisab", label: "Hisab" },
];
const DISTRIBUTOR_NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/news", label: "What's new" },
  { to: "/my/orders", label: "Orders" },
  { to: "/account", label: "Account" },
  { to: "/send-order", label: "Send order" },
  { to: "/payments", label: "Payments" },
  { to: "/claims", label: "Damage claims" },
  { to: "/catalogue", label: "Catalogue" },
];

export default function AppShell({ user, syncedAt, onSignOut, children }) {
  const distributor = user.role === "distributor";
  const maker = user.role === "maker";
  const nav = maker ? MAKER_NAV : distributor ? DISTRIBUTOR_NAV : STAFF_NAV;
  const t = useT();
  const { lang, setLang } = useLang();
  const { pathname } = useLocation();
  const production = !maker && !distributor && PRODUCTION_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const inProduction = (n) => n.also && production;
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand"><span className="brand-mark">SNJ</span><span>{maker ? t("Maker") : distributor ? t("Distributor") : "Orders"}</span></NavLink>
          <nav className="nav">
            {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => (isActive || inProduction(n) ? "on" : "")}>{t(n.label)}</NavLink>)}
          </nav>
          <div className="user">
            <span className="avatar" aria-hidden="true">{(user.name || "?")[0].toUpperCase()}</span>
            <span className="user-name">{user.name}</span>
            {(distributor || maker) && <button className="lang-btn" onClick={() => setLang(lang === "hi" ? "en" : "hi")}
                                    aria-label="Language / भाषा">{lang === "hi" ? "English" : "हिंदी"}</button>}
            <button className="link-btn" onClick={onSignOut}>{t("Sign out")}</button>
          </div>
        </div>
      </header>
      {!maker && <div className="syncbar">
        <span className="dot" aria-hidden="true" /> {t("Copied from Tally")} {syncedAt ? niceTime(syncedAt) : t("never")}
        <span className="muted"> · {t("updates every few minutes")}</span>
      </div>}
      <main className="content">{production && <ProductionTabs />}{children}</main>
    </div>
  );
}
