import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";
import { useApi } from "../hooks/useApi.js";
import { inr, niceDate, qty } from "../format.js";
import DataTable from "../components/DataTable.jsx";
import { SearchBox, SegmentedFilter } from "../components/Filters.jsx";
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, TopProgress } from "../components/ui.jsx";
import { HisabView, periodQuery } from "./maker/MakerHome.jsx";

const KIND_LABEL = { cutter: "Cutter", stitcher: "Stitcher", fabricator: "Fabricator", dyer: "Dyer",
  presser: "Presser", packer: "Packer", other: "Other" };
const SURE = { sure: ["ok", "Names match"], check: ["warn", "Check the match"], "no ledger": ["neutral", "No Tally ledger"],
  "no godown": ["neutral", "No godown"] };
const holds = (t) => Object.entries(t || {}).map(([u, n]) => `${qty(n)} ${u}`).join(" · ") || "nothing";
const kindText = (m) => `${KIND_LABEL[m.kind] || m.kind}${m.inhouse ? " (in-house)" : ""}`;
const money = (n) => `₹${inr(Math.round(n || 0)).replace(/^₹/, "").replace(/\.00$/, "")}`;
const phoneText = (p) => (p ? `${p.slice(0, 5)} ${p.slice(5)}` : "");

// Makers: one record per cutter, stitcher, fabricator or dyer, tying their Tally godown
// (what they hold) to their Tally ledger (how they're paid), with phone and rates.
export default function Makers() {
  const { data, error, loading, reload } = useApi("/api/makers");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const navigate = useNavigate();
  useEffect(() => { document.title = "Makers · SNJ Orders"; }, []);

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.makers || []).filter((m) => (kind === "all" || m.kind === kind)
      && words.every((w) => [m.name, ...m.godowns, ...m.ledgers, m.phone].join(" ").toLowerCase().includes(w)));
  }, [data, q, kind]);
  const kinds = useMemo(() => [...new Set((data?.makers || []).map((m) => m.kind))], [data]);

  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title="Makers"
        subtitle="Everyone who cuts, stitches, dyes or presses for you. Each record links their Tally godown (what they hold) to their Tally ledger (how they're paid)." />
      <Alert>{error}</Alert>
      {data?.suggestions?.length > 0 && <Suggestions list={data.suggestions} onDone={reload} first={!data.makers.length} />}
      <Card padded={false}>
        <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search name, godown, ledger or mobile" /></div>
        {kinds.length > 1 && <div className="toolbar toolbar-tabs">
          <SegmentedFilter value={kind} onChange={setKind}
            options={[{ value: "all", label: "All" }, ...kinds.map((k) => ({ value: k, label: KIND_LABEL[k] || k }))]} />
        </div>}
        <DataTable rows={data ? rows : null} rowKey={(m) => m.id} loading={loading}
          onRowClick={(m) => navigate(`/makers/${m.id}`)}
          columns={[
            { key: "name", label: "Maker", className: () => "strong" },
            { key: "kind", label: "Does", render: kindText },
            { key: "holds", label: "Holds now", render: (m) => holds(m.holds) },
            { key: "phone", label: "Mobile", render: (m) => phoneText(m.phone) || <span className="muted">—</span> },
            { key: "rates", label: "Rates", render: (m) => (m.rates.length ? m.rates.length : <span className="muted">none</span>) },
            { key: "active", label: "", render: (m) => !m.active && <Badge tone="muted">Stopped</Badge> },
          ]}
          mobileCard={(m) => (
            <div className="order-card">
              <span><strong>{m.name}</strong></span><span className="muted small">{kindText(m)}</span>
              <span className="oc-meta">Holds {holds(m.holds)}{m.phone ? ` · ${phoneText(m.phone)}` : ""}{!m.active ? " · stopped" : ""}</span>
            </div>
          )}
          empty={<EmptyState title={data?.makers?.length ? "No maker matches" : "No makers yet"}>
            {data?.makers?.length ? "Try another search." : "Add them from the Tally suggestions above."}</EmptyState>} />
      </Card>
    </>
  );
}

