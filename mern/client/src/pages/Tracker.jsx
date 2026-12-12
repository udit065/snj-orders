import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../hooks/useApi.js";
import { niceDate, qty } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SearchBox, SegmentedFilter } from "../components/Filters.jsx";
import { Alert, Badge, Card, EmptyState, PageHeader, Stat, TopProgress } from "../components/ui.jsx";

const STAGE = { ready: ["ok", "Ready to send"], "at makers": ["info", "With makers"], "part started": ["warn", "Some not started"],
  "not started": ["bad", "Not started"], done: ["ok", "Sent"] };

export function StageBadge({ o }) {
  const [tone, label] = STAGE[o.stage] || ["neutral", o.stage];
  return <Badge tone={tone}>{label}</Badge>;
}

// One bar per order: ready (green), with makers (blue), not started (grey).
export function FlowBar({ o }) {
  const pct = (n) => `${o.left ? (n / o.left) * 100 : 0}%`;
  return (
    <span className="flowbar" role="img"
      aria-label={`${qty(o.ready)} ready, ${qty(o.at_makers)} with makers, ${qty(o.not_started)} not started`}>
      <span className="fb-ready" style={{ width: pct(o.ready) }} />
      <span className="fb-makers" style={{ width: pct(o.at_makers) }} />
      <span className="fb-none" style={{ width: pct(o.not_started) }} />
    </span>
  );
}
const unit = (o) => (o.units.length === 1 ? ` ${o.units[0]}` : "");

// Order to dispatch: every open sales order and where its goods are now.
export default function Tracker() {
  const { data, error, loading } = useApi("/api/tracker");
  const [show, setShow] = useState("all");
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  useEffect(() => { document.title = "Order tracker · SNJ Orders"; }, []);
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.orders || []).filter((o) => (show === "all" || (show === "late" ? o.late
      : show === "not started" ? (o.stage === "not started" || o.stage === "part started") : o.stage === show))
      && words.every((w) => `${o.number} ${o.party}`.toLowerCase().includes(w)));
  }, [data, show, q]);
  const c = data?.counts;

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Order tracker"
        subtitle="Every open order and where its goods are now, from Tally: ready in your godowns, with makers, or not started. Earliest due date gets stock first." />
      <Alert>{error}</Alert>
      {c && <div className="stats">
        <Stat label="Open orders" value={c.open} />
        <Stat label="Past due date" value={c.late} tone={c.late ? "late" : undefined} />
        <Stat label="Ready to send" value={c.ready} />
        <Stat label="Waiting on makers" value={c.at_makers} />
        <Stat label="Not fully started" value={c.not_started} />
      </div>}
      <Card padded={false}>
        <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search order number or party" /></div>
        <div className="toolbar toolbar-tabs">
          <SegmentedFilter value={show} onChange={setShow} options={[
            { value: "all", label: "All", count: c?.open }, { value: "late", label: "Late", count: c?.late },
            { value: "ready", label: "Ready", count: c?.ready }, { value: "at makers", label: "With makers", count: c?.at_makers },
            { value: "not started", label: "Not started", count: c?.not_started }]} />
        </div>
        <div className="flow-legend muted small">
          <span><i className="fb-ready" /> ready</span><span><i className="fb-makers" /> with makers</span><span><i className="fb-none" /> not started</span>
        </div>
        <DataTable rows={data ? rows : null} rowKey={(o) => o.guid} loading={loading} onRowClick={(o) => navigate(`/tracker/${o.guid}`)}
          columns={[
            { key: "number", label: "Order", className: () => "strong nowrap" },
            { key: "party", label: "Party" },
            { key: "due", label: "Due", render: (o) => (o.due ? niceDate(o.due) : "—"), className: (o) => `nowrap ${o.late ? "late" : ""}` },
            { key: "left", label: "Left to send", align: "right", render: (o) => `${qty(o.left)}${unit(o)}` },
            { key: "bar", label: "Where it is", render: (o) => <FlowBar o={o} /> },
            { key: "stage", label: "", render: (o) => <StageBadge o={o} /> },
          ]}
          mobileCard={(o) => (
            <div className="order-card">
              <span><strong>{o.number}</strong> {o.party}</span><span><StageBadge o={o} /></span>
              <span className="oc-meta"><FlowBar o={o} />{qty(o.left)}{unit(o)} left{o.due ? ` · due ${niceDate(o.due)}` : ""}
                {o.late ? <strong className="late"> · late</strong> : null}</span>
            </div>
          )}
          empty={<EmptyState title={data?.orders?.length ? "No order matches" : "No open orders"} />} />
      </Card>
      {data && <Materials data={data} title="Material needed for what isn't started" />}
    </>
  );
}

