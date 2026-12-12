import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { useApi } from "../hooks/useApi.js";
import { inr, niceDate, qty, todayIST } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SearchBox, SegmentedFilter } from "../components/Filters.jsx";
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, Stat, TopProgress } from "../components/ui.jsx";

const PROCESSES = ["Cutting", "Stitching", "Dyeing", "Pressing", "Packing", "Printing", "Embroidery", "Alteration"];
const money = (n) => `₹${inr(Math.round(n || 0)).replace(/\.00$/, "")}`;
const amounts = (t) => Object.entries(t || {}).filter(([, n]) => n).map(([u, n]) => `${qty(n)} ${u}`).join(" · ") || "0";
const STATE = { open: ["info", "Sent"], part: ["warn", "Part back"], done: ["ok", "All back"] };

function StateBadge({ c }) {
  if (c.late) return <Badge tone="bad">{c.days_late} day{c.days_late === 1 ? "" : "s"} late</Badge>;
  const [tone, label] = STATE[c.state];
  return <Badge tone={tone}>{label}</Badge>;
}

// ---- Job work: the challans --------------------------------------------------------------

export default function Challans() {
  const [show, setShow] = useState("open");
  const { data, error, loading } = useApi(`/api/challans?show=${show}`);
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  useEffect(() => { document.title = "Job work · SNJ Orders"; }, []);
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.challans || []).filter((c) => words.every((w) =>
      [c.number, c.maker_name, c.lot_number, c.process, ...c.lines.map((l) => l.item)].join(" ").toLowerCase().includes(w)));
  }, [data, q]);

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Job work" subtitle="Work sent to makers on a challan, and what has come back."
        actions={<Button onClick={() => navigate("/challans/new")}>Send work</Button>} />
      <Card padded={false}>
        <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search maker, challan, lot or item" /></div>
        <div className="toolbar toolbar-tabs">
          <SegmentedFilter value={show} onChange={setShow}
            options={[{ value: "open", label: "With makers" }, { value: "late", label: "Late" }, { value: "all", label: "All" }]} />
        </div>
        <Alert>{error}</Alert>
        <DataTable rows={data ? rows : null} rowKey={(c) => c.id} loading={loading}
          onRowClick={(c) => navigate(`/challans/${c.id}`)}
          columns={[
            { key: "number", label: "Challan", className: () => "strong nowrap" },
            { key: "maker_name", label: "Maker" },
            { key: "process", label: "Work", render: (c) => `${c.process}${c.lot_number ? ` · ${c.lot_number}` : ""}` },
            { key: "sent", label: "Sent", render: (c) => amounts(c.sent) },
            { key: "owed", label: "Still with maker", render: (c) => amounts(c.owed) },
            { key: "due", label: "Due", render: (c) => niceDate(c.due), className: () => "nowrap" },
            { key: "state", label: "", render: (c) => <StateBadge c={c} /> },
          ]}
          mobileCard={(c) => (
            <div className="order-card">
              <span><strong>{c.maker_name}</strong></span><span><StateBadge c={c} /></span>
              <span className="oc-meta">{c.number} · {c.process}{c.lot_number ? ` · ${c.lot_number}` : ""} · owes {amounts(c.owed)} · due {niceDate(c.due)}</span>
            </div>
          )}
          empty={<EmptyState title={show === "late" ? "Nothing is late" : show === "open" ? "Nothing is with makers" : "No challans yet"}>
            {show === "all" ? "Send work to a maker to make the first challan." : null}</EmptyState>} />
      </Card>
    </>
  );
}

