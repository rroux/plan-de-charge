import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Lock, Plus, Search } from "lucide-react";
import { download, j, norm, parseNum, pct } from "../lib";
import { Change, Collab, useStore } from "../store";
import { ActionButton, gridKeys, gridPaste, NumInput, Segmented, useToast } from "../components/ui";

type Group = "collab" | "squad" | "dp";
type Pop = "all" | "volant" | "equipe";

/** Couleur de la heatmap : bleu = disponible, neutre = chargé normalement, rouge = surcharge. */
export function heat(t: number | null): string {
  if (t === null) return "h-none";
  if (!Number.isFinite(t)) return "h5";
  if (t < 0.5) return "h0";
  if (t < 0.8) return "h1";
  if (t <= 1.05) return "h2";
  if (t <= 1.15) return "h3";
  return "h4";
}

export default function Capacite() {
  const { data, plan, me, R, cc, ac, save } = useStore();
  const toast = useToast();
  const M = plan.M;
  const months = plan.months;
  const [group, setGroup] = useState<Group>("collab");
  const [pop, setPop] = useState<Pop>("all");
  const [squad, setSquad] = useState("all");
  const [dp, setDp] = useState(me.role === "dp" ? String(me.dp_id) : "all");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"pct" | "j">("pct");
  const [only, setOnly] = useState<"all" | "hot" | "free">("all");
  const [refM, setRefM] = useState(0);
  const [open, setOpen] = useState<Record<number, boolean>>({});

  const people = useMemo(() => {
    const nq = norm(q);
    return [...plan.collabs.values()].filter((c) => {
      if (!c.active && !cc.get(c.id)!.tot.some(Boolean)) return false;
      if (pop !== "all" && c.kind !== pop) return false;
      if (squad !== "all" && String(c.squad_id) !== squad) return false;
      if (dp !== "all" && !(c.kind === "equipe" && String(c.dp_id) === dp)) return false;
      if (nq && !norm(`${c.prenom} ${c.nom} ${c.profil} ${c.skills} ${c.matricule}`).includes(nq)) return false;
      const t = cc.get(c.id)!.taux[refM];
      if (only === "hot" && !((t ?? 0) > 1.05)) return false;
      if (only === "free" && !(cc.get(c.id)!.dispo[refM] >= 2)) return false;
      return true;
    }).sort((a, b) => a.nom.localeCompare(b.nom, "fr") || a.prenom.localeCompare(b.prenom, "fr"));
  }, [plan, cc, pop, squad, dp, q, only, refM]);

  const sum = (list: Collab[], f: (i: number, c: Collab) => number) => months.map((_, i) => list.reduce((s, c) => s + f(i, c), 0));
  const stats = useMemo(() => {
    const capN = sum(people, (i, c) => cc.get(c.id)!.capN[i]);
    const tot = sum(people, (i, c) => cc.get(c.id)!.tot[i]);
    const hot = people.filter((c) => (cc.get(c.id)!.taux[refM] ?? 0) > 1.05).length;
    const free = people.reduce((s, c) => s + Math.max(0, cc.get(c.id)!.dispo[refM]), 0);
    return { capN, tot, hot, free };
  }, [people, cc, refM]); // eslint-disable-line react-hooks/exhaustive-deps

  const cellText = (capN: number, tot: number) => {
    if (mode === "pct") return capN > 0 ? pct(tot / capN) : tot > 0 ? "!" : "";
    const d = capN - tot;
    return capN > 0 || tot > 0 ? (d > 0 ? "+" : "") + j(d) : "";
  };

  // -- regroupements -----------------------------------------------------------------
  const aggregates = useMemo(() => {
    if (group === "collab") return [];
    const keyOf = (c: Collab) => (group === "squad" ? c.squad_id ?? 0 : c.kind === "volant" ? -1 : c.dp_id ?? 0);
    const by = new Map<number, Collab[]>();
    for (const c of people) by.set(keyOf(c), [...(by.get(keyOf(c)) ?? []), c]);
    return [...by.entries()].map(([k, list]) => ({
      k, list,
      name: group === "squad" ? plan.squads.get(k)?.name ?? "Sans squad" : k === -1 ? "Volants (pilotés par le centre)" : plan.dps.get(k)?.name ?? "Sans DP",
      capN: sum(list, (i, c) => cc.get(c.id)!.capN[i]), tot: sum(list, (i, c) => cc.get(c.id)!.tot[i]),
      hot: months.map((_, i) => list.filter((c) => (cc.get(c.id)!.taux[i] ?? 0) > 1.05).length),
    })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }, [group, people, cc, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  // -- détail d'un collaborateur (modifiable selon les droits) --------------------------
  const reg = new Map<string, (v: number | null) => Change | null>();
  const fillRight = (row: string, col: number, text: string) => {
    const v = parseNum(text);
    if (v === undefined) return toast("Valeur invalide : rien n'a été recopié.", "err");
    const changes: Change[] = [];
    for (let i = col; i < M; i++) { const ch = reg.get(`${row}|${i}`)?.(v); if (ch) changes.push(ch); }
    save(changes);
  };
  const paste = (cells: { row: string; col: number; text: string }[]) => {
    const changes = cells.map((c) => { const v = parseNum(c.text); return v === undefined ? null : reg.get(`${c.row}|${c.col}`)?.(v) ?? null; }).filter(Boolean) as Change[];
    save(changes);
    toast(`${changes.length} cellule(s) collée(s).`, "ok");
  };

  const [adding, setAdding] = useState<Record<number, number[]>>({});
  const detail = (c: Collab) => {
    const k = cc.get(c.id)!;
    const acts = [...new Set([...(plan.byCollab.get(c.id) ?? []), ...(adding[c.id] ?? [])])].map((a) => plan.acts.get(a)!).filter(Boolean)
      .sort((a, b) => a.type.localeCompare(b.type) || plan.clientName(a).localeCompare(plan.clientName(b), "fr"));
    const candidates = [...plan.acts.values()].filter((a) => a.status !== "termine" && !acts.includes(a) && R.canAsg(c, a))
      .map((a) => ({ a, nc: ac.get(a.id)!.nc[refM] })).sort((x, y) => y.nc - x.nc || plan.actName(x.a).localeCompare(plan.actName(y.a), "fr"));
    const absRow = `abs${c.id}`;
    const canAbs = R.canAbs(c);
    return (
      <>
        {acts.map((a) => {
          const can = R.canAsg(c, a);
          const row = `c${c.id}a${a.id}`;
          return (
            <div key={row} className={`g-row k-member ${can ? "" : "ro-row"}`}>
              <div className="g-lab"><div className="lab-member"><span className={`chip ${a.type}`}>{a.type === "INTERNE" ? "INT" : a.type}</span><span className="name">{plan.actName(a).replace(/ — (RUN|BUILD) /, " — ")}</span>{!can && <Lock size={13} className="lock" aria-label="Lecture seule" />}</div></div>
              {months.map((m, i) => {
                const v = plan.getAsg(c.id, a.id, i);
                const off = plan.offPeriod(a, i) || k.absent[i];
                if (can) reg.set(`${row}|${i}`, (nv) => ({ k: "asg", a: a.id, c: c.id, m: m.key, v: nv ?? 0 }));
                return (
                  <div key={m.key} className={`g-c ${off ? "off" : ""} ${off && v > 0 ? "oop" : ""} ${can ? "" : "ro"}`}>
                    {can ? <NumInput value={v} zeroBlank row={row} col={i} label={`${plan.actName(a)} ${m.label}`} onCommit={(nv) => save([{ k: "asg", a: a.id, c: c.id, m: m.key, v: nv ?? 0 }])} />
                      : <span>{v ? j(v) : ""}</span>}
                  </div>
                );
              })}
              <div className="g-sum">{j(months.reduce((s, _, i) => s + plan.getAsg(c.id, a.id, i), 0))}</div>
            </div>
          );
        })}
        {candidates.length > 0 && (
          <div className="g-row k-add">
            <div className="g-lab">
              <label className="lab-add"><Plus size={14} />
                <select value="" aria-label="Affecter à un contrat ou projet" onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id) setAdding((x) => ({ ...x, [c.id]: [...(x[c.id] ?? []), id] }));
                }}>
                  <option value="">Affecter à un contrat ou projet…</option>
                  {candidates.map(({ a, nc }) => <option key={a.id} value={a.id}>{plan.actName(a)}{nc ? ` — ${j(nc)} j non couverts en ${months[refM].label}` : ""}</option>)}
                </select>
              </label>
            </div>
            {months.map((m) => <div key={m.key} className="g-c ro" />)}<div className="g-sum" />
          </div>
        )}
        <div className={`g-row k-member ${canAbs ? "" : "ro-row"}`}>
          <div className="g-lab"><span className="lab-sub">Indisponibilités (congés, RTT…)</span></div>
          {months.map((m, i) => {
            if (canAbs) reg.set(`${absRow}|${i}`, (nv) => ({ k: "abs", c: c.id, m: m.key, v: nv ?? 0 }));
            return (
              <div key={m.key} className={`g-c ${canAbs ? "" : "ro"}`}>
                {canAbs ? <NumInput value={k.abs[i]} zeroBlank row={absRow} col={i} label={`Indisponibilités ${m.label}`} onCommit={(nv) => save([{ k: "abs", c: c.id, m: m.key, v: nv ?? 0 }])} />
                  : <span>{k.abs[i] ? j(k.abs[i]) : ""}</span>}
              </div>
            );
          })}
          <div className="g-sum">{j(k.abs.reduce((s, v) => s + v, 0))}</div>
        </div>
        {([["Capacité brute", k.capB], ["Capacité nette", k.capN], ["Total affecté", k.tot]] as [string, number[]][]).map(([l, arr]) => (
          <div key={l} className="g-row k-total">
            <div className="g-lab"><span className="lab-sub">{l}</span></div>
            {arr.map((v, i) => <div key={i} className="g-c ro"><span>{j(v)}</span></div>)}
            <div className="g-sum">{j(arr.reduce((s, v) => s + v, 0))}</div>
          </div>
        ))}
        <div className="g-row k-nc">
          <div className="g-lab"><span className="lab-sub">Disponible</span></div>
          {k.dispo.map((v, i) => <div key={i} className={`g-c ro ${v < 0 ? "nc" : "free"}`}><span>{j(v)}</span></div>)}
          <div className="g-sum">{j(k.dispo.reduce((s, v) => s + v, 0))}</div>
        </div>
      </>
    );
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Capacité</h1>
          <p className="muted">Taux de charge = charge affectée / capacité nette (onglet CAPACITES du PDC squad ; à défaut, jours ouvrés × quotité − indisponibilités).</p>
        </div>
        <div className="head-actions">
          <ActionButton className="btn" onClick={() => download("/api/export/capacite.xlsx")}><Download size={16} /> Exporter</ActionButton>
        </div>
      </header>

      <section className="kpis" aria-label="Synthèse">
        <div className="kpi">
          <label className="kpi-l" htmlFor="crefm">Mois de référence</label>
          <select id="crefm" className="kpi-select" value={refM} onChange={(e) => setRefM(Number(e.target.value))}>
            {months.map((m, i) => <option key={m.key} value={i}>{m.label}</option>)}
          </select>
          <span className="kpi-s">{months[refM].wd} jours ouvrés</span>
        </div>
        <div className="kpi"><span className="kpi-l">Collaborateurs affichés</span><span className="kpi-v">{people.length}</span><span className="kpi-s">{people.filter((c) => c.kind === "volant").length} volant(s)</span></div>
        <div className="kpi"><span className="kpi-l">Taux de charge</span><span className="kpi-v">{pct(stats.capN[refM] ? stats.tot[refM] / stats.capN[refM] : null)}</span><span className="kpi-s">{j(stats.tot[refM])} j / {j(stats.capN[refM])} j</span></div>
        <div className="kpi"><span className="kpi-l">En surcharge (&gt; 105 %)</span><span className="kpi-v red">{stats.hot}</span><span className="kpi-s">ce mois-ci</span></div>
        <div className="kpi"><span className="kpi-l">Disponibilités individuelles</span><span className="kpi-v blue">{j(stats.free)} j</span><span className="kpi-s">somme des jours libres</span></div>
      </section>

      <div className="toolbar">
        <Segmented label="Regroupement" value={group} onChange={setGroup} options={[["collab", "Collaborateurs"], ["squad", "Squads"], ["dp", "DP"]]} />
        <Segmented label="Population" value={pop} onChange={setPop} options={[["all", "Tous"], ["volant", "Volants"], ["equipe", "Équipes DP"]]} />
        <select value={squad} onChange={(e) => setSquad(e.target.value)} aria-label="Squad">
          <option value="all">Toutes les squads</option>
          {data.squads.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={dp} onChange={(e) => setDp(e.target.value)} aria-label="Rattachement">
          <option value="all">Tous les rattachements</option>
          {data.dps.map((d) => <option key={d.id} value={d.id}>Équipe {d.name}</option>)}
        </select>
        <label className="search">
          <Search size={16} />
          <input type="search" placeholder="Nom, profil ou compétence (ex. Azure)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        </label>
        <select value={only} onChange={(e) => setOnly(e.target.value as any)} aria-label="Filtre">
          <option value="all">Tous</option>
          <option value="hot">En surcharge ({months[refM].label})</option>
          <option value="free">Disponibles ≥ 2 j ({months[refM].label})</option>
        </select>
        <Segmented label="Affichage" value={mode} onChange={setMode} options={[["pct", "Taux %"], ["j", "Jours dispo"]]} />
      </div>

      <div className="heat-legend" aria-label="Légende">
        <span>Disponible</span><i className="h0" /><i className="h1" /><i className="h2" /><i className="h3" /><i className="h4" /><span>Surcharge</span>
        <span className="muted">· &lt; 50 % · 50–80 % · 80–105 % · 105–115 % · &gt; 115 %</span>
      </div>

      <div className="grid-wrap heat" onKeyDown={(e) => gridKeys(e, fillRight)} onPaste={(e) => gridPaste(e, paste)}>
        <div className="grid">
          <div className="g-row g-head">
            <div className="g-lab">{group === "collab" ? "Collaborateur" : group === "squad" ? "Squad" : "Rattachement"}</div>
            {months.map((m, i) => <div key={m.key} className={`g-h ${i === refM ? "ref" : ""}`}>{m.label}</div>)}
            <div className="g-sum">{mode === "pct" ? "Moyenne" : "Σ dispo"}</div>
          </div>
          {group === "collab" && people.length === 0 && <div className="g-empty">Aucun collaborateur ne correspond aux filtres.</div>}
          {group === "collab" && people.map((c) => {
            const k = cc.get(c.id)!;
            const isOpen = !!open[c.id];
            const capT = k.capN.reduce((s, v) => s + v, 0), totT = k.tot.reduce((s, v) => s + v, 0);
            return (
              <div key={c.id} className="g-block">
                <div className="g-row k-person">
                  <div className="g-lab">
                    <div className="lab-act">
                      <button type="button" className="chev" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [c.id]: !isOpen }))} aria-label={isOpen ? "Replier" : "Déplier"}>
                        {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </button>
                      <button type="button" className="lab-text" onClick={() => setOpen((o) => ({ ...o, [c.id]: !isOpen }))}>
                        <strong>{plan.collabName(c)}{c.quotite < 1 ? ` · ${Math.round(c.quotite * 100)} %` : ""}</strong>
                        <span>{c.profil} · {plan.squads.get(c.squad_id ?? 0)?.name ?? "—"}{c.kind === "equipe" && c.dp_id ? ` · éq. ${plan.dps.get(c.dp_id)?.name}` : ""}</span>
                      </button>
                      {c.kind === "volant" && <span className="mini blue">Volant</span>}
                    </div>
                  </div>
                  {months.map((m, i) => (
                    <div key={m.key} className={`g-c hc ${k.outOfPeriod[i] ? "h5" : k.absent[i] ? "h-none" : heat(k.taux[i])}`}
                      title={`${m.label} · capacité nette ${j(k.capN[i])} j · affecté ${j(k.tot[i])} j (RUN ${j(k.run[i])}, BUILD ${j(k.build[i])}, interne ${j(k.int[i])}) · disponible ${j(k.dispo[i])} j`}>
                      <span>{k.outOfPeriod[i] ? "!" : k.absent[i] ? "" : cellText(k.capN[i], k.tot[i])}</span>
                    </div>
                  ))}
                  <div className="g-sum">{mode === "pct" ? pct(capT ? totT / capT : null) : j(capT - totT)}</div>
                </div>
                {isOpen && detail(c)}
              </div>
            );
          })}
          {group !== "collab" && aggregates.map((g) => (
            <div key={g.k} className="g-row k-person">
              <div className="g-lab">
                <button type="button" className="lab-text" onClick={() => {
                  setGroup("collab");
                  if (group === "squad") setSquad(String(g.k));
                  else if (g.k === -1) setPop("volant");
                  else setDp(String(g.k));
                }}>
                  <strong>{g.name}</strong>
                  <span>{g.list.length} pers. · voir le détail</span>
                </button>
              </div>
              {months.map((m, i) => (
                <div key={m.key} className={`g-c hc ${heat(g.capN[i] ? g.tot[i] / g.capN[i] : null)}`}
                  title={`${m.label} · capacité nette ${j(g.capN[i])} j · affecté ${j(g.tot[i])} j · ${g.hot[i]} en surcharge`}>
                  <span>{cellText(g.capN[i], g.tot[i])}{g.hot[i] ? <small> · {g.hot[i]}▲</small> : null}</span>
                </div>
              ))}
              <div className="g-sum">{mode === "pct" ? pct(g.capN.reduce((s, v) => s + v, 0) ? g.tot.reduce((s, v) => s + v, 0) / g.capN.reduce((s, v) => s + v, 0) : null) : j(g.capN.reduce((s, v) => s + v, 0) - g.tot.reduce((s, v) => s + v, 0))}</div>
            </div>
          ))}
        </div>
      </div>
      <p className="hint">Un volant n'est compté qu'une fois, dans sa squad de rattachement, quel que soit le nombre de clients sur lesquels il intervient. « ! » = affectation alors que le collaborateur n'est pas présent (arrivée / départ). ▲ = nombre de personnes en surcharge.</p>
    </div>
  );
}