function Materials({ data, title }) {
  if (!data.bom_known) {
    return <Card title={title}><p className="muted small">The BOM hasn't come from Tally yet. It arrives with the bridge's daily survey.</p></Card>;
  }
  if (!data.materials.length) return null;
  return (
    <Card title={title} padded={false}
      actions={data.materials_short ? <Badge tone="bad">{data.materials_short} short</Badge> : <Badge tone="ok">Enough in stock</Badge>}>
      <DataTable rows={data.materials} rowKey={(m) => m.item}
        columns={[
          { key: "item", label: "Material", className: () => "strong" },
          { key: "need", label: "Needed", align: "right", render: (m) => `${qty(m.need)} ${m.unit}` },
          { key: "have", label: "In stock", align: "right", render: (m) => `${qty(m.have)} ${m.unit}` },
          { key: "short", label: "Short", align: "right", render: (m) => (m.short ? `${qty(m.short)} ${m.unit}` : "—"),
            className: (m) => (m.short ? "late" : "") },
        ]}
        mobileCard={(m) => (
          <div className="order-card">
            <span><strong>{m.item}</strong></span><span className={`num ${m.short ? "late" : ""}`}>{m.short ? `short ${qty(m.short)} ${m.unit}` : "enough"}</span>
            <span className="oc-meta">need {qty(m.need)} · have {qty(m.have)} {m.unit}</span>
          </div>
        )} />
      <div className="card-foot muted small">From the BOMs in Tally, for the quantities no maker holds yet, against stock in your own godowns.
        {data.no_bom ? ` ${data.no_bom} item${data.no_bom === 1 ? " has" : "s have"} no BOM in Tally, so their material isn't counted.` : ""}</div>
    </Card>
  );
}

export function TrackerDetail() {
  const { guid } = useParams();
  const { data, error, loading } = useApi(`/api/tracker/${encodeURIComponent(guid)}`);
  const o = data?.order;
  useEffect(() => { document.title = `${o?.number || "Order"} · Order tracker`; }, [o]);
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={o ? `${o.number} · ${o.party}` : "Order"} back={<Link to="/tracker" className="back">← Order tracker</Link>}
        subtitle={o ? `Ordered ${niceDate(o.date)}${o.due ? ` · due ${niceDate(o.due)}` : ""}` : ""}
        actions={o && <StageBadge o={o} />} />
      <Alert>{error}</Alert>
      {o && (
        <>
          <div className="stats">
            <Stat label="Left to send" value={`${qty(o.left)}${unit(o)}`} />
            <Stat label="Ready in godown" value={qty(o.ready)} />
            <Stat label="With makers" value={qty(o.at_makers)} />
            <Stat label="Not started" value={qty(o.not_started)} tone={o.not_started ? "late" : undefined} />
          </div>
          {o.late && <Alert tone="warn">This order is past its due date of {niceDate(o.due)}.</Alert>}
          <Card title="Each size" padded={false}>
            <DataTable rows={data.lines} rowKey={(l) => l.id}
              columns={[
                { key: "item", label: "Item", className: () => "strong" },
                { key: "size", label: "Size", render: (l) => l.size || "—" },
                { key: "left", label: "Left", align: "right", render: (l) => `${qty(l.left)} ${l.unit}` },
                { key: "ready", label: "Ready", align: "right", render: (l) => qty(l.ready) },
                { key: "where", label: "With makers", render: (l) => (l.where.length
                  ? l.where.map((w) => `${qty(w.qty)} at ${w.godown}`).join(", ") : "—") },
                { key: "not_started", label: "Not started", align: "right", render: (l) => qty(l.not_started),
                  className: (l) => (l.not_started ? "late" : "") },
              ]}
              mobileCard={(l) => (
                <div className="order-card">
                  <span><strong>{l.item}</strong>{l.size ? ` · ${l.size}` : ""}</span><span className="num">{qty(l.left)} {l.unit} left</span>
                  <span className="oc-meta">ready {qty(l.ready)}{l.where.map((w) => ` · ${qty(w.qty)} at ${w.godown}`).join("")}
                    {l.not_started ? <strong className="late"> · {qty(l.not_started)} not started</strong> : null}</span>
                </div>
              )} />
            <div className="card-foot muted small">Stock goes to the order due first. "With makers" is Tally's stock in each maker's godown.
              <Link to={`/order/${encodeURIComponent(guid)}`}> See the order itself →</Link></div>
          </Card>
          <Materials data={{ ...data, materials_short: data.materials.filter((m) => m.short).length }} title="Material for the part not started" />
        </>
      )}
    </>
  );
}
