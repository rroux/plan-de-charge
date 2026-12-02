import { ReactNode, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight, Download, Plus, Search, X } from "lucide-react";
import { ago, daysSince, download, j, norm, pct, readLocal, writeLocal } from "../lib";
import { ActType, Activity, Change, Collab, useStore } from "../store";
import { ActionButton, Badge, NumInput, Segmented } from "../components/ui";

type CellV = { v: number | null; edit?: (v: number | null) => Change | null; cls?: string; title?: string; ph?: string; zero?: boolean; label: string };
type Row = { key: string; kind: "act" | "member" | "add" | "total" | "nc" | "foot"; label: ReactNode; cells: CellV[]; sum: string; cls?: string };

const TYPE_ORDER: Record<ActType, number> = { RUN: 0, BUILD: 1, INTERNE: 2 };

export default function PlanPage() {
  const { data, plan, me, R, cc, ac, save } = useStore();
  const [params] = useSearchParams();
  const M = plan.M;
  const [q, setQ] = useState(params.get("q") || "");
  const [type, setType] = useState<"ALL" | ActType>("ALL");
  const [dpF, setDpF] = useState<string>(me.role === "dp" ? "mine" : "all");
  const [clientF, setClientF] = useState("all");
  const [onlyNc, setOnlyNc] = useState(false);
  const [refM, setRefM] = useState(0);
  const [open, setOpen] = useState<Record<number, boolean>>(() => readLocal("pdc.open", {}));
  const [pending, setPending] = useState<Record<number, number[]>>({});
  const [confirmRm, setConfirmRm] = useState<string | null>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);

  useEffect(() => writeLocal("pdc.open", open), [open]);
  useEffect(() => {
    const a = Number(params.get("act"));
    if (a) setOpen((o) => ({ ...o, [a]: true }));
  }, [params]);
  useEffect(() => {
    if (!focusRow) return;
    const el = document.querySelector<HTMLInputElement>(`input.cell[data-r="${focusRow}"]`);
    el?.focus();
    setFocusRow(null);
  }, [focusRow]);

  const acts = useMemo(() => {
    const nq = norm(q);
    return [...plan.acts.values()].filter((a) => {
      const x = ac.get(a.id)!;
      if (a.status === "termine" && !x.aff.some(Boolean) && !x.need.some((v) => v !== null)) return false;
      if (dpF === "mine") { if (a.dp_id !== me.dp_id && a.type !== "INTERNE") return false; }
      else if (dpF !== "all" && String(a.dp_id) !== dpF) return false;
      if (type !== "ALL" && a.type !== type) return false;
      if (clientF !== "all" && String(a.client_id) !== clientF) return false;
      if (onlyNc && !(x.ncSum > 0 || x.proposed || (!x.needSet && a.type !== "INTERNE"))) return false;
      if (nq) {
        const names = [...(plan.byAct.get(a.id) ?? [])].map((c) => { const k = plan.collabs.get(c); return k ? plan.collabName(k) : ""; }).join(" ");
        if (!norm(`${plan.clientName(a)} ${a.label} ${a.type} ${names}`).includes(nq)) return false;
      }
      return true;
    }).sort((a, b) => (a.type === "INTERNE" ? 1 : 0) - (b.type === "INTERNE" ? 1 : 0)
      || plan.clientName(a).localeCompare(plan.clientName(b), "fr") || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.label.localeCompare(b.label, "fr"));
  }, [plan, ac, q, type, dpF, clientF, onlyNc, me.dp_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const months = plan.months;
  const showDp = dpF !== "mine";

  // -- construction des lignes -------------------------------------------------------
  const reg = new Map<string, (v: number | null) => Change | null>();
  const rows: Row[] = [];
  const foot = { need: Array(M).fill(0), aff: Array(M).fill(0), nc: Array(M).fill(0) };

  for (const a of acts) {
    const x = ac.get(a.id)!;
    const isOpen = !!open[a.id];
    const canNeed = R.canNeed(a) && a.type !== "INTERNE";
    if (a.type !== "INTERNE") for (let i = 0; i < M; i++) {
      if (x.off[i]) continue;
      foot.need[i] += x.need[i] ?? 0; foot.aff[i] += x.aff[i]; foot.nc[i] += x.nc[i];
    }
    const rk = `n${a.id}`;
    const cells: CellV[] = months.map((m, i) => {
      if (a.type === "INTERNE") return { v: x.aff[i], cls: "ro muted", label: `${a.label} ${m.label}`, title: "Activité interne : charge = jours affectés" };
      const n = x.need[i];
      let cls = x.off[i] ? "off" : n === null ? (x.aff[i] > 0 ? "unset proposed" : "unset") : x.nc[i] > 0 ? "st-nc" : x.over[i] > 0 ? "st-over" : "st-ok";
      if (!canNeed) cls += " ro";
      const editable = canNeed && !x.off[i];
      if (editable) reg.set(`${rk}|${i}`, (v) => ({ k: "need", a: a.id, m: m.key, v }));
      return {
        v: n, cls, label: `Besoin ${plan.clientName(a)} ${a.label} ${m.label}`,
        ph: n === null && x.aff[i] > 0 && !x.off[i] ? j(x.aff[i]) : undefined,
        title: x.off[i] ? "Hors période du contrat ou du projet"
          : n === null ? (x.aff[i] > 0 ? `Besoin non renseigné · ${j(x.aff[i])} j affectés proposés comme besoin` : "Besoin non renseigné")
          : `Besoin ${j(n)} j · affecté ${j(x.aff[i])} j · ${x.nc[i] ? `non couvert ${j(x.nc[i])} j` : x.over[i] ? `sur-affecté +${j(x.over[i])} j` : "couvert"}`,
        edit: editable ? (v) => ({ k: "need", a: a.id, m: m.key, v }) : undefined,
      };
    });
    const badges: ReactNode[] = [];
    if (a.type !== "INTERNE") {
      if (!x.needSet && !x.aff.some(Boolean)) badges.push(<Badge key="s" kind="amber">Sans prévision</Badge>);
      if (x.proposed) badges.push(<Badge key="p" kind="amber" title="Des mois ont des affectations sans besoin renseigné dans le PDC squad">Besoin manquant</Badge>);
      if (x.ncSum > 0) badges.push(<Badge key="n" kind="red">{j(x.ncSum)} j non couverts</Badge>);
      else if (x.overSum > 0) badges.push(<Badge key="o" kind="amber">Sur-affecté +{j(x.overSum)} j</Badge>);
      if (x.outOfPeriod) badges.push(<Badge key="h" kind="red" title="Affectation en dehors de la période du contrat ou de la présence du collaborateur">Hors période</Badge>);
      if (x.overload) badges.push(<Badge key="l" kind="amber" title="Au moins un collaborateur affecté dépasse sa capacité nette un mois où il travaille ici">Surcharge indiv.</Badge>);
      if (!badges.length && x.needSet) badges.push(<Badge key="c" kind="green">Couvert</Badge>);
    }
    const dpName = a.dp_id ? plan.dps.get(a.dp_id)?.name : null;
    rows.push({
      key: rk, kind: "act", cls: "act-row",
      sum: a.type === "INTERNE" ? j(x.aff.reduce((s, v) => s + v, 0)) : x.needSet ? j(x.need.reduce<number>((s, v) => s + (v ?? 0), 0)) : "—",
      cells,
      label: (
        <div className="lab-act">
          <button type="button" className="chev" aria-expanded={isOpen} aria-label={isOpen ? "Replier" : "Déplier"}
            onClick={() => setOpen((o) => ({ ...o, [a.id]: !isOpen }))}>
            {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
          <span className={`chip ${a.type}`}>{a.type === "INTERNE" ? "INT" : a.type}</span>
          <button type="button" className="lab-text" onClick={() => setOpen((o) => ({ ...o, [a.id]: !isOpen }))}>
            <strong>{plan.clientName(a)}</strong>
            <span>{a.label}{showDp && dpName ? ` · ${dpName}` : ""}{a.squads.length ? ` · ${a.squads.join(", ")}` : ""}</span>
          </button>
          <div className="lab-badges">
            {badges.slice(0, 3)}
          </div>
        </div>
      ),
    });
    if (!isOpen) continue;

    // Collaborateurs affectés : équipe d'abord, puis volants et autres équipes.
    const ids = new Set<number>([...(plan.byAct.get(a.id) ?? []), ...(pending[a.id] ?? [])]);
    const members = [...ids].map((id) => plan.collabs.get(id)).filter(Boolean) as Collab[];
    members.sort((p, r) => (p.kind === "volant" ? 1 : 0) - (r.kind === "volant" ? 1 : 0) || (p.dp_id === a.dp_id ? 0 : 1) - (r.dp_id === a.dp_id ? 0 : 1)
      || p.nom.localeCompare(r.nom, "fr"));
    for (const c of members) {
      const k = cc.get(c.id)!;
      const can = R.canAsg(c, a);
      const mk = `a${a.id}c${c.id}`;
      const vals = months.map((_, i) => plan.getAsg(c.id, a.id, i));
      const mcells: CellV[] = months.map((m, i) => {
        const v = vals[i];
        let cls = can ? "" : "ro";
        let title: string | undefined;
        if (x.off[i]) { cls += " off"; if (v > 0) { cls += " oop"; title = "Affectation hors période du contrat"; } }
        if (k.absent[i]) { cls += " off"; if (v > 0) { cls += " oop"; title = `${plan.collabName(c)} n'est pas présent ce mois-ci (arrivée / départ)`; } }
        else if (v > 0 && (k.taux[i] ?? 0) > 1.0001) {
          cls += " hot";
          title = `${plan.collabName(c)} : ${j(k.tot[i])} j affectés pour ${j(k.capN[i])} j de capacité nette (${pct(k.taux[i])})`;
        }
        if (can) reg.set(`${mk}|${i}`, (nv) => ({ k: "asg", a: a.id, c: c.id, m: m.key, v: nv ?? 0 }));
        return { v, cls, title, zero: true, label: `${plan.collabName(c)} ${m.label}`, edit: can ? (nv) => ({ k: "asg", a: a.id, c: c.id, m: m.key, v: nv ?? 0 }) : undefined };
      });
      const total = vals.reduce((s, v) => s + v, 0);
      const team = c.kind === "equipe" && c.dp_id === a.dp_id;
      rows.push({
        key: mk, kind: "member", cls: can ? "" : "ro-row", cells: mcells, sum: j(total),
        label: (
          <div className="lab-member">
            <span className="name">{plan.collabName(c)}</span>
            {c.kind === "volant" ? <span className="mini blue">Volant</span> : !team ? <span className="mini">{c.dp_id ? `Équipe ${plan.dps.get(c.dp_id)?.name ?? ""}` : "Autre équipe"}</span> : null}
            {can && total > 0 && (confirmRm === mk
              ? <button type="button" className="btn xs danger" onClick={() => {
                  setConfirmRm(null);
                  save(months.map((m, i) => (vals[i] ? { k: "asg", a: a.id, c: c.id, m: m.key, v: 0 } : null)).filter(Boolean) as Change[]);
                }}>Retirer {j(total)} j ?</button>
              : <button type="button" className="icon-btn" title="Retirer l'affectation" aria-label={`Retirer ${plan.collabName(c)}`} onClick={() => setConfirmRm(mk)}><X size={14} /></button>)}
          </div>
        ),
      });
    }
    const eligible = eligibleFor(a);
    if (eligible.length) {
      rows.push({
        key: `add${a.id}`, kind: "add", cells: months.map((m, i) => ({ v: null, cls: x.off[i] ? "off ro" : "ro", label: m.label })), sum: "",
        label: (
          <label className="lab-add">
            <Plus size={14} />
            <select value="" aria-label="Affecter un collaborateur" onChange={(e) => {
              const id = Number(e.target.value);
              if (!id) return;
              setPending((p) => ({ ...p, [a.id]: [...(p[a.id] ?? []), id] }));
              setFocusRow(`a${a.id}c${id}`);
            }}>
              <option value="">{R.editor ? "Affecter un collaborateur ou un volant…" : "Affecter un collaborateur de mon équipe…"}</option>
              {groupOptions(eligible)}
            </select>
          </label>
        ),
      });
    }
    rows.push({ key: `t${a.id}`, kind: "total", label: <span className="lab-sub">Total affecté</span>, cells: months.map((m, i) => ({ v: x.aff[i], cls: x.off[i] ? "off ro" : "ro", label: m.label })), sum: j(x.aff.reduce((s, v) => s + v, 0)) });
    if (a.type !== "INTERNE") {
      rows.push({
        key: `nc${a.id}`, kind: "nc", label: <span className="lab-sub red">{a.type} non couvert</span>, sum: j(x.ncSum),
        cells: months.map((m, i) => {
          if (x.off[i]) return { v: null, cls: "off ro", label: m.label };
          if (x.need[i] === null) return { v: null, cls: "ro q", label: m.label, title: "Besoin non renseigné" };
          if (x.nc[i] > 0) return { v: x.nc[i], cls: "ro nc", label: m.label };
          if (x.over[i] > 0) return { v: x.over[i], cls: "ro over", label: m.label, title: `Sur-affectation de ${j(x.over[i])} j` };
          return { v: 0, cls: "ro zero", label: m.label };
        }),
      });
    }
  }

  function eligibleFor(a: Activity): Collab[] {
    const on = new Set<number>([...(plan.byAct.get(a.id) ?? []), ...(pending[a.id] ?? [])]);
    return [...plan.collabs.values()].filter((c) => c.active && !on.has(c.id) && R.canAsg(c, a));
  }

  function groupOptions(list: Collab[]) {
    const label = (c: Collab) => {
      const d = cc.get(c.id)!.dispo[refM];
      return `${plan.collabName(c)} — ${c.profil ?? ""} · ${d >= 0 ? `${j(d)} j dispo` : `surcharge ${j(-d)} j`} (${months[refM].label})`;
    };
    const groups: [string, Collab[]][] = [];
    const team = list.filter((c) => c.kind === "equipe" && (me.role === "dp" ? c.dp_id === me.dp_id : true));
    const vol = list.filter((c) => c.kind === "volant");
    const byDp = new Map<string, Collab[]>();
    for (const c of team) {
      const k = c.dp_id ? `Équipe ${plan.dps.get(c.dp_id)?.name ?? ""}` : "Sans DP";
      byDp.set(k, [...(byDp.get(k) ?? []), c]);
    }
    if (vol.length) groups.push(["Volants (du plus disponible au moins disponible)", vol.sort((p, r) => cc.get(r.id)!.dispo[refM] - cc.get(p.id)!.dispo[refM])]);
    for (const [k, v] of [...byDp.entries()].sort()) groups.push([k, v.sort((p, r) => p.nom.localeCompare(r.nom, "fr"))]);
    return groups.map(([g, cs]) => (
      <optgroup key={g} label={g}>{cs.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}</optgroup>
    ));
  }

  const totalRows: Row[] = [
    { key: "fN", kind: "foot", label: <span className="lab-sub">Total besoin exprimé</span>, cells: foot.need.map((v, i) => ({ v, cls: "ro", label: months[i].label })), sum: j(foot.need.reduce((s, v) => s + v, 0)) },
    { key: "fA", kind: "foot", label: <span className="lab-sub">Total affecté</span>, cells: foot.aff.map((v, i) => ({ v, cls: "ro", label: months[i].label })), sum: j(foot.aff.reduce((s, v) => s + v, 0)) },
    { key: "fC", kind: "foot", cls: "foot-nc", label: <span className="lab-sub red">Total non couvert (Σ par activité)</span>, cells: foot.nc.map((v, i) => ({ v, cls: "ro nc", label: months[i].label })), sum: j(foot.nc.reduce((s, v) => s + v, 0)) },
  ];

  // -- synthèse du mois ----------------------------------------------------------------
  const kpi = useMemo(() => {
    let need = 0, aff = 0, nc = 0, vol = 0;
    for (const a of acts) {
      if (a.type === "INTERNE") continue;
      const x = ac.get(a.id)!;
      if (x.off[refM]) continue;
      need += x.need[refM] ?? 0; aff += x.aff[refM]; nc += x.nc[refM];
      for (const c of plan.byAct.get(a.id) ?? []) if (plan.collabs.get(c)?.kind === "volant") vol += plan.getAsg(c, a.id, refM);
    }
    const pop = [...plan.collabs.values()].filter((c) => (me.role === "dp" ? c.dp_id === me.dp_id && c.kind === "equipe" : true));
    let cap = 0, chg = 0, hot = 0;
    for (const c of pop) { const k = cc.get(c.id)!; cap += k.capN[refM]; chg += k.tot[refM]; if ((k.taux[refM] ?? 0) > 1.05) hot++; }
    return { need, aff, nc, vol, cap, chg, hot, n: pop.length };
  }, [acts, ac, cc, plan, refM, me]);

  const myDp = me.dp_id ? plan.dps.get(me.dp_id) : null;
  const stale = myDp && daysSince(myDp.last_update) > data.settings.stale_days;
  const allOpen = acts.length > 0 && acts.every((a) => open[a.id]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Plan de charge</h1>
          <p className="muted">
            {dpF === "mine" ? "Mon périmètre" : dpF === "all" ? (me.role === "dp" ? "Tout ce que je vois" : "Tous les DP") : plan.dps.get(Number(dpF))?.name}
            {" · "}{acts.length} contrat(s) et projet(s) · horizon {months[0].label} → {months[M - 1].label} · jours-homme
          </p>
        </div>
        <div className="head-actions">
          {myDp && <span className={`pill ${stale ? "amber" : "green"}`}>Prévisions actualisées {ago(myDp.last_update)}</span>}
          <ActionButton className="btn" onClick={() => download("/api/export/plan.xlsx")}><Download size={16} /> Exporter</ActionButton>
        </div>
      </header>

      <section className="kpis" aria-label="Synthèse du mois">
        <div className="kpi">
          <label className="kpi-l" htmlFor="refm">Mois de référence</label>
          <select id="refm" className="kpi-select" value={refM} onChange={(e) => setRefM(Number(e.target.value))}>
            {months.map((m, i) => <option key={m.key} value={i}>{m.label}</option>)}
          </select>
          <span className="kpi-s">{months[refM].wd} jours ouvrés</span>
        </div>
        <div className="kpi"><span className="kpi-l">Besoin exprimé</span><span className="kpi-v">{j(kpi.need)} j</span><span className="kpi-s">RUN + BUILD affichés</span></div>
        <div className="kpi"><span className="kpi-l">Affecté</span><span className="kpi-v">{j(kpi.aff)} j</span><span className="kpi-s">dont {j(kpi.vol)} j de volants</span></div>
        <div className="kpi"><span className="kpi-l">Non couvert</span><span className="kpi-v red">{j(kpi.nc)} j</span><span className="kpi-s">calculé activité par activité</span></div>
        <div className="kpi">
          <span className="kpi-l">{me.role === "dp" ? "Mon équipe" : "Centre de production"}</span>
          <span className="kpi-v">{pct(kpi.cap ? kpi.chg / kpi.cap : null)}</span>
          <span className="kpi-s">{kpi.n} pers. · {j(kpi.cap)} j de capacité nette · {kpi.hot} en surcharge</span>
        </div>
      </section>

      <div className="toolbar">
        <label className="search">
          <Search size={16} />
          <input type="search" placeholder="Client, contrat, projet, collaborateur…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        </label>
        <Segmented label="Type" value={type} onChange={setType} options={[["ALL", "Tout"], ["RUN", "RUN"], ["BUILD", "BUILD"], ["INTERNE", "Interne"]]} />
        <select value={dpF} onChange={(e) => setDpF(e.target.value)} aria-label="Directeur de projet">
          {me.role === "dp" && <option value="mine">Mon périmètre</option>}
          <option value="all">{me.role === "dp" ? "Tout ce que je vois" : "Tous les DP"}</option>
          {me.role !== "dp" && data.dps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={clientF} onChange={(e) => setClientF(e.target.value)} aria-label="Client">
          <option value="all">Tous les clients</option>
          {data.clients.filter((c) => [...plan.acts.values()].some((a) => a.client_id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={onlyNc} onChange={(e) => setOnlyNc(e.target.checked)} /> À traiter seulement</label>
        <button className="btn" onClick={() => setOpen(allOpen ? {} : Object.fromEntries(acts.map((a) => [a.id, true])))}>{allOpen ? "Tout replier" : "Tout déplier"}</button>
      </div>
      <p className="hint">Lecture seule : les besoins et les affectations viennent des PDC squad. Pour corriger une valeur, modifiez le fichier de la squad puis lancez un scan.</p>

      <div className="grid-wrap"
        style={{ ["--cols" as any]: M }}>
        <div className="grid">
          <div className="g-row g-head">
            <div className="g-lab">Activité / ressource</div>
            {months.map((m, i) => <div key={m.key} className={`g-h ${i === refM ? "ref" : ""}`} title={`${m.wd} jours ouvrés${m.holidays.length ? " · " + m.holidays.map((h) => h.name).join(", ") : ""}`}>{m.label}</div>)}
            <div className="g-sum">Σ horizon</div>
          </div>
          {rows.length === 0 && <div className="g-empty">Aucun contrat ni projet ne correspond aux filtres.</div>}
          {[...rows, ...(rows.length ? totalRows : [])].map((r) => (
            <div key={r.key} className={`g-row k-${r.kind} ${r.cls ?? ""}`}>
              <div className="g-lab">{r.label}</div>
              {r.cells.map((c, i) => (
                <div key={i} className={`g-c ${c.cls ?? ""} ${i === refM ? "ref" : ""}`} title={c.title}>
                  {c.edit
                    ? <NumInput value={c.v} row={r.key} col={i} label={c.label} placeholder={c.ph} zeroBlank={c.zero}
                        onCommit={(v) => { const ch = c.edit!(v); if (ch) save([ch]); }} />
                    : <span>{c.v === null ? "" : c.zero && c.v === 0 ? "" : j(c.v)}</span>}
                </div>
              ))}
              <div className="g-sum">{r.sum}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="legend">
        <span className="legend-t">Lecture du besoin</span>
        <span><i className="sw st-nc" />non couvert</span>
        <span><i className="sw st-over" />sur-affecté</span>
        <span><i className="sw st-ok" />couvert</span>
        <span><i className="sw unset" />besoin non renseigné dans le PDC squad</span>
        <span><i className="sw off" />hors période</span>
        <span><i className="sw hot" />collaborateur en surcharge ce mois</span>
      </div>

    </div>
  );
}
