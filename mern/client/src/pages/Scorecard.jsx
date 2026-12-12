import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "../hooks/useApi.js";
import { inr } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SegmentedFilter } from "../components/Filters.jsx";
import { Alert, Badge, Card, EmptyState, PageHeader, TopProgress } from "../components/ui.jsx";

const money = (n) => `₹${inr(Math.round(n || 0)).replace(/\.00$/, "")}`;
const pct = (n) => (n === null || n === undefined ? "—" : `${n}%`);

export function TallyBadge({ m }) {
  if (!m.linked) return <Badge tone="neutral">No godown linked</Badge>;
  if (!m.uses_app) return <Badge tone="neutral">No challans yet</Badge>;
  if (!m.differences) return <Badge tone="ok">Matches Tally</Badge>;
  return <Badge tone="warn">{m.differences} difference{m.differences === 1 ? "" : "s"}</Badge>;
}

// Every maker side by side: how reliable they are, and whether this site agrees with Tally.
export default function Scorecard() {
  const [days, setDays] = useState("90");
  const { data, error, loading } = useApi(`/api/scorecard?days=${days}`);
  const navigate = useNavigate();
  useEffect(() => { document.title = "Scorecard · SNJ Orders"; }, []);
  const rows = (data?.makers || []).filter((m) => m.active || m.challans);
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Scorecard"
        subtitle="From the job work challans on this site. On time means everything came back by the due date." />
      <div className="toolbar-tabs plain-tabs">
        <SegmentedFilter value={days} onChange={setDays}
          options={[{ value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "365", label: "Last year" }]} />
      </div>
      <Alert>{error}</Alert>
      <Card padded={false}>
        <DataTable rows={data ? rows : null} rowKey={(m) => m.id} loading={loading} onRowClick={(m) => navigate(`/makers/${m.id}`)}
          columns={[
            { key: "name", label: "Maker", className: () => "strong" },
            { key: "open", label: "With them", align: "right", render: (m) => m.open },
            { key: "late_now", label: "Late now", align: "right", render: (m) => (m.late_now ? <span className="late">{m.late_now}</span> : "0") },
            { key: "on_time", label: "On time", align: "right", render: (m) => pct(m.on_time),
              className: (m) => (m.on_time !== null && m.on_time < 70 ? "late" : "") },
            { key: "avg_days", label: "Days taken", align: "right", render: (m) => (m.avg_days ?? "—") },
            { key: "lost_pct", label: "Short / damaged", align: "right", render: (m) => pct(m.lost_pct),
              className: (m) => (m.lost_pct > 2 ? "late" : "") },
            { key: "earned", label: "Earned", align: "right", render: (m) => money(m.earned) },
            { key: "tally", label: "Tally", render: (m) => <TallyBadge m={m} /> },
          ]}
          mobileCard={(m) => (
            <div className="order-card">
              <span><strong>{m.name}</strong></span><span><TallyBadge m={m} /></span>
              <span className="oc-meta">on time {pct(m.on_time)} · {m.avg_days ?? "—"} days · short/damaged {pct(m.lost_pct)}
                {m.late_now ? ` · ${m.late_now} late now` : ""} · earned {money(m.earned)}</span>
            </div>
          )}
          empty={<EmptyState title="No makers yet">Add makers on the Makers page, then send them work.</EmptyState>} />
        <div className="card-foot muted small">Red: on time below 70%, or more than 2% short or damaged.
          "Differences" means this site and Tally disagree about what the maker holds; open the maker to see which items.</div>
      </Card>
    </>
  );
}