// Makers worked out from Tally names. Staff tick the right ones and add them in one go.
function Suggestions({ list, onDone, first }) {
  const [picked, setPicked] = useState(() => new Set(list.filter((s) => s.sure === "sure").map((s) => s.godowns[0] || s.ledgers[0])));
  const [open, setOpen] = useState(first);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const key = (s) => s.godowns[0] || s.ledgers[0];
  const toggle = (s) => setPicked((p) => { const n = new Set(p); n.has(key(s)) ? n.delete(key(s)) : n.add(key(s)); return n; });

  const add = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api("/api/makers", { method: "POST",
        body: JSON.stringify({ makers: list.filter((s) => picked.has(key(s))).map((s) => ({ ...s, source: "tally" })) }) });
      setMsg({ tone: r.skipped.length ? "warn" : "info",
        text: `Added ${r.added} maker${r.added === 1 ? "" : "s"}.${r.skipped.length ? ` Skipped: ${r.skipped.map((x) => `${x.name} (${x.why})`).join("; ")}.` : ""}` });
      await onDone();
    } catch (e) { setMsg({ tone: "error", text: e.message }); }
    setBusy(false);
  };

  return (
    <Card title={`Found in Tally: ${list.length} maker${list.length === 1 ? "" : "s"} not added yet`} padded={false}
      actions={<Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide" : "Show"}</Button>}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {open && <>
        <div className="card-foot muted small">
          Each godown is paired with the supplier ledger whose name matches. Ticked ones match by name; check the rest before adding.
          You can fix any record after adding it.</div>
        <ul className="list picks">
          {list.map((s) => (
            <li key={key(s)}>
              <label className="pick">
                <input type="checkbox" checked={picked.has(key(s))} onChange={() => toggle(s)} />
                <span>
                  <strong>{s.name}</strong> <span className="muted small">· {kindText(s)}</span><br />
                  <span className="small">{s.godowns[0] ? `Godown ${s.godowns[0]}` : "No godown"} · {s.ledgers[0] ? `Ledger ${s.ledgers[0]}` : "no ledger"}</span>
                  {s.paid?.charged > 0 && <span className="muted small"> · billed {money(s.paid.charged)}{s.paid.how_often ? `, paid ${s.paid.how_often}` : ""}</span>}
                </span>
                <Badge tone={SURE[s.sure][0]}>{SURE[s.sure][1]}</Badge>
              </label>
            </li>
          ))}
        </ul>
        <div className="card-foot">
          <Button onClick={add} loading={busy} disabled={!picked.size}>Add {picked.size} maker{picked.size === 1 ? "" : "s"}</Button>
          <Button variant="ghost" onClick={() => setPicked(new Set(picked.size === list.length ? [] : list.map(key)))}>
            {picked.size === list.length ? "Untick all" : "Tick all"}</Button>
        </div>
      </>}
    </Card>
  );
}

