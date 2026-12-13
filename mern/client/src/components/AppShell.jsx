import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { niceTime } from "../format.js";
import { useLang, useT } from "../i18n.jsx";

// Staff have many screens, so they get a grouped sidebar (a drawer on phones).
const STAFF_GROUPS = [
  { label: "Orders", links: [
    { to: "/tracker", label: "Order tracker" }, { to: "/orders/sales", label: "Sales" }, { to: "/orders/purchase", label: "Purchases" },
    { to: "/new-order", label: "New order" }, { to: "/entries", label: "Entries" }, { to: "/photo-orders", label: "Order requests" }] },
  { label: "Production", links: [
    { to: "/challans", label: "Job work" }, { to: "/lots", label: "Lots" }, { to: "/makers", label: "Makers" },
    { to: "/godowns", label: "Who holds what" }, { to: "/scorecard", label: "Scorecard" }] },
  { label: "Money", links: [
    { to: "/accounts", label: "Accounts" }, { to: "/payments", label: "Payments" }, { to: "/claims", label: "Claims" }] },
  { label: "Distributors", links: [
    { to: "/distributors", label: "Logins" }, { to: "/news", label: "News" }, { to: "/catalogue", label: "Catalogue" }] },
  { label: "Setup", links: [{ to: "/data-map", label: "Data map" }, { to: "/demo", label: "Demo data" }] },
];
const MAKER_NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/hisab", label: "Hisab" },
];
// On phones distributors get the four main places at the bottom, within thumb reach;
// the rest sit under "More".
const DISTRIBUTOR_TABS = [
  { to: "/", label: "Home", icon: "⌂", end: true },
  { to: "/my/orders", label: "Orders", icon: "☰" },
  { to: "/send-order", label: "Send order", icon: "＋" },
  { to: "/account", label: "Account", icon: "₹" },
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

function SyncBar({ syncedAt, t }) {
  return (
    <div className="syncbar">
      <span className="dot" aria-hidden="true" /> {t("Copied from Tally")} {syncedAt ? niceTime(syncedAt) : t("never")}
      <span className="muted"> · {t("updates every few minutes")}</span>
    </div>
  );
}

function StaffShell({ user, syncedAt, onSignOut, children }) {
  const t = useT();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <div className={`staff-shell ${open ? "menu-open" : ""}`}>
      <header className="mobilebar">
        <button className="menu-btn" aria-label="Open menu" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}>
          <span /><span /><span />
        </button>
        <NavLink to="/" className="brand"><span className="brand-mark">SNJ</span><span>Orders</span></NavLink>
      </header>
      <div className="scrim" aria-hidden="true" onClick={() => setOpen(false)} />
      <aside className="sidebar" id="sidebar">
        <div className="side-head">
          <NavLink to="/" className="brand"><span className="brand-mark">SNJ</span><span>Orders</span></NavLink>
          <button className="icon-btn side-close" aria-label="Close menu" onClick={() => setOpen(false)}>×</button>
        </div>
        <nav className="side-nav" aria-label="Main">
          {STAFF_GROUPS.map((g) => (
            <div key={g.label} className="side-group">
              <div className="side-label">{g.label}</div>
              {g.links.map((n) => <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? "on" : "")}>{n.label}</NavLink>)}
            </div>
          ))}
        </nav>
        <div className="side-user">
          <span className="avatar" aria-hidden="true">{(user.name || "?")[0].toUpperCase()}</span>
          <span className="user-name">{user.name}</span>
          <button className="link-btn" onClick={onSignOut}>Sign out</button>
        </div>
      </aside>
      <div className="staff-main">
        <SyncBar syncedAt={syncedAt} t={t} />
        <main className="content">{children}</main>
      </div>
    </div>
  );
}

export default function AppShell({ user, syncedAt, onSignOut, children }) {
  const distributor = user.role === "distributor";
  const maker = user.role === "maker";
  const t = useT();
  const { lang, setLang } = useLang();
  if (!distributor && !maker) return <StaffShell user={user} syncedAt={syncedAt} onSignOut={onSignOut}>{children}</StaffShell>;
  const nav = maker ? MAKER_NAV : DISTRIBUTOR_NAV;
  return (
    <div className={`shell ${distributor ? "has-tabs" : ""}`}>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand"><span className="brand-mark">SNJ</span><span>{maker ? t("Maker") : t("Distributor")}</span></NavLink>
          <nav className="nav">
            {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? "on" : "")}>{t(n.label)}</NavLink>)}
          </nav>
          <div className="user">
            <span className="avatar" aria-hidden="true">{(user.name || "?")[0].toUpperCase()}</span>
            <span className="user-name">{user.name}</span>
            <button className="lang-btn" onClick={() => setLang(lang === "hi" ? "en" : "hi")}
                    aria-label="Language / भाषा">{lang === "hi" ? "English" : "हिंदी"}</button>
            <button className="link-btn" onClick={onSignOut}>{t("Sign out")}</button>
          </div>
        </div>
      </header>
      {!maker && <SyncBar syncedAt={syncedAt} t={t} />}
      <main className="content">{children}</main>
      {distributor && <BottomTabs t={t} />}
    </div>
  );
}

function BottomTabs({ t }) {
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setMore(false); }, [pathname]);
  const tabPaths = DISTRIBUTOR_TABS.map((x) => x.to);
  const rest = DISTRIBUTOR_NAV.filter((n) => !tabPaths.includes(n.to));
  const inRest = rest.some((n) => pathname.startsWith(n.to));
  return (
    <>
      {more && <div className="more-sheet" role="dialog" aria-label={t("More")}>
        <div className="scrim-plain" onClick={() => setMore(false)} />
        <nav className="more-list">
          {rest.map((n) => <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? "on" : "")}>{t(n.label)}</NavLink>)}
        </nav>
      </div>}
      <nav className="bottom-tabs" aria-label={t("Menu")}>
        {DISTRIBUTOR_TABS.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive && !more ? "on" : "")}>
            <span className="bt-icon" aria-hidden="true">{n.icon}</span>{t(n.label)}
          </NavLink>
        ))}
        <button type="button" className={more || inRest ? "on" : ""} aria-expanded={more} onClick={() => setMore(!more)}>
          <span className="bt-icon" aria-hidden="true">⋯</span>{t("More")}
        </button>
      </nav>
    </>
  );
}
