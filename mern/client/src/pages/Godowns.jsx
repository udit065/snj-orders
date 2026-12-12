import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../hooks/useApi.js";
import { niceDate, niceTime, qty } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SearchBox, SegmentedFilter } from "../components/Filters.jsx";
import { Alert, Badge, Card, EmptyState, PageHeader, TopProgress } from "../components/ui.jsx";

const KIND_LABEL = { cutter: "Cutter", "in-house stitcher": "In-house", dyer: "Dyer", outside: "Outside maker", SNJ: "SNJ" };
const KIND_TONE = { cutter: "info", "in-house stitcher": "info", dyer: "warn", outside: "ok", SNJ: "neutral" };
const totals = (t) => Object.entries(t || {}).map(([u, n]) => `${qty(n)} ${u}`).join(" · ") || "nothing";

// Who holds what: every godown with stock, from the production vouchers in Tally.
export default function Godowns() {
  const { data, error, loading } = useApi("/api/godowns");
  const [q, setQ] = useState("");
  const [show, setShow] = useState("makers");
  const navigate = useNavigate();
  useEffect(() => { document.title = "Who holds what · SNJ Orders"; }, []);
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.godowns || []).filter((g) => (show === "all" || g.kind !== "SNJ")
      && words.every((w) => g.name.toLowerCase().includes(w)));
  }, [data, q, show]);

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Who holds what"
        subtitle={`Goods in each godown, worked out from Tally's production entries${data?.from ? ` since ${niceDate(data.from)}` : ""}.`
          + (data?.at ? ` Updated ${niceTime(data.at)}.` : "")} />
      <Card padded={false}>
        <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search maker or godown" /></div>
        <div className="toolbar toolbar-tabs">
          <SegmentedFilter value={show} onChange={setShow}
            options={[{ value: "makers", label: "Makers" }, { value: "all", label: "All godowns" }]} />
        </div>
        <Alert>{error}</Alert>
        <DataTable rows={data ? rows : null} rowKey={(g) => g.name} loading={loading}
          onRowClick={(g) => navigate(`/godowns/${encodeURIComponent(g.name)}`)}
          columns={[
            { key: "name", label: "Godown" },
            { key: "kind", label: "Kind", render: (g) => <Badge tone={KIND_TONE[g.kind]}>{KIND_LABEL[g.kind]}</Badge> },
            { key: "totals", label: "Holds", render: (g) => totals(g.totals) },
            { key: "items", label: "Items", align: "right", render: (g) => g.items },
            { key: "last", label: "Last movement", render: (g) => (g.last ? niceDate(g.last) : "—") },
          ]}
          mobileCard={(g) => (
            <div className="order-card">
              <span><strong>{g.name}</strong></span><span><Badge tone={KIND_TONE[g.kind]}>{KIND_LABEL[g.kind]}</Badge></span>
              <span className="oc-meta">{totals(g.totals)}{g.last ? ` · last ${niceDate(g.last)}` : ""}</span>
            </div>
          )}
          empty={<EmptyState title={data?.godowns?.length ? "No godown matches" : "Nothing from Tally yet"}>
            {data?.godowns?.length ? "Try another search, or show all godowns."
              : "This fills once the bridge on the Tally server has copied the production entries."}</EmptyState>} />
      </Card>
    </>
  );
}

export function GodownDetail() {
  const { name } = useParams();
  const { data, error, loading } = useApi(`/api/godowns/${encodeURIComponent(name)}`);
  useEffect(() => { document.title = `${name} · SNJ Orders`; }, [name]);
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={name} back={<Link to="/godowns" className="back">← Who holds what</Link>}
        subtitle={data ? `${KIND_LABEL[data.kind]} · holds ${totals(data.totals)}` : ""} />
      <Alert>{error}</Alert>
      <Card title="Holds now" padded={false}>
        <DataTable rows={data?.rows} rowKey={(r) => `${r.item}|${r.batch}|${r.unit}`} loading={loading}
          columns={[
            { key: "item", label: "Item" },
            { key: "batch", label: "Size / batch", render: (r) => r.batch || "—" },
            { key: "qty", label: "Quantity", align: "right", render: (r) => `${qty(r.qty)} ${r.unit}`,
              className: (r) => (r.qty < 0 ? "late" : "") },
            { key: "last", label: "Last movement", render: (r) => (r.last ? niceDate(r.last) : "opening") },
          ]}
          mobileCard={(r) => (
            <div className="order-card">
              <span><strong>{r.item}</strong></span><span className={`num ${r.qty < 0 ? "late" : ""}`}>{qty(r.qty)} {r.unit}</span>
              <span className="oc-meta">{r.batch ? `size ${r.batch}` : "no size"}{r.last ? ` · ${niceDate(r.last)}` : ""}</span>
            </div>
          )}
          empty={<EmptyState title="Holds nothing now" />} />
        {data?.rows?.some((r) => r.qty < 0) && <div className="card-foot muted small">
          Red means more went out than Tally shows coming in: an entry is missing or in the wrong godown.</div>}
      </Card>
      <Card title="Latest movements" padded={false}>
        <ul className="list">
          {(data?.recent || []).map((v) => (
            <li key={v.guid}>
              <span><strong>{v.type} {v.number}</strong>
                <span className="muted small"> · {v.lines.map((l) => `${l.side === "in" ? "+" : "−"}${qty(l.qty)} ${l.unit} ${l.item}${l.batch ? ` (${l.batch})` : ""}`).join("; ")}</span>
              </span>
              <span className="num muted small">{niceDate(v.date)}</span>
            </li>
          ))}
        </ul>
        {data && !data.recent.length && <EmptyState title="No movements copied yet" />}
      </Card>
    </>
  );
}
