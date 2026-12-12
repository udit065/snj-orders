import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../../hooks/useApi.js";
import { useT } from "../../i18n.jsx";
import { inr, niceDate, qty } from "../../format.js";
import { SegmentedFilter } from "../../components/Filters.jsx";
import { Alert, Badge, Card, EmptyState, PageHeader, TopProgress } from "../../components/ui.jsx";

export const money = (n) => `₹${inr(Math.round(Math.abs(n || 0))).replace(/\.00$/, "")}`;

function BalanceCard({ balance, link }) {
  const t = useT();
  const text = balance > 0.5 ? t("SNJ owes you") : balance < -0.5 ? t("You have been paid {amount} extra", { amount: money(balance) }) : t("All settled");
  return (
    <div className="maker-balance">
      <span className="muted">{text}</span>
      {balance > 0.5 && <strong>{money(balance)}</strong>}
      {link && <Link to="/hisab">{t("See hisab →")}</Link>}
    </div>
  );
}

// The maker's home on their phone: what SNJ owes them and the work they have in hand.
export default function MakerHome() {
  const t = useT();
  const { data, error, loading } = useApi("/api/my/work");
  useEffect(() => { document.title = "SNJ"; }, []);
  const late = (c) => (c.days_late === 1 ? t("1 day late") : t("{n} days late", { n: c.days_late }));
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={data ? t("Namaste, {name}", { name: data.name }) : ""} />
      <Alert>{error}</Alert>
      {data && <BalanceCard balance={data.balance} link />}
      {data?.late > 0 && <Alert tone="warn">{data.late === 1 ? t("1 challan is late") : t("{n} challans are late", { n: data.late })}</Alert>}
      <Card title={t("With you now")} padded={false}>
        <ul className="list maker-work">
          {(data?.open || []).map((c) => (
            <li key={c.id} className="stack">
              <span className="maker-work-head">
                <strong>{c.process} · {t("Challan {n}", { n: c.number })}</strong>
                {c.late ? <Badge tone="bad">{late(c)}</Badge> : <span className="muted small">{t("return by {date}", { date: niceDate(c.due) })}</span>}
              </span>
              {c.lines.map((l) => (
                <span key={`${l.item}|${l.size}`} className="maker-line">
                  <span>{l.item}{l.size ? ` · ${l.size}` : ""}</span><strong className="num">{qty(l.qty)} {l.unit}</strong>
                </span>
              ))}
              <span className="muted small">{t("sent {date}", { date: niceDate(c.date) })}
                {c.lot_number ? ` · ${c.lot_number}` : ""} · {c.rate ? t("Rate {rate} per {per}", { rate: money(c.rate), per: c.per || "" }) : t("No rate agreed yet")}</span>
            </li>
          ))}
        </ul>
        {data && !data.open.length && <EmptyState title={t("Nothing with you now")}>{t("Work SNJ sends you will show here.")}</EmptyState>}
      </Card>
    </>
  );
}

// Monday to Sunday, in India time.
function week(offset = 0) {
  const now = new Date(Date.now() + 5.5 * 3600e3);
  const day = (now.getUTCDay() + 6) % 7;
  const mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day + offset * 7));
  const sun = new Date(mon.getTime() + 6 * 864e5);
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
}
function month() {
  const now = new Date(Date.now() + 5.5 * 3600e3);
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)];
}
export function periodQuery(p) {
  const [from, to] = p === "this" ? week(0) : p === "last" ? week(-1) : p === "month" ? month() : ["", ""];
  return from ? `?from=${from}&to=${to}` : "";
}

// The hisab: everything in a period, with the balance brought forward and at the end.
export function HisabView({ h, onRemove }) {
  const t = useT();
  if (!h) return null;
  return (
    <>
      <div className="stats">
        {h.from && <div className="stat"><span className="stat-label">{t("Brought forward")}</span><span className="stat-value">{h.opening < 0 ? "−" : ""}{money(h.opening)}</span></div>}
        <div className="stat"><span className="stat-label">{t("Earned")}</span><span className="stat-value">{money(h.earned)}</span></div>
        <div className="stat"><span className="stat-label">{t("Paid")}</span><span className="stat-value">{money(h.paid)}</span></div>
        <div className="stat"><span className="stat-label">{t("Balance")}</span><span className={`stat-value ${h.closing < 0 ? "late" : ""}`}>{h.closing < 0 ? "−" : ""}{money(h.closing)}</span></div>
      </div>
      {h.unpriced > 0 && <Alert tone="warn">{t("{n} lines came back with no rate agreed. Ask SNJ to set the rate.", { n: h.unpriced })}</Alert>}
      <Card padded={false}>
        <ul className="list">
          {h.entries.map((e, i) => (
            <li key={i} className="hisab-row">
              <span>
                <strong>{e.kind === "work" ? `${e.process} · ${e.item}${e.size ? ` ${e.size}` : ""}` : e.kind === "advance" ? t("Advance") : t("Payment")}</strong>
                <span className="muted small"><br />{niceDate(e.date)}
                  {e.kind === "work" ? ` · ${e.challan} · ${qty(e.qty)} ${e.unit} ${t("good")} × ${money(e.rate)}` : `${e.mode ? ` · ${e.mode}` : ""}${e.note ? ` · ${e.note}` : ""}`}</span>
              </span>
              <span className={`num ${e.kind === "work" ? "" : "paid"}`}>{e.kind === "work" ? "+" : "−"}{money(e.amount)}
                {onRemove && e.kind !== "work" && <button type="button" className="icon-btn" aria-label="Remove payment" onClick={() => onRemove(e)}>×</button>}</span>
            </li>
          ))}
        </ul>
        {!h.entries.length && <EmptyState title={t("No work or payments in these dates")} />}
        <div className="card-foot muted small">{t("Counted when good pieces come back. Short and damaged pieces are not paid.")}</div>
      </Card>
    </>
  );
}

export function MakerHisab() {
  const t = useT();
  const [p, setP] = useState("this");
  const { data, error, loading } = useApi(`/api/my/hisab${periodQuery(p)}`);
  const options = useMemo(() => [{ value: "this", label: t("This week") }, { value: "last", label: t("Last week") },
    { value: "month", label: t("This month") }, { value: "all", label: t("All") }], [t]);
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={t("Hisab")} subtitle={data?.from ? `${niceDate(data.from)} – ${niceDate(data.to)}` : ""} />
      <div className="toolbar-tabs plain-tabs"><SegmentedFilter value={p} onChange={setP} options={options} /></div>
      <Alert>{error}</Alert>
      <HisabView h={data} />
    </>
  );
}
