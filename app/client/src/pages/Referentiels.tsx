import { ReactNode, useState } from "react";
import { NavLink, useParams } from "react-router-dom";
import { Lock, Search } from "lucide-react";
import { api, fdate, fdatetime, j, norm } from "../lib";
import { Collab, useStore } from "../store";
import { ActionButton, Badge } from "../components/ui";
import Sources from "./Sources";

const TABS: [string, string][] = [
  ["sources", "Sources PDC squad"],
  ["collaborateurs", "Collaborateurs"],
  ["activites", "Contrats & projets"],
  ["organisation", "Squads, DP & clients"],
  ["parametres", "Paramètres"],
];

export default function Referentiels() {
  const { tab = "sources" } = useParams();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Référentiels &amp; sources</h1>
          <p className="muted">Tout vient des fichiers PDC squad : rien n'est saisi dans l'application.</p>
        </div>
      </header>
      <nav className="tabs" aria-label="Rubriques">
        {TABS.map(([k, l]) => <NavLink key={k} to={`/referentiels/${k}`} className={() => (tab === k ? "on" : "")}>{l}</NavLink>)}
      </nav>
      {tab !== "sources" && tab !== "parametres" && (
        <div className="note readonly"><Lock size={16} /> Lecture seule : ces données viennent des PDC squad. Pour corriger, modifiez le fichier de la squad, puis lancez un scan (<NavLink to="/referentiels/sources">Sources PDC squad</NavLink>).</div>
      )}
      {tab === "sources" && <Sources />}
      {tab === "collaborateurs" && <Collabs />}
      {tab === "activites" && <Activities />}
      {tab === "organisation" && <Organisation />}
      {tab === "parametres" && <Settings />}
    </div>
  );
}

function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <div className="g-empty">Aucun élément.</div>}
    </div>
  );
}

function Toolbar({ q, setQ, children }: { q: string; setQ: (s: string) => void; children?: ReactNode }) {
  return (
    <div className="toolbar">
      <label className="search"><Search size={16} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher…" aria-label="Rechercher" /></label>
      {children}
    </div>
  );
}

// -- collaborateurs --------------------------------------------------------------