export function MakerDetail() {
  const { id } = useParams();
  const { data, error, loading, reload } = useApi(`/api/makers/${id}`);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (data) setForm({ ...data.maker, rates: data.maker.rates.map((r) => ({ ...r })) }); }, [data]);
  useEffect(() => { document.title = `${data?.maker?.name || "Maker"} · SNJ Orders`; }, [data]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api(`/api/makers/${id}`, { method: "PUT", body: JSON.stringify(form) });
      setMsg({ tone: "info", text: "Saved." });
      await reload();
    } catch (err) { setMsg({ tone: "error", text: err.message }); }
    setBusy(false);
  };

  const m = data?.maker;
  return (
    <>
      <TopProgress active={loading} />
      <PageHeader title={m?.name || "Maker"} back={<Link to="/makers" className="back">← Makers</Link>}
        subtitle={m ? `${kindText(m)} · holds ${holds(data.holds)}${m.active ? "" : " · stopped"}` : ""} />
      <Alert>{error}</Alert>
      {form && (
        <Card title="Details">
          {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
          <form onSubmit={save} className="dist-form">
            <div className="form-grid">
              <Field label="Name"><input value={form.name} required onChange={(e) => set("name", e.target.value)} /></Field>
              <Field label="Does">
                <select value={form.kind} onChange={(e) => set("kind", e.target.value)}>
                  {data.kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] || k}</option>)}
                </select>
              </Field>
              <Field label="Works">
                <select value={form.inhouse ? "in" : "out"} onChange={(e) => set("inhouse", e.target.value === "in")}>
                  <option value="in">In-house (paid wages)</option><option value="out">Outside (sends a bill)</option>
                </select>
              </Field>
              <Field label="Mobile number" hint="For their phone login later">
                <input value={form.phone} inputMode="tel" placeholder="98310 40404" onChange={(e) => set("phone", e.target.value)} />
              </Field>
            </div>
            <PickList label="Tally godowns" hint="Where goods sent to them are kept in Tally" id="godowns"
              options={data.godowns} value={form.godowns} onChange={(v) => set("godowns", v)} />
            <PickList label="Tally ledgers" hint="The supplier ledger their bills and payments go to" id="ledgers"
              options={data.ledgers} value={form.ledgers} onChange={(v) => set("ledgers", v)} />
            <Rates form={form} set={set} units={data.units} />
            <div className="form-grid">
              <Field label="Status">
                <select value={form.active ? "on" : "off"} onChange={(e) => set("active", e.target.value === "on")}>
                  <option value="on">Working with us</option><option value="off">Stopped</option>
                </select>
              </Field>
              <Field label="Note" className="span-3"><input value={form.note} maxLength={500} onChange={(e) => set("note", e.target.value)} /></Field>
            </div>
            <div><Button type="submit" loading={busy}>Save changes</Button></div>
          </form>
        </Card>
      )}
      {m && <TallyCheck id={m.id} />}
      {m && <PhoneLogin maker={m} />}
      {m && <StaffHisab id={id} />}
      {data?.pay?.length > 0 && (
        <Card title={`Pay in Tally${data.pay_days ? `, last ${data.pay_days} days of entries` : ""}`} padded={false}>
          <ul className="list">
            {data.pay.map((p) => (
              <li key={p.ledger} className="stack">
                <span><strong>{p.ledger}</strong>
                  <span className="muted small"> · {p.processes.join(", ") || "no job work charges"}</span></span>
                <span className="small">Billed {money(p.charged)} · paid {money(p.paid)}
                  {p.how_often ? `, ${p.how_often}` : ""}{p.advances ? ` · ${p.advances} advance${p.advances === 1 ? "" : "s"}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {m && (
        <Card title="Holds now" padded={false}>
          <DataTable rows={data.rows} rowKey={(r) => `${r.godown}|${r.item}|${r.batch}|${r.unit}`}
            columns={[
              { key: "item", label: "Item" },
              { key: "batch", label: "Size", render: (r) => r.batch || "—" },
              ...(m.godowns.length > 1 ? [{ key: "godown", label: "Godown" }] : []),
              { key: "qty", label: "Quantity", align: "right", render: (r) => `${qty(r.qty)} ${r.unit}`,
                className: (r) => (r.qty < 0 ? "late" : "") },
            ]}
            mobileCard={(r) => (
              <div className="order-card">
                <span><strong>{r.item}</strong></span><span className={`num ${r.qty < 0 ? "late" : ""}`}>{qty(r.qty)} {r.unit}</span>
                <span className="oc-meta">{r.batch ? `size ${r.batch}` : "no size"}{m.godowns.length > 1 ? ` · ${r.godown}` : ""}</span>
              </div>
            )}
            empty={<EmptyState title={m.godowns.length ? "Holds nothing now" : "No godown linked"}>
              {m.godowns.length ? null : "Link their Tally godown above to see what they hold."}</EmptyState>} />
        </Card>
      )}
      {data?.recent?.length > 0 && (
        <Card title="Latest movements" padded={false}>
          <ul className="list">
            {data.recent.map((v) => (
              <li key={v.guid}>
                <span><strong>{v.type} {v.number}</strong>
                  <span className="muted small"> · {v.lines.map((l) => `${l.side === "in" ? "got" : "gave"} ${qty(l.qty)} ${l.unit} ${l.item}${l.batch ? ` (${l.batch})` : ""}`).join("; ")}</span>
                </span>
                <span className="num muted small">{niceDate(v.date)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// Pick Tally names from a typed list; shown as chips that can be removed.
function PickList({ label, hint, id, options, value, onChange }) {
  const [typed, setTyped] = useState("");
  const known = useMemo(() => new Set(options), [options]);
  const pick = (v) => {
    if (known.has(v)) { if (!value.includes(v)) onChange([...value, v]); setTyped(""); } else setTyped(v);
  };
  return (
    <>
      <Field label={label} hint={hint}>
        <input list={`pick-${id}`} value={typed} placeholder="Start typing the name as it is in Tally" onChange={(e) => pick(e.target.value)} />
        <datalist id={`pick-${id}`}>{options.filter((o) => !value.includes(o)).map((o) => <option key={o} value={o} />)}</datalist>
      </Field>
      <div className="chips">
        {value.map((v) => (
          <span key={v} className="chip">{v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>×</button>
          </span>
        ))}
        {!value.length && <span className="muted small">None linked</span>}
      </div>
    </>
  );
}

// Agreed rates: what they're paid per dozen or piece, for a process and (optionally) one item.
function Rates({ form, set, units }) {
  const change = (i, k, v) => set("rates", form.rates.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <fieldset className="rates">
      <legend>Rates <span className="muted small">what they're paid, e.g. stitching ₹42 a dozen</span></legend>
      {form.rates.map((r, i) => (
        <div className="rate-row" key={i}>
          <input aria-label="Work" placeholder="Work, e.g. Stitching" value={r.process} onChange={(e) => change(i, "process", e.target.value)} />
          <input aria-label="Item" placeholder="Item (blank = all)" value={r.item} onChange={(e) => change(i, "item", e.target.value)} />
          <input aria-label="Rate in rupees" inputMode="decimal" placeholder="₹" value={r.rate} onChange={(e) => change(i, "rate", e.target.value)} />
          <select aria-label="Per" value={r.per} onChange={(e) => change(i, "per", e.target.value)}>
            {units.map((u) => <option key={u} value={u}>per {u}</option>)}
          </select>
          <button type="button" className="icon-btn" aria-label="Remove rate" onClick={() => set("rates", form.rates.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <Button type="button" size="sm" variant="ghost" onClick={() => set("rates", [...form.rates, { process: "", item: "", rate: "", per: "Doz" }])}>
        + Add a rate</Button>
    </fieldset>
  );
}

// Their phone login: they sign in with the mobile above and a password staff set and tell them.
function PhoneLogin({ maker }) {
  const { data, reload } = useApi(`/api/makers/${maker.id}/login`);
  const login = data?.login;
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const save = async (active) => {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/makers/${maker.id}/login`, { method: "POST", body: JSON.stringify({ password: pw, active }) });
      setMsg({ tone: "info", text: active === false ? "Login switched off." : pw ? `Saved. ${maker.name} signs in with ${phoneText(maker.phone)} and the password you set. Tell them the password.` : "Saved." });
      setPw("");
      await reload();
    } catch (e) { setMsg({ tone: "error", text: e.message }); }
    setBusy(false);
  };
  return (
    <Card title="Phone login" actions={login && <Badge tone={login.active ? "ok" : "muted"}>{login.active ? `Signs in with ${phoneText(login.username)}` : "Switched off"}</Badge>}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {!maker.phone ? <p className="muted small">Save their mobile number above first. They sign in with it on their phone to see their work and hisab.</p> : (
        <form className="login-row" onSubmit={(e) => { e.preventDefault(); save(true); }}>
          <Field label={login ? "New password" : "Password"} hint={login ? "Leave empty to keep the old one" : "At least 6 characters; tell it to them"}>
            <input value={pw} minLength={6} required={!login} autoComplete="new-password" onChange={(e) => setPw(e.target.value)} />
          </Field>
          <div className="receive-buttons">
            <Button type="submit" loading={busy}>{login ? (login.active ? "Save" : "Switch on") : "Make login"}</Button>
            {login?.active && <Button type="button" variant="ghost" onClick={() => save(false)}>Switch off</Button>}
          </div>
        </form>
      )}
    </Card>
  );
}

// The hisab staff see, with a form to record a payment or advance.
function StaffHisab({ id }) {
  const [p, setP] = useState("this");
  const { data, error, reload } = useApi(`/api/makers/${id}/hisab${periodQuery(p)}`);
  const blank = { amount: "", kind: "payment", mode: "", date: "", note: "" };
  const [pay, setPay] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const record = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api(`/api/makers/${id}/payments`, { method: "POST", body: JSON.stringify(pay) });
      setPay(blank); setMsg({ tone: "info", text: "Payment saved." });
      await reload();
    } catch (x) { setMsg({ tone: "error", text: x.message }); }
    setBusy(false);
  };
  const remove = async (e) => {
    if (!window.confirm(`Remove this ${e.kind} of ${money(e.amount)}? Use this only for one entered by mistake.`)) return;
    try { await api(`/api/makers/${id}/payments/${e.id}`, { method: "DELETE" }); await reload(); }
    catch (x) { setMsg({ tone: "error", text: x.message }); }
  };
  return (
    <>
      <h2 className="section-title">Hisab</h2>
      <div className="toolbar-tabs plain-tabs">
        <SegmentedFilter value={p} onChange={setP} options={[{ value: "this", label: "This week" }, { value: "last", label: "Last week" },
          { value: "month", label: "This month" }, { value: "all", label: "All" }]} />
      </div>
      <Alert>{error}</Alert>
      <HisabView h={data} onRemove={remove} />
      <Card title="Record a payment">
        {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
        <form onSubmit={record} className="dist-form">
          <div className="form-grid">
            <Field label="Amount ₹"><input inputMode="decimal" required value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
            <Field label="Type">
              <select value={pay.kind} onChange={(e) => setPay({ ...pay, kind: e.target.value })}>
                <option value="payment">Payment for work</option><option value="advance">Advance</option>
              </select>
            </Field>
            <Field label="Paid by">
              <select value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>
                <option value="">Not saying</option>{(data?.modes || []).map((x) => <option key={x}>{x}</option>)}
              </select>
            </Field>
            <Field label="Paid on"><input type="date" value={pay.date || data?.today || ""} max={data?.today} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
            <Field label="Note" className="span-3"><input value={pay.note} maxLength={300} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></Field>
          </div>
          <div><Button type="submit" loading={busy}>Save payment</Button></div>
        </form>
      </Card>
    </>
  );
}

// Where this site's challans and Tally disagree about what the maker holds, item by item.
function TallyCheck({ id }) {
  const { data } = useApi(`/api/makers/${id}/check`);
  if (!data) return null;
  const s = data.score;
  const head = !data.godowns.length ? <Badge tone="neutral">No godown linked</Badge>
    : !data.uses_app ? <Badge tone="neutral">No challans yet</Badge>
      : data.rows.length ? <Badge tone="warn">{data.rows.length} difference{data.rows.length === 1 ? "" : "s"}</Badge>
        : <Badge tone="ok">Matches Tally</Badge>;
  return (
    <Card title="Matches Tally?" actions={head} padded={false}>
      {s.challans > 0 && <div className="card-foot muted small">Last 90 days: on time {s.on_time ?? "—"}{s.on_time !== null ? "%" : ""} ·
        {" "}{s.avg_days ?? "—"} days taken · short/damaged {s.lost_pct ?? "—"}{s.lost_pct !== null ? "%" : ""} · {s.late_now} late now</div>}
      {data.godowns.length > 0 && data.uses_app && data.rows.length > 0 && (
        <DataTable rows={data.rows} rowKey={(r) => `${r.item}|${r.size}|${r.unit}`}
          columns={[
            { key: "item", label: "Item" },
            { key: "size", label: "Size", render: (r) => r.size || "—" },
            { key: "app", label: "This site", align: "right", render: (r) => `${qty(r.app)} ${r.unit}` },
            { key: "tally", label: "Tally", align: "right", render: (r) => `${qty(r.tally)} ${r.unit}` },
            { key: "diff", label: "Difference", align: "right", render: (r) => `${r.diff > 0 ? "+" : ""}${qty(r.diff)}`, className: () => "late" },
          ]}
          mobileCard={(r) => (
            <div className="order-card">
              <span><strong>{r.item}</strong>{r.size ? ` · ${r.size}` : ""}</span><span className="num late">{r.diff > 0 ? "+" : ""}{qty(r.diff)} {r.unit}</span>
              <span className="oc-meta">this site {qty(r.app)} · Tally {qty(r.tally)}</span>
            </div>
          )} />
      )}
      {data.godowns.length > 0 && data.uses_app && data.rows.length > 0 && <div className="card-foot muted small">
        Plus means a challan here says the maker has it but Tally doesn't (a Job Work-Out not entered in Tally, or a return not entered here).
        Minus means Tally shows goods with the maker that no open challan here covers.</div>}
    </Card>
  );
}
