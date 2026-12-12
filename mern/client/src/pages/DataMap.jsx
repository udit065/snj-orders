import { useEffect, useMemo, useState } from "react";
import { useApi } from "../hooks/useApi.js";
import { inr, niceDate, niceTime, qty } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SearchBox } from "../components/Filters.jsx";
import { Alert, Badge, Card, EmptyState, PageHeader, Stat, TopProgress } from "../components/ui.jsx";

const DECISION = { job_work: { tally: "Read from Tally", app: "Enter in our app" },
                   bom: { tally: "Read from Tally", excel: "From Excel" } };
const rupees = (n) => `₹${inr(n).replace(/\.00$/, "")}`;
const SHOW = 50;
const count = (n) => (n || 0).toLocaleString("en-IN");

// Step 1 of the plan: what Tally already holds, so we know what the maker app must hold itself.
export default function DataMap() {
  const { data, error, loading } = useApi("/api/data-map");
  const [q, setQ] = useState("");
  useEffect(() => { document.title = "Data map · SNJ Orders"; }, []);
  const s = data?.survey;

  const sizesByItem = useMemo(() => new Map((data?.sizes || []).map((x) => [x.item, x.sizes])), [data]);
  const groups = useMemo(() => {
    if (!s) return [];
    const by = new Map();
    for (const i of s.items) {
      const g = by.get(i.group || "(no group)") || { group: i.group || "(no group)", items: 0, batches: 0, units: new Set() };
      g.items += 1;
      if (i.batches) g.batches += 1;
      if (i.unit) g.units.add(i.unit);
      by.set(g.group, g);
    }
    return [...by.values()].sort((a, b) => b.items - a.items);
  }, [s]);
  const items = useMemo(() => {
    if (!s) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return s.items.filter((i) => words.every((w) => `${i.name} ${i.group}`.toLowerCase().includes(w)));
  }, [s, q]);

  if (!loading && data && !s) {
    return (
      <>
        <PageHeader title="Data map" subtitle="What the Tally company holds: items, sizes, makers, job work." />
        <Card><EmptyState title="Nothing from Tally yet">
          The bridge on the Tally server sends this once a day. It comes after the new bridge files are copied there.
        </EmptyState></Card>
      </>
    );
  }

  const makers = new Set(data?.likely_makers || []);
  const jobTypes = (s?.voucher_types || []).filter((v) => v.count != null).sort((a, b) => b.count - a.count);
  const thirdParty = (s?.godowns || []).filter((g) => g.with_third_party);
  const suppliers = [...(s?.creditors || [])].sort((a, b) => makers.has(b.name) - makers.has(a.name) || a.name.localeCompare(b.name));

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Data map"
        subtitle={s ? `What Tally company "${s.company || "open company"}" holds, read ${niceTime(s.read_at)}. Money is shown for makers only, never customers.`
          : "What the Tally company holds: items, sizes, makers, job work."} />
      <Alert>{error}</Alert>
      {s && <>
        <div className="stats">
          <Stat label="Items" value={count(s.items.length)}>in {count(s.stock_groups.length)} stock groups</Stat>
          <Stat label="Sizes on orders" value={count(new Set((data.sizes || []).flatMap((x) => x.sizes)).size)}>
            across {count(data.sizes?.length)} items</Stat>
          <Stat label="Godowns" value={count(s.godowns.length)}>{count(thirdParty.length)} at a third party</Stat>
          <Stat label="Suppliers" value={count(s.creditors.length)}>{count(makers.size)} look like makers</Stat>
        </div>

        <Card title="What this tells us" padded={false}>
          <ul className="list findings">
            {data.findings.map((f) => (
              <li key={f.key}>
                <span>{f.text}</span>
                <Badge tone={f.tone === "warn" ? "warn" : f.tone === "ok" ? "ok" : "info"}>
                  {DECISION[f.key]?.[data.decisions[f.key]] || (f.tone === "warn" ? "Check" : "Seen")}
                </Badge>
              </li>
            ))}
          </ul>
          {s.notes?.length > 0 && <div className="card-foot muted small">
            Tally didn't answer everything: {s.notes.join("; ")}.</div>}
        </Card>

        <Card title="Items by stock group" padded={false}>
          <DataTable rows={groups} rowKey={(g) => g.group}
            columns={[
              { key: "group", label: "Stock group" },
              { key: "items", label: "Items", align: "right", render: (g) => count(g.items) },
              { key: "batches", label: "Kept by size", align: "right", render: (g) => count(g.batches) },
              { key: "units", label: "Units", render: (g) => [...g.units].join(", ") || "—" },
            ]}
            mobileCard={(g) => (
              <div className="order-card">
                <span><strong>{g.group}</strong></span><span className="num">{count(g.items)} items</span>
                <span className="oc-meta">{count(g.batches)} kept by size · {[...g.units].join(", ") || "no unit"}</span>
              </div>
            )} />
        </Card>

        <Card title="Items" padded={false}>
          <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search item or group" /></div>
          <DataTable rows={items.slice(0, SHOW)} rowKey={(i) => i.name}
            columns={[
              { key: "name", label: "Item" },
              { key: "group", label: "Stock group", render: (i) => i.group || "—" },
              { key: "unit", label: "Unit", render: (i) => i.unit || "—" },
              { key: "sizes", label: "Sizes on orders", render: (i) => sizesByItem.get(i.name)?.join(", ") || "—" },
            ]}
            mobileCard={(i) => (
              <div className="order-card">
                <span><strong>{i.name}</strong></span><span className="muted small">{i.unit}</span>
                <span className="oc-meta">{i.group || "no group"}{sizesByItem.has(i.name) && ` · sizes ${sizesByItem.get(i.name).join(", ")}`}</span>
              </div>
            )}
            empty={<EmptyState title="No item matches">Try fewer words.</EmptyState>} />
          {items.length > SHOW && <div className="card-foot muted small">
            Showing {SHOW} of {count(items.length)}. Search to find the rest.</div>}
        </Card>

        {s.flows?.length > 0 && <Card title={`How goods move, ${s.flow_days} days to ${niceDate(s.last_entry) || "today"}`} padded={false}>
          <ul className="list flows">
            {s.flows.map((f) => (
              <li key={f.name}>
                <div className="grow">
                  <strong>{f.name}</strong> <span className="muted small">· {count(f.vouchers)} vouchers{f.units.length ? ` in ${f.units.join(", ")}` : ""}</span>
                  {f.parties.length > 0 && <div className="small">Parties: {f.parties.slice(0, 5).map(([n, c]) => `${n} (${c})`).join(", ")}</div>}
                  {(f.from.length > 0 || f.to.length > 0) && <div className="small">
                    {f.from.length > 0 && <>From {f.from.slice(0, 3).map(([n]) => n).join(", ")}</>}
                    {f.from.length > 0 && f.to.length > 0 && " → "}
                    {f.to.length > 0 && <>to {f.to.slice(0, 3).map(([n]) => n).join(", ")}</>}</div>}
                  <div className="small muted">
                    {f.items_out.length > 0 && <>Uses {f.items_out.slice(0, 2).map(([n]) => n).join(", ")}. </>}
                    {f.items_in.length > 0 && <>Makes {f.items_in.slice(0, 2).map(([n]) => n).join(", ")}.</>}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>}

        <Card title={`Production voucher types, last ${s.days} days`} padded={false}>
          {jobTypes.length ? (
            <DataTable rows={jobTypes} rowKey={(v) => v.name}
              columns={[
                { key: "name", label: "Voucher type" },
                { key: "base", label: "Tally's kind" },
                { key: "count", label: "Entered", align: "right", render: (v) => (v.count == null ? "—" : count(v.count)) },
              ]}
              mobileCard={(v) => (
                <div className="order-card">
                  <span><strong>{v.name}</strong></span><span className="num">{v.count == null ? "—" : `${count(v.count)} entered`}</span>
                  {v.base !== v.name && <span className="oc-meta">Tally's kind: {v.base}</span>}
                </div>
              )} />
          ) : <EmptyState title="No job work voucher types">Lots sent to makers aren't recorded in Tally.</EmptyState>}
        </Card>

        {s.makers_ok && <Card title={`Makers and how they're paid, ${s.money_days || s.days} days to ${niceDate(s.last_entry) || "today"}`} padded={false}>
          <DataTable rows={s.makers} rowKey={(m) => m.name}
            columns={[
              { key: "name", label: "Maker" },
              { key: "processes", label: "Charged as", render: (m) => m.processes.join(", ") || "—" },
              { key: "charged", label: "Job work ₹", align: "right", render: (m) => (m.charges ? inr(m.charged) : "—") },
              { key: "paid", label: "Paid ₹", align: "right", render: (m) => (m.payments ? inr(m.paid) : "—") },
              { key: "often", label: "Paid", render: (m) => (m.pay_gap_days ? `${m.paid_how_often} (~${m.pay_gap_days} days)` : m.paid_how_often) },
              { key: "advances", label: "Advances", align: "right", render: (m) => (m.advances ? count(m.advances) : "—") },
            ]}
            mobileCard={(m) => (
              <div className="order-card">
                <span><strong>{m.name}</strong></span><span className="num">{m.payments ? rupees(m.paid) : "—"}</span>
                <span className="oc-meta">{m.processes.join(", ") || "no job work charge"}
                  {` · paid ${m.paid_how_often}`}{m.advances ? ` · ${m.advances} advances` : ""}</span>
              </div>
            )}
            empty={<EmptyState title="No makers found in Tally">Their names must come from the Excel sheets.</EmptyState>} />
          {s.charge_samples?.length > 0 && <ul className="list">
            {s.charge_samples.map((c, i) => (
              <li key={i}><span>{c.narration}<span className="muted small"> · {c.party || c.ledger}</span></span>
                <span className="num muted small">{niceDate(c.date)}</span></li>
            ))}
          </ul>}
        </Card>}

        <div className="home-grid">
          <Card title="Godowns" padded={false}>
            <ul className="list">
              {s.godowns.map((g) => (
                <li key={g.name}><span>{g.name}</span>
                  {g.with_third_party ? <Badge tone="info">At a third party</Badge>
                    : g.third_party_stock ? <Badge>Others' stock with us</Badge> : null}</li>
              ))}
            </ul>
          </Card>
          <Card title="Suppliers" padded={false}>
            <ul className="list">
              {suppliers.slice(0, SHOW).map((c) => (
                <li key={c.name}><span>{c.name}<span className="muted small"> · {c.group}</span></span>
                  {makers.has(c.name) && <Badge tone="info">Maker?</Badge>}</li>
              ))}
            </ul>
            {suppliers.length > SHOW && <div className="card-foot muted small">
              Showing {SHOW} of {count(suppliers.length)}, likely makers first.</div>}
          </Card>
        </div>

        {s.bom?.length > 0 && <Card title="Bills of material in Tally" padded={false}>
          <ul className="list">
            {s.bom.slice(0, 20).map((b) => (
              <li key={b.item}><span><strong>{b.item}</strong>
                <span className="muted small"> · per {qty(b.per_qty)} {b.per_unit}: {b.components.map((c) => `${c.item} ${qty(c.qty)} ${c.unit}`).join(", ")}</span></span></li>
            ))}
          </ul>
        </Card>}
      </>}
    </>
  );
}
