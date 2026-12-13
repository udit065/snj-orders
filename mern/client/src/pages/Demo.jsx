import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApi } from "../hooks/useApi.js";
import { niceTime } from "../format.js";
import { Alert, Badge, Button, Card, PageHeader, Skeleton } from "../components/ui.jsx";

const ROLE = { distributor: "Distributor", maker: "Maker" };

// One click makes trial logins and sample work from the real Tally names; one click removes it.
// Nothing here goes to Tally: it lives only in the website's database.
export default function Demo() {
  const { data, error, loading, reload } = useApi("/api/demo");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => { document.title = "Demo data · SNJ Orders"; }, []);

  async function run(method) {
    if (method === "DELETE" && !window.confirm("Remove all demo logins, makers, lots, challans and payments?")) return;
    setBusy(method); setProblem("");
    try {
      const out = await api("/api/demo", { method });
      setPassword(out.password || "");
      await reload();
    } catch (e) { setProblem(e.message); }
    setBusy("");
  }

  return (
    <>
      <PageHeader title="Demo data" subtitle="Try the app with sample logins and work. It stays on this website and never goes into Tally." />
      {error && <Alert>{error}</Alert>}
      {problem && <Alert onClose={() => setProblem("")}>{problem}</Alert>}
      {!data && loading ? <Card><Skeleton height={60} /></Card> : data && !data.loaded ? (
        <Card title="Load demo data">
          <p>Makes, using your real Tally customer, godown and item names:</p>
          <ul className="demo-list">
            <li>2 distributor logins, each seeing 2 Tally customers</li>
            <li>2 makers (a cutter and a stitcher) with rates and phone logins</li>
            <li>1 lot, 3 job work challans (one done, one part back and late, one just sent) and an advance</li>
          </ul>
          <Button onClick={() => run("POST")} loading={busy === "POST"}>Load demo data</Button>
        </Card>
      ) : data && (
        <>
          {password && (
            <Alert tone="info">Password for every demo login: <strong className="demo-pw">{password}</strong>. Note it now; it is shown only once.</Alert>
          )}
          <Card title="Demo logins" actions={<Badge tone="info">Loaded {niceTime(data.at)}</Badge>} padded={false}>
            <table className="table">
              <thead><tr><th>Mobile</th><th>Who</th><th>Sees</th></tr></thead>
              <tbody>
                {data.logins.map((u) => (
                  <tr key={u.username}>
                    <td className="mono">{u.username}</td>
                    <td>{u.name} <Badge tone={u.role === "maker" ? "warn" : "info"}>{ROLE[u.role] || u.role}</Badge></td>
                    <td className="small">{u.role === "maker" ? "Their work and hisab" : u.parties.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card title="Remove demo data">
            <p className="muted">Deletes only what this button made: {data.counts.makers} makers, {data.counts.lots} lot,{" "}
              {data.counts.challans} challans, {data.counts.payments} payment and the logins above. Your real records stay.</p>
            <Button variant="secondary" onClick={() => run("DELETE")} loading={busy === "DELETE"}>Remove demo data</Button>
          </Card>
        </>
      )}
    </>
  );
}