function Collabs() {
  const { data, plan } = useStore();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [squad, setSquad] = useState("all");
  const list = data.collabs.filter((c) => (kind === "all" || c.kind === kind) && (squad === "all" || String(c.squad_id) === squad)
    && norm(`${c.matricule} ${c.prenom} ${c.nom} ${c.profil} ${c.skills}`).includes(norm(q)));
  return (
    <>
      <Toolbar q={q} setQ={setQ}>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type"><option value="all">Tous ({data.collabs.length})</option><option value="equipe">Équipes DP</option><option value="volant">Volants</option></select>
        <select value={squad} onChange={(e) => setSquad(e.target.value)} aria-label="Squad"><option value="all">Toutes les squads</option>{data.squads.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      </Toolbar>
      <Table head={["Matricule", "Nom", "Profil", "Compétences", "Squad", "Rattachement", "Quotité", "Arrivée", "Départ", "Source"]} empty={!list.length}>
        {list.map((c) => (
          <tr key={c.id}>
            <td className="mono">{c.matricule}</td><td><strong>{c.prenom} {c.nom}</strong></td><td>{c.profil}</td><td className="small">{c.skills}</td>
            <td>{plan.squads.get(c.squad_id ?? 0)?.name}</td>
            <td>{c.kind === "volant" ? <Badge kind="blue">Volant</Badge> : plan.dps.get(c.dp_id ?? 0)?.name ?? "—"}</td>
            <td className="num">{Math.round(c.quotite * 100)} %</td><td>{c.arrive ? fdate(Date.parse(c.arrive) / 1000) : ""}</td>
            <td>{c.depart ? fdate(Date.parse(c.depart) / 1000) : ""}</td>
            <td className="small muted">{c.src}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

// -- contrats & projets --------------------------------------------------------------

function Activities() {
  const { data, plan, ac } = useStore();
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const list = data.activities.filter((a) => (type === "all" || a.type === type) && norm(`${plan.clientName(a)} ${a.label}`).includes(norm(q)));
  return (
    <>
      <Toolbar q={q} setQ={setQ}>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="all">Tous types</option><option value="RUN">RUN</option><option value="BUILD">BUILD</option><option value="INTERNE">Interne</option></select>
      </Toolbar>
      <Table head={["Client", "Libellé", "Type", "DP", "Squad(s)", "Affectés", "Non couvert (horizon)"]} empty={!list.length}>
        {list.map((a) => (
          <tr key={a.id}>
            <td><strong>{plan.clientName(a)}</strong></td><td>{a.label}</td><td><span className={`chip ${a.type}`}>{a.type}</span></td>
            <td>{plan.dps.get(a.dp_id ?? 0)?.name ?? "—"}</td><td className="small">{a.squads.join(", ")}</td>
            <td className="num">{plan.byAct.get(a.id)?.size ?? 0}</td>
            <td className="num">{ac.get(a.id)?.ncSum ? <span className="red">{j(ac.get(a.id)!.ncSum)} j</span> : ""}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

// -- squads, DP, clients ---------------------------------------------------------------

function Organisation() {
  const { data } = useStore();
  const n = (f: (c: Collab) => boolean) => data.collabs.filter(f).length;
  const stale = (ts: number | null) => !ts || Date.now() / 1000 - ts > data.settings.stale_days * 86400;
  return (
    <div className="stack">
      <div className="two-cols">
        <section>
          <div className="section-head"><h2>Squads</h2></div>
          <Table head={["Squad", "Collaborateurs", "dont volants", "Fichier", "Mise à jour"]} empty={!data.squads.length}>
            {data.squads.map((s) => (
              <tr key={s.id}><td><strong>{s.name}</strong></td><td className="num">{n((c) => c.squad_id === s.id)}</td><td className="num">{n((c) => c.squad_id === s.id && c.kind === "volant")}</td>
                <td className="mono small">{s.file}</td>
                <td>{stale(s.last_update) ? <Badge kind="amber">{fdate(s.last_update)}</Badge> : fdate(s.last_update)}</td></tr>
            ))}
          </Table>
        </section>
        <section>
          <div className="section-head"><h2>Directeurs de projet</h2></div>
          <Table head={["DP", "Équipe", "Contrats & projets", "Dernière actualisation"]} empty={!data.dps.length}>
            {data.dps.map((d) => (
              <tr key={d.id}><td><strong>{d.name}</strong></td>
                <td className="num">{n((c) => c.dp_id === d.id && c.kind === "equipe")}</td>
                <td className="num">{data.activities.filter((a) => a.dp_id === d.id).length}</td>
                <td>{fdatetime(d.last_update)}</td></tr>
            ))}
          </Table>
          <p className="hint">DP = colonne « DP » des onglets Équipe et Plan. Dernière actualisation = date de mise à jour du plus récent PDC squad qui le cite.</p>
        </section>
      </div>
      <section>
        <div className="section-head"><h2>Clients</h2></div>
        <Table head={["Client", "Contrats & projets"]} empty={!data.clients.length}>
          {data.clients.map((c) => <tr key={c.id}><td><strong>{c.name}</strong></td><td className="num">{data.activities.filter((a) => a.client_id === c.id).length}</td></tr>)}
        </Table>
      </section>
    </div>
  );
}

// -- paramètres ----------------------------------------------------------------------

function Settings() {
  const { data, reload } = useStore();
  const [start, setStart] = useState(data.settings.horizon_start ?? "");
  const [len, setLen] = useState(String(data.settings.horizon_len));
  const [stale, setStale] = useState(String(data.settings.stale_days));
  return (
    <div className="stack">
      <section className="card stack-sm">
        <h2>Horizon et contrôles</h2>
        <div className="row-wrap">
          <label className="field">Premier mois affiché
            <input type="month" value={start} onChange={(e) => setStart(e.target.value)} />
            <small className="muted">Vide = mois en cours (horizon glissant).</small>
          </label>
          <label className="field">Nombre de mois
            <select value={len} onChange={(e) => setLen(e.target.value)}>{["6", "12", "18", "24"].map((v) => <option key={v} value={v}>{v} mois</option>)}</select>
          </label>
          <label className="field">PDC squad « non actualisé » après (jours)
            <input inputMode="numeric" value={stale} onChange={(e) => setStale(e.target.value)} />
          </label>
        </div>
        <div><ActionButton className="btn primary" ok="Paramètres enregistrés" onClick={async () => {
          await api("/api/config", { method: "PUT", body: { horizonStart: start || null, horizonLen: Number(len), staleDays: Number(stale) || 30 } });
          await reload();
        }}>Enregistrer</ActionButton></div>
      </section>
      <section className="card stack-sm">
        <h2>Calendrier de l'horizon</h2>
        <p className="muted">Jours ouvrés = lundi au vendredi, jours fériés de France métropolitaine déduits. Capacité : celle de l'onglet CAPACITES du PDC squad quand il la donne ; sinon jours ouvrés de présence × quotité, moins les indisponibilités (onglet Absences du format simple).</p>
        <Table head={["Mois", "Jours ouvrés", "Jours fériés"]}>
          {data.months.map((m) => <tr key={m.key}><td>{m.label}</td><td className="num">{m.wd}</td><td className="small">{m.holidays.map((h) => `${h.name} (${fdate(Date.parse(h.date) / 1000)})`).join(" · ")}</td></tr>)}
        </Table>
      </section>
    </div>
  );
}