// Send work: maker, what work, optional lot (fills the sizes), lines, return date, rate.
export function NewChallan() {
  const { data, error } = useApi("/api/work-options");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [form, setForm] = useState({ maker: "", process: "", lot: params.get("lot") || "", date: "", days: 7, rate: "", per: "", note: "",
    lines: [{ item: "", size: "", qty: "", unit: "" }] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { document.title = "Send work · SNJ Orders"; }, []);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const units = useMemo(() => new Map((data?.items || []).map((i) => [i.name, i.unit])), [data]);
  const maker = data?.makers.find((m) => m.id === form.maker);

  // A lot fills the lines with its sizes; a maker and work fill the agreed rate.
  const fillFromLot = (lotId, d = data) => {
    const lot = d?.lots.find((l) => l.id === lotId);
    setForm((f) => ({ ...f, lot: lotId, lines: lot ? lot.sizes.map((s) => ({ item: lot.item, size: s.size, qty: s.qty, unit: lot.unit }))
      : f.lines }));
  };
  useEffect(() => { if (data && params.get("lot")) fillFromLot(params.get("lot"), data); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!maker || !form.process) return;
    const p = form.process.trim().toLowerCase();
    const item = form.lines[0]?.item;
    const rs = maker.rates.filter((r) => r.process.trim().toLowerCase() === p);
    const r = rs.find((x) => x.item && x.item === item) || rs.find((x) => !x.item);
    setForm((f) => ({ ...f, rate: r ? String(r.rate) : "", per: r ? r.per : "" }));
  }, [form.maker, form.process, form.lines[0]?.item]);  // eslint-disable-line react-hooks/exhaustive-deps

  const line = (i, k, v) => set("lines", form.lines.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, [k]: v };
    if (k === "item" && units.has(v) && !l.unit) n.unit = units.get(v);
    return n;
  }));
  const processes = [...new Set([...(maker?.rates || []).map((r) => r.process).filter(Boolean), ...PROCESSES])];

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const c = await api("/api/challans", { method: "POST", body: JSON.stringify(form) });
      navigate(`/challans/${c.id}`, { replace: true });
    } catch (x) { setErr(x.message); setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Send work" back={<Link to="/challans" className="back">← Job work</Link>}
        subtitle="Makes a job work challan. Nothing is written to Tally." />
      <Alert>{error}</Alert>
      {data && !data.makers.length && <Alert tone="info">Add your makers first, on the <Link to="/makers">Makers</Link> page.</Alert>}
      <Card>
        <Alert onClose={() => setErr(null)}>{err}</Alert>
        <form onSubmit={save} className="dist-form">
          <div className="form-grid">
            <Field label="Maker" className="span-2">
              <select value={form.maker} required onChange={(e) => set("maker", e.target.value)}>
                <option value="">Pick a maker</option>
                {(data?.makers || []).map((m) => <option key={m.id} value={m.id}>{m.name} ({m.kind})</option>)}
              </select>
            </Field>
            <Field label="Work" className="span-2">
              <input list="processes" value={form.process} required placeholder="e.g. Stitching" onChange={(e) => set("process", e.target.value)} />
              <datalist id="processes">{processes.map((p) => <option key={p} value={p} />)}</datalist>
            </Field>
            <Field label="From lot" hint="Optional. Fills in its sizes" className="span-2">
              <select value={form.lot} onChange={(e) => fillFromLot(e.target.value)}>
                <option value="">No lot</option>
                {(data?.lots || []).map((l) => <option key={l.id} value={l.id}>{l.number} · {l.item}</option>)}
              </select>
            </Field>
            <Field label="Sent on"><input type="date" value={form.date || data?.today || ""} onChange={(e) => set("date", e.target.value)} /></Field>
            <Field label="Back within" hint="Days; late after this">
              <input type="number" min="1" max="120" inputMode="numeric" value={form.days} onChange={(e) => set("days", e.target.value)} />
            </Field>
          </div>
          <fieldset className="rates">
            <legend>What is sent</legend>
            <datalist id="items">{(data?.items || []).map((i) => <option key={i.name} value={i.name} />)}</datalist>
            {form.lines.map((l, i) => (
              <div className="line-row" key={i}>
                <input aria-label="Item" list="items" placeholder="Item as in Tally" value={l.item} onChange={(e) => line(i, "item", e.target.value)} />
                <input aria-label="Size" placeholder="Size" value={l.size} onChange={(e) => line(i, "size", e.target.value)} />
                <input aria-label="Quantity" inputMode="decimal" placeholder="Qty" value={l.qty} onChange={(e) => line(i, "qty", e.target.value)} />
                <input aria-label="Unit" placeholder="Unit" value={l.unit} onChange={(e) => line(i, "unit", e.target.value)} />
                <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => set("lines", form.lines.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <Button type="button" size="sm" variant="ghost"
              onClick={() => set("lines", [...form.lines, { item: form.lines.at(-1)?.item || "", size: "", qty: "", unit: form.lines.at(-1)?.unit || "" }])}>
              + Add a line</Button>
          </fieldset>
          <div className="form-grid">
            <Field label="Rate ₹" hint={form.rate && form.per ? `Agreed rate, per ${form.per}` : "Leave empty if not agreed yet"}>
              <input inputMode="decimal" value={form.rate} onChange={(e) => set("rate", e.target.value)} />
            </Field>
            <Field label="Note" className="span-3"><input value={form.note} maxLength={500} onChange={(e) => set("note", e.target.value)} /></Field>
          </div>
          <div><Button type="submit" loading={busy}>Make challan</Button></div>
        </form>
      </Card>
    </>
  );
}

// One challan: what was sent, what came back, and a form to enter the next return.
export function ChallanDetail() {
  const { id } = useParams();
  const { data: c, error, loading, reload } = useApi(`/api/challans/${id}`);
  const navigate = useNavigate();
  const [back, setBack] = useState({});
  const [date, setDate] = useState(todayIST());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { document.title = `${c?.number || "Challan"} · SNJ Orders`; }, [c]);
  const k = (l) => `${l.item}|${l.size}`;
  const setBackVal = (l, f, v) => setBack((b) => ({ ...b, [k(l)]: { ...b[k(l)], [f]: v } }));

  const receive = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const lines = c.pending.map((l) => ({ item: l.item, size: l.size, ...back[k(l)] }));
      await api(`/api/challans/${id}/returns`, { method: "POST", body: JSON.stringify({ lines, date, note }) });
      setBack({}); setNote("");
      setMsg({ tone: "info", text: "Saved." });
      await reload();
    } catch (x) { setMsg({ tone: "error", text: x.message }); }
    setBusy(false);
  };
  const remove = async () => {
    if (!window.confirm(`Remove challan ${c.number}? Use this only for a challan made by mistake.`)) return;
    try { await api(`/api/challans/${id}`, { method: "DELETE" }); navigate("/challans", { replace: true }); }
    catch (x) { setMsg({ tone: "error", text: x.message }); }
  };
  const allBack = () => setBack(Object.fromEntries(c.pending.filter((l) => l.qty > 0).map((l) => [k(l), { ok: String(l.qty) }])));

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={c ? `${c.number} · ${c.maker_name}` : "Challan"} back={<Link to="/challans" className="back">← Job work</Link>}
        subtitle={c ? `${c.process}${c.lot_number ? ` · lot ${c.lot_number}` : ""} · sent ${niceDate(c.date)} · due ${niceDate(c.due)}` : ""}
        actions={c && <StateBadge c={c} />} />
      <Alert>{error}</Alert>
      {c && (
        <>
          <div className="stats">
            <Stat label="Sent" value={amounts(c.sent)} />
            <Stat label="Still with maker" value={amounts(c.owed)} tone={c.late ? "late" : undefined} />
            <Stat label={`Earned at ${c.rate ? `${money(c.rate)}/${c.per || "unit"}` : "no rate"}`} value={money(c.earned)} />
          </div>
          <Card title={c.state === "done" ? "Lines" : "Receive back"} padded={false}>
            {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
            <form onSubmit={receive}>
              <div className="table-wrap">
                <table className="table back-table">
                  <thead><tr><th>Item</th><th>Size</th><th className="num">Sent</th><th className="num">Back</th>
                    <th className="num">Short / damaged</th><th className="num">With maker</th>
                    {c.state !== "done" && <th className="num">Good now</th>}
                    {c.state !== "done" && <th className="num">Short now</th>}
                    {c.state !== "done" && <th className="num">Damaged now</th>}</tr></thead>
                  <tbody>
                    {c.pending.map((l) => (
                      <tr key={k(l)}>
                        <td data-label="Item"><strong>{l.item}</strong></td><td data-label="Size">{l.size || "—"}</td>
                        <td data-label="Sent" className="num">{qty(l.sent)} {l.unit}</td>
                        <td data-label="Back" className="num">{qty(l.ok)}</td>
                        <td data-label="Short / damaged" className="num">{qty(l.short)} / {qty(l.damaged)}</td>
                        <td data-label="With maker" className={`num ${l.qty > 0 && c.late ? "late" : ""}`}>{qty(l.qty)}</td>
                        {c.state !== "done" && ["ok", "short", "damaged"].map((f) => (
                          <td key={f} data-label={{ ok: "Good now", short: "Short now", damaged: "Damaged now" }[f]} className="num">
                            <input className="qty-in" inputMode="decimal" disabled={l.qty <= 0} aria-label={`${f} ${l.item} ${l.size}`}
                              value={back[k(l)]?.[f] || ""} onChange={(e) => setBackVal(l, f, e.target.value)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {c.state !== "done" && (
                <div className="card-foot receive-foot">
                  <Field label="Came back on"><input type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} /></Field>
                  <Field label="Note"><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
                  <div className="receive-buttons">
                    <Button type="submit" loading={busy}>Save return</Button>
                    <Button type="button" variant="ghost" onClick={allBack}>All came back good</Button>
                  </div>
                </div>
              )}
            </form>
          </Card>
          {c.returns.length > 0 && (
            <Card title="Returns" padded={false}>
              <ul className="list">
                {c.returns.map((r, i) => (
                  <li key={i} className="stack">
                    <span><strong>{niceDate(r.date)}</strong><span className="muted small"> · by {r.by || "—"}{r.note ? ` · ${r.note}` : ""}</span></span>
                    <span className="small">{r.lines.map((l) => `${l.item}${l.size ? ` ${l.size}` : ""}: ${qty(l.ok)} good`
                      + `${l.short ? `, ${qty(l.short)} short` : ""}${l.damaged ? `, ${qty(l.damaged)} damaged` : ""}`).join("; ")}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {c.note && <Card title="Note"><p className="small">{c.note}</p></Card>}
          {!c.returns.length && <div><Button variant="ghost" onClick={remove}>Remove this challan</Button></div>}
        </>
      )}
    </>
  );
}

// ---- Lots ----------------------------------------------------------------------------------

export function Lots() {
  const [show, setShow] = useState("open");
  const { data, error, loading, reload } = useApi(`/api/lots?show=${show === "open" ? "open" : "all"}`);
  const { data: opts } = useApi("/api/work-options");
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  useEffect(() => { document.title = "Lots · SNJ Orders"; }, []);

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Lots" subtitle="Each cutting of an item, in sizes, followed through the makers until it is all back."
        actions={!adding && <Button onClick={() => setAdding(true)}>New lot</Button>} />
      {adding && <NewLot opts={opts} onDone={async (lot) => { setAdding(false); if (lot) navigate(`/lots/${lot.id}`); else await reload(); }} />}
      <Card padded={false}>
        <div className="toolbar toolbar-tabs">
          <SegmentedFilter value={show} onChange={setShow} options={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} />
        </div>
        <Alert>{error}</Alert>
        <DataTable rows={data?.lots} rowKey={(l) => l.id} loading={loading} onRowClick={(l) => navigate(`/lots/${l.id}`)}
          columns={[
            { key: "number", label: "Lot", className: () => "strong nowrap" },
            { key: "item", label: "Item" },
            { key: "cut", label: "Cut", align: "right", render: (l) => `${qty(l.cut)} ${l.unit}` },
            { key: "not_sent", label: "Not sent", align: "right", render: (l) => qty(l.not_sent) },
            { key: "with_makers", label: "With makers", align: "right", render: (l) => qty(l.with_makers) },
            { key: "back", label: "Back", align: "right", render: (l) => qty(l.back) },
            { key: "lost", label: "Short / damaged", align: "right", render: (l) => (l.lost ? <span className="late">{qty(l.lost)}</span> : "0") },
            { key: "date", label: "Cut on", render: (l) => niceDate(l.date), className: () => "nowrap" },
          ]}
          mobileCard={(l) => (
            <div className="order-card">
              <span><strong>{l.number}</strong> {l.item}</span><span className="num">{qty(l.cut)} {l.unit}</span>
              <span className="oc-meta">with makers {qty(l.with_makers)} · back {qty(l.back)}{l.lost ? ` · lost ${qty(l.lost)}` : ""} · {niceDate(l.date)}</span>
            </div>
          )}
          empty={<EmptyState title="No lots yet">Make one when a cutting is done.</EmptyState>} />
      </Card>
    </>
  );
}

function NewLot({ opts, onDone }) {
  const [form, setForm] = useState({ item: "", unit: "", cutter: "", date: "", note: "", sizes: [{ size: "", qty: "" }] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const units = useMemo(() => new Map((opts?.items || []).map((i) => [i.name, i.unit])), [opts]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v, ...(k === "item" && units.has(v) ? { unit: units.get(v) } : {}) }));
  const size = (i, k, v) => set("sizes", form.sizes.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { onDone(await api("/api/lots", { method: "POST", body: JSON.stringify(form) })); }
    catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <Card title="New lot" actions={<Button size="sm" variant="ghost" onClick={() => onDone(null)}>Cancel</Button>}>
      <Alert onClose={() => setErr(null)}>{err}</Alert>
      <form onSubmit={save} className="dist-form">
        <div className="form-grid">
          <Field label="Item" className="span-2">
            <input list="lot-items" value={form.item} required placeholder="Item as in Tally" onChange={(e) => set("item", e.target.value)} />
            <datalist id="lot-items">{(opts?.items || []).map((i) => <option key={i.name} value={i.name} />)}</datalist>
          </Field>
          <Field label="Unit"><input value={form.unit} placeholder="Doz" onChange={(e) => set("unit", e.target.value)} /></Field>
          <Field label="Cut on"><input type="date" value={form.date || opts?.today || ""} onChange={(e) => set("date", e.target.value)} /></Field>
          <Field label="Cut by" className="span-2">
            <select value={form.cutter} onChange={(e) => set("cutter", e.target.value)}>
              <option value="">Not saying</option>
              {(opts?.makers || []).filter((m) => m.kind === "cutter").concat((opts?.makers || []).filter((m) => m.kind !== "cutter"))
                .map((m) => <option key={m.id} value={m.id}>{m.name} ({m.kind})</option>)}
            </select>
          </Field>
          <Field label="Note" className="span-2"><input value={form.note} maxLength={500} onChange={(e) => set("note", e.target.value)} /></Field>
        </div>
        <fieldset className="rates">
          <legend>Sizes</legend>
          {form.sizes.map((s, i) => (
            <div className="size-row" key={i}>
              <input aria-label="Size" placeholder="Size, e.g. 32" value={s.size} onChange={(e) => size(i, "size", e.target.value)} />
              <input aria-label="Quantity" inputMode="decimal" placeholder={`Qty${form.unit ? ` (${form.unit})` : ""}`} value={s.qty}
                onChange={(e) => size(i, "qty", e.target.value)} />
              <button type="button" className="icon-btn" aria-label="Remove size" onClick={() => set("sizes", form.sizes.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={() => set("sizes", [...form.sizes, { size: "", qty: "" }])}>+ Add a size</Button>
        </fieldset>
        <div><Button type="submit" loading={busy}>Make lot</Button></div>
      </form>
    </Card>
  );
}

export function LotDetail() {
  const { id } = useParams();
  const { data, error, loading, reload } = useApi(`/api/lots/${id}`);
  const navigate = useNavigate();
  const lot = data?.lot;
  useEffect(() => { document.title = `${lot?.number || "Lot"} · SNJ Orders`; }, [lot]);
  const close = async () => { await api(`/api/lots/${id}/close`, { method: "POST", body: JSON.stringify({ closed: !lot.closed }) }); await reload(); };

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={lot ? `${lot.number} · ${lot.item}` : "Lot"} back={<Link to="/lots" className="back">← Lots</Link>}
        subtitle={lot ? `Cut ${niceDate(lot.date)}${lot.cutter_name ? ` by ${lot.cutter_name}` : ""}${lot.closed ? " · closed" : ""}` : ""}
        actions={lot && !lot.closed && <Button onClick={() => navigate(`/challans/new?lot=${id}`)}>Send work</Button>} />
      <Alert>{error}</Alert>
      {lot && (
        <>
          <Card title="Where the pieces are" padded={false}>
            <DataTable rows={data.balance} rowKey={(s) => s.size}
              columns={[
                { key: "size", label: "Size", render: (s) => s.size || "—", className: () => "strong" },
                { key: "cut", label: "Cut", align: "right", render: (s) => `${qty(s.cut)} ${lot.unit}` },
                { key: "not_sent", label: "Not sent", align: "right", render: (s) => qty(s.not_sent), className: (s) => (s.not_sent < 0 ? "late" : "") },
                { key: "with_makers", label: "With makers", align: "right", render: (s) => qty(s.with_makers) },
                { key: "back", label: "Back good", align: "right", render: (s) => qty(s.back) },
                { key: "lost", label: "Short / damaged", align: "right", render: (s) => (s.lost ? <span className="late">{qty(s.lost)}</span> : "0") },
              ]}
              mobileCard={(s) => (
                <div className="order-card">
                  <span><strong>Size {s.size || "—"}</strong></span><span className="num">{qty(s.cut)} {lot.unit} cut</span>
                  <span className="oc-meta">not sent {qty(s.not_sent)} · with makers {qty(s.with_makers)} · back {qty(s.back)}{s.lost ? ` · lost ${qty(s.lost)}` : ""}</span>
                </div>
              )} />
            {data.balance.some((s) => s.not_sent < 0) && <div className="card-foot muted small">
              Red means more was sent than was cut: a challan line or the lot's sizes need checking.</div>}
          </Card>
          <Card title="Challans for this lot" padded={false}>
            <ul className="list">
              {data.challans.map((c) => (
                <li key={c.id}>
                  <span><Link to={`/challans/${c.id}`}><strong>{c.number}</strong></Link> {c.maker_name}
                    <span className="muted small"> · {c.process} · sent {amounts(c.sent)} · owes {amounts(c.owed)}</span></span>
                  <StateBadge c={c} />
                </li>
              ))}
            </ul>
            {!data.challans.length && <EmptyState title="Nothing sent yet" />}
          </Card>
          {lot.note && <Card title="Note"><p className="small">{lot.note}</p></Card>}
          <div><Button variant="ghost" onClick={close}>{lot.closed ? "Reopen lot" : "Close lot"}</Button></div>
        </>
      )}
    </>
  );
}
