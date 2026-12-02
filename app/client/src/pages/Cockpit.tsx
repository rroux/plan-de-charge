import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Download } from "lucide-react";
import { ago, daysSince, download, j, pct } from "../lib";
import { Collab, useStore } from "../store";
import { ActionButton, Badge } from "../components/ui";

export default function Cockpit() {
  const { data, plan, me, cc, ac } = useStore();
  const months = plan.months;
  const M = plan.M;
  const [sel, setSel] = useState(0);
  const [squad, setSquad] = useState("all");
  const [dp, setDp] = useState(me.role === "dp" ? String(me.dp_id) : "all");
  const [client, setClient] = useState("all");

  // Côté capacité : les collaborateurs ; côté demande : les contrats et projets.
  const S = useMemo(() => {
    const collabs = [...plan.collabs.values()].filter((c) =>
      (squad === "all" || String(c.squad_id) === squad) && (dp === "all" || (c.kind === "equipe" && String(c.dp_id) === dp)));
    const volants = [...plan.collabs.values()].filter((c) => c.kind === "volant" && (squad === "all" || String(c.squad_id) === squad));
    const acts = [...plan.acts.values()].filter((a) =>
      (squad === "all" || String(a.squad_id) === squad) && (dp === "all" || String(a.dp_id) === dp || (a.type === "INTERNE" && dp !== "all"))
      && (client === "all" || String(a.client_id) === client));
    const z = () => Array(M).fill(0) as number[];
    const r = { capN: z(), tot: z(), free: z(), hot: z(), run: z(), build: z(), int: z(), nc: z(), volFree: z(), unset: z() };
    for (const c of collabs) {
      const k = cc.get(c.id)!;
      for (let i = 0; i < M; i++) {
        r.capN[i] += k.capN[i]; r.tot[i] += k.tot[i];
        r.free[i] += Math.max(0, k.dispo[i]); r.hot[i] += Math.max(0, -k.dispo[i]);
      }
    }
    for (const c of volants) { const k = cc.get(c.id)!; for (let i = 0; i < M; i++) r.volFree[i] += Math.max(0, k.dispo[i]); }
    for (const a of acts) {
      const x = ac.get(a.id)!;
      for (let i = 0; i < M; i++) {
        if (x.off[i]) continue;
        if (a.type === "INTERNE") { r.int[i] += x.aff[i]; continue; }
        if (x.need[i] === null && a.status !== "termine") r.unset[i]++;
        (a.type === "RUN" ? r.run : r.build)[i] += x.need[i] ?? 0;
        r.nc[i] += x.nc[i];
      }
    }
    if (dp !== "all" && squad === "all") {
      // Les activités internes d'un DP = celles de son équipe.
      r.int = r.int.map(() => 0);
      for (const c of collabs) { const k = cc.get(c.id)!; for (let i = 0; i < M; i++) r.int[i] += k.int[i]; }
    }
    return { ...r, collabs, volants, acts, n: collabs.filter((c) => c.active).length };
  }, [plan, cc, ac, squad, dp, client, M]);

  const i = sel;
  const capOk = client === "all";
  const demand = (k: number) => S.run[k] + S.build[k] + S.int[k];
  const residual = S.capN[i] - S.tot[i];
  const max = Math.max(...months.map((_, k) => Math.max(demand(k), capOk ? S.capN[k] : 0)), 1) * 1.08;
  const H = 240;
  const px = (v: number) => `${(v / max) * H}px`;

  const top = S.acts.filter((a) => a.type !== "INTERNE" && ac.get(a.id)!.nc[i] > 0)
    .sort((a, b) => ac.get(b.id)!.nc[i] - ac.get(a.id)!.nc[i]).slice(0, 6);
  const hot = S.collabs.filter((c) => (cc.get(c.id)!.taux[i] ?? 0) > 1.05).sort((a, b) => (cc.get(b.id)!.taux[i] ?? 0) - (cc.get(a.id)!.taux[i] ?? 0));
  const unset = S.acts.filter((a) => a.type !== "INTERNE" && a.status !== "termine" && !ac.get(a.id)!.off[i] && ac.get(a.id)!.need[i] === null);
  const staleDps = data.dps.filter((d) => d.active && daysSince(d.last_update) > data.settings.stale_days && (dp === "all" || String(d.id) === dp));
  const freeVol = S.volants.filter((c) => cc.get(c.id)!.dispo[i] >= 2).sort((a, b) => cc.get(b.id)!.dispo[i] - cc.get(a.id)!.dispo[i]);
  const name = (c: Collab) => plan.collabName(c);

  const Kpi = ({ l, v, cls = "", t }: { l: string; v: string; cls?: string; t?: string }) => (
    <div className="kv" title={t}><span>{l}</span><strong className={cls}>{v}</strong></div>
  );
  const na = "—";

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Cockpit</h1>
          <p className="muted">{me.role === "dp" ? `Périmètre de ${me.dp_name}` : `${plan.collabs.size} collaborateurs · ${data.squads.length} squads · ${data.clients.length} clients · ${data.dps.length} DP`}</p>
        </div>
        <div className="filters">
          <label>Mois<select value={sel} onChange={(e) => setSel(Number(e.target.value))}>{months.map((m, k) => <option key={m.key} value={k}>{m.label}</option>)}</select></label>
          <label>Squad<select value={squad} onChange={(e) => setSquad(e.target.value)}><option value="all">Toutes</option>{data.squads.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          {me.role !== "dp" && <label>DP<select value={dp} onChange={(e) => setDp(e.target.value)}><option value="all">Tous</option>{data.dps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
          <label>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="all">Tous</option>{data.clients.filter((c) => [...plan.acts.values()].some((a) => a.client_id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        </div>
      </header>

      <section className="kgroups" aria-label={`Indicateurs ${months[i].label}`}>
        <div className="card kgroup">
          <h3>Capacité</h3>
          <Kpi l="Effectif actif" v={capOk ? String(S.n) : na} />
          <Kpi l="Capacité nette" v={capOk ? `${j(S.capN[i])} j` : na} />
          <Kpi l="Capacité résiduelle nette" v={capOk ? `${residual > 0 ? "+" : ""}${j(residual)} j` : na} cls={residual < 0 ? "red" : "green"} t="Capacité nette − charge totale affectée" />
        </div>
        <div className="card kgroup">
          <h3>Demande</h3>
          <Kpi l="Besoin RUN" v={`${j(S.run[i])} j`} />
          <Kpi l="Besoin BUILD" v={`${j(S.build[i])} j`} />
          <Kpi l="Charge interne" v={`${j(S.int[i])} j`} t="Activités internes : jours affectés" />
        </div>
        <div className="card kgroup">
          <h3>Affectation</h3>
          <Kpi l="Charge totale affectée" v={capOk ? `${j(S.tot[i])} j` : na} t="RUN + BUILD + interne" />
          <Kpi l="Taux de charge" v={capOk ? pct(S.capN[i] ? S.tot[i] / S.capN[i] : null) : na} />
          <Kpi l="Besoins non couverts" v={`${j(S.nc[i])} j`} cls="red" t="Calculés contrat par contrat et mois par mois, sans compensation" />
        </div>
        <div className="card kgroup">
          <h3>Individuel</h3>
          <Kpi l="Disponibilités individuelles" v={capOk ? `${j(S.free[i])} j` : na} cls="blue" />
          <Kpi l="Surcharges individuelles" v={capOk ? `${j(S.hot[i])} j` : na} cls="red" />
          <Kpi l="Disponibilités des volants" v={`${j(S.volFree[i])} j`} cls="blue" />
        </div>
      </section>
      {!capOk && <p className="hint">Avec un filtre client, les indicateurs de capacité ne sont pas pertinents (un collaborateur travaille pour plusieurs clients).</p>}

      {capOk && residual > 0 && S.nc[i] > 0 && (
        <div className="note" role="note">
          <AlertTriangle size={18} />
          <span>Capacité résiduelle positive (+{j(residual)} j) mais {j(S.nc[i])} j de besoins non couverts : les disponibilités ne sont pas sur les bonnes équipes ou les bonnes compétences.
            {S.volFree[i] > 0 && ` ${j(S.volFree[i])} j de volants restent affectables.`}</span>
        </div>
      )}

      <div className="cockpit-cols">
        <section className="card chart-card" aria-label="Demande et capacité sur l'horizon">
          <div className="chart-head">
            <h2>Demande mensuelle face à la capacité nette (j-h)</h2>
            <div className="chart-legend">
              <span><i className="c-run" />Besoin RUN</span><span><i className="c-build" />Besoin BUILD</span><span><i className="c-int" />Interne</span>
              {capOk && <span><i className="c-cap" />Capacité nette</span>}
            </div>
          </div>
          <div className="chart-scroll">
            <div className="chart">
              {months.map((m, k) => {
                const dem = demand(k), over = capOk && dem > S.capN[k];
                return (
                  <button key={m.key} type="button" className={`col ${k === sel ? "on" : ""}`} onClick={() => setSel(k)}
                    aria-label={`${m.label} : demande ${j(dem)} j${capOk ? `, capacité nette ${j(S.capN[k])} j` : ""}`}
                    title={`${m.label}\nBesoin RUN ${j(S.run[k])} j · BUILD ${j(S.build[k])} j · interne ${j(S.int[k])} j${capOk ? `\nCapacité nette ${j(S.capN[k])} j` : ""}\nNon couvert ${j(S.nc[k])} j`}>
                    <div className="bars" style={{ height: H }}>
                      <div className="seg-run" style={{ height: px(S.run[k]), bottom: 0 }} />
                      <div className="seg-build" style={{ height: px(S.build[k]), bottom: px(S.run[k]) }} />
                      <div className="seg-int" style={{ height: px(S.int[k]), bottom: px(S.run[k] + S.build[k]) }} />
                      {capOk && <div className="cap" style={{ bottom: px(S.capN[k]) }} />}
                      {over && <span className="over" style={{ bottom: `calc(${px(Math.max(dem, S.capN[k]))} + 4px)` }}>+{j(dem - S.capN[k])}</span>}
                    </div>
                    <span className="col-l">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="strip">
            <div><span>Capacité nette · {months[i].label}</span><strong>{capOk ? `${j(S.capN[i])} j` : na}</strong></div>
            <div><span>Demande totale</span><strong>{j(demand(i))} j</strong></div>
            <div><span>dont BUILD</span><strong>{j(S.build[i])} j</strong></div>
            <div><span>Non couvert (Σ activités)</span><strong className="red">{j(S.nc[i])} j</strong></div>
            <div title="Capacité nette − demande totale : la place pour un nouveau BUILD"><span>Marge d'absorption</span>
              <strong className={capOk ? (S.capN[i] - demand(i) < 0 ? "red" : "green") : ""}>{capOk ? `${S.capN[i] - demand(i) > 0 ? "+" : ""}${j(S.capN[i] - demand(i))} j` : na}</strong></div>
          </div>
          <p className="hint">Cliquez une colonne pour changer de mois. Marge d'absorption = capacité nette − demande totale (besoins RUN et BUILD + interne) : c'est la réponse à « puis-je prendre un nouveau BUILD ? ».
            {S.unset[i] > 0 && ` ${S.unset[i]} contrat(s) ou projet(s) sans besoin renseigné ce mois-ci ne sont pas comptés dans la demande.`}</p>
        </section>

        <aside className="card attention" aria-label="Points d'attention">
          <div className="att-head">Points d'attention · {months[i].label}</div>
          {top.map((a) => (
            <Link key={a.id} to={`/plan?q=${encodeURIComponent(plan.clientName(a))}&act=${a.id}`} className="att">
              <Badge kind="red">{a.type}</Badge>
              <div><strong>{plan.clientName(a)} · {a.label}</strong><span>{j(ac.get(a.id)!.nc[i])} j non couverts · {a.dp_id ? plan.dps.get(a.dp_id)?.name : "—"}</span></div>
            </Link>
          ))}
          {hot.length > 0 && (
            <Link to="/capacite" className="att">
              <Badge kind="amber">Surcharge</Badge>
              <div><strong>{hot.length} collaborateur(s) au-delà de 105 %</strong><span>{hot.slice(0, 3).map((c) => `${name(c)} ${pct(cc.get(c.id)!.taux[i])}`).join(" · ")}</span></div>
            </Link>
          )}
          {unset.length > 0 && (
            <div className="att">
              <Badge kind="amber">Sans prév.</Badge>
              <div><strong>{unset.length} contrat(s) ou projet(s) sans besoin renseigné</strong><span>{unset.slice(0, 3).map((a) => plan.clientName(a)).join(" · ")}{unset.length > 3 ? "…" : ""}</span></div>
            </div>
          )}
          {staleDps.length > 0 && (
            <div className="att">
              <Badge kind="amber">À jour ?</Badge>
              <div><strong>Prévisions non actualisées depuis {data.settings.stale_days} j</strong><span>{staleDps.map((d) => `${d.name} (${ago(d.last_update)})`).join(" · ")}</span></div>
            </div>
          )}
          {freeVol.length > 0 && (
            <Link to="/capacite" className="att">
              <Badge kind="blue">Volants</Badge>
              <div><strong>{freeVol.length} volant(s) avec au moins 2 j libres</strong><span>{freeVol.slice(0, 4).map((c) => `${name(c)} ${j(cc.get(c.id)!.dispo[i])} j`).join(" · ")}</span></div>
            </Link>
          )}
          {!top.length && !hot.length && !unset.length && !staleDps.length && <div className="att"><Badge kind="green">OK</Badge><div><strong>Rien à signaler ce mois-ci</strong></div></div>}
          <div className="att-foot">
            <ActionButton className="btn block" onClick={() => download("/api/export/staffing.xlsx")}><Download size={16} /> Exporter les besoins non couverts (staffing)</ActionButton>
          </div>
        </aside>
      </div>
    </div>
  );
}
