import { NavLink } from "react-router-dom";

// The production screens share one menu entry; this row moves between them.
const TABS = [
  { to: "/challans", label: "Job work" },
  { to: "/lots", label: "Lots" },
  { to: "/makers", label: "Makers" },
  { to: "/godowns", label: "Who holds what" },
  { to: "/scorecard", label: "Scorecard" },
];
export const PRODUCTION_PATHS = TABS.map((t) => t.to);

export default function ProductionTabs() {
  return (
    <nav className="prod-tabs" aria-label="Production">
      {TABS.map((t) => <NavLink key={t.to} to={t.to} className={({ isActive }) => (isActive ? "on" : "")}>{t.label}</NavLink>)}
    </nav>
  );
}
