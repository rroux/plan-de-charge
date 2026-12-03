// Consolidation des PDC squad en un seul plan de charge, puis jeu de données envoyé à l'interface.
//
// Règles :
//  - squads : une par fichier retenu ;
//  - collaborateurs : repérés par la clé que donne le modèle du fichier (matricule pour le format simple,
//    nom pour le PDC Squad Cloud) ; un collaborateur listé dans plusieurs fichiers est rattaché à la squad
//    du fichier le plus récent (signalé dans l'autre) ;
//  - activités : client + type + libellé identiques = une seule activité, quel que soit le fichier ;
//  - besoins, affectations, absences : pour une même cellule (activité / collaborateur / mois) présente
//    dans plusieurs fichiers, le fichier le plus récent l'emporte ; dans un même fichier, les lignes
//    en double s'additionnent ;
//  - une affectation ou une absence d'un collaborateur absent de toutes les équipes est ignorée et signalée ;
//  - capacité : celle du fichier (onglet CAPACITES) quand il la donne, sinon jours ouvrés × quotité.
import { capaBrute, currentMonth, horizon, monthsInfo } from "./cal.js";
import { getConfig } from "./config.js";
import { norm } from "./pdcParser.js";

const byName = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" });

export function consolidate(list) {
  const files = [...list].sort((a, b) => b.mtime - a.mtime); // le plus récent d'abord
  const fileWarnings = new Map();
  const warn = (f, msg) => {
    if (!fileWarnings.has(f.file)) fileWarnings.set(f.file, []);
    const w = fileWarnings.get(f.file);
    if (w.length < 200) w.push(msg);
  };
  const stamp = (f) => (f.updatedAt ? Date.parse(f.updatedAt + "T12:00:00") / 1000 : f.mtime / 1000);

  // -- référentiels nommés ---------------------------------------------------------
  const squadNames = [...new Set(files.map((f) => f.pdc.squad))].sort(byName);
  const squads = squadNames.map((name, i) => {
    const f = files.find((x) => x.pdc.squad === name);
    return { id: i + 1, name, ext_id: null, file: f.name, last_update: stamp(f) };
  });
  const squadId = new Map(squads.map((s) => [s.name, s.id]));

  const dpLast = new Map();
  const dpName = new Map(); // nom normalisé → nom affiché (première orthographe rencontrée)
  const noteDp = (name, f) => {
    if (!name) return;
    const k = norm(name);
    if (!dpName.has(k)) dpName.set(k, name.trim());
    dpLast.set(k, Math.max(dpLast.get(k) || 0, stamp(f)));
  };
  const clientName = new Map();
  for (const f of files) {
    for (const c of f.pdc.collabs) if (!c.volant) noteDp(c.dp, f);
    for (const p of f.pdc.plan) {
      noteDp(p.dp, f);
      if (p.client && !clientName.has(norm(p.client))) clientName.set(norm(p.client), p.client.trim());
    }
  }
  const dps = [...dpName.entries()].sort((a, b) => byName(a[1], b[1]))
    .map(([k, name], i) => ({ id: i + 1, key: k, name, active: 1, ext_id: null, last_update: dpLast.get(k) || null }));
  const dpId = new Map(dps.map((d) => [d.key, d.id]));
  const clients = [...clientName.entries()].sort((a, b) => byName(a[1], b[1])).map(([k, name], i) => ({ id: i + 1, key: k, name, active: 1, ext_id: null }));
  const clientId = new Map(clients.map((c) => [c.key, c.id]));

  // -- collaborateurs -------------------------------------------------------------------
  const collabByMat = new Map();
  for (const f of files) {
    for (const c of f.pdc.collabs) {
      const k = c.key ?? norm(c.matricule); // fichiers lus avant les modèles (PARSER_VERSION 1)
      const prev = collabByMat.get(k);
      if (prev) {
        if (prev.file !== f.file) warn(f, `${c.prenom} ${c.nom} (${c.matricule}) est aussi dans l'équipe de ${prev.squad} (fichier plus récent) : rattaché à ${prev.squad}.`);
        else warn(f, `${c.prenom} ${c.nom} (${c.matricule}) présent deux fois (${c.where}) : seule la première ligne est retenue.`);
        continue;
      }
      collabByMat.set(k, { ...c, key: k, where: c.where || `Équipe l.${c.line}`, file: f.file, fileName: f.name, squad: f.pdc.squad });
    }
  }
  const collabs = [...collabByMat.values()]
    .sort((a, b) => byName(a.nom, b.nom) || byName(a.prenom, b.prenom))
    .map((c, i) => ({
      id: i + 1, key: c.key, matricule: c.matricule, nom: c.nom, prenom: c.prenom, profil: c.profil, skills: c.skills,
      squad_id: squadId.get(c.squad), dp_id: c.volant ? null : dpId.get(norm(c.dp)) ?? null, kind: c.volant ? "volant" : "equipe",
      quotite: c.quotite, arrive: c.arrive, depart: c.depart, active: 1, ext_id: null, src: `${c.fileName} · ${c.where}`, capa: c.capa || null,
    }));
  const collabId = new Map(collabs.map((c) => [c.key, c.id]));

  // -- activités --------------------------------------------------------------------------
  const actKey = (p) => `${norm(p.client)}|${p.type}|${norm(p.label)}`;
  const actMap = new Map();
  for (const f of files) {
    for (const p of f.pdc.plan) {
      const k = actKey(p);
      let a = actMap.get(k);
      if (!a) {
        a = { key: k, client: p.client, type: p.type, label: p.label, dp: p.dp, squad: null, firstSquad: f.pdc.squad, squads: new Set(), ref: null, start: null, end: null };
        actMap.set(k, a);
      }
      a.squads.add(f.pdc.squad);
      if (!a.dp && p.dp) a.dp = p.dp;
      if (p.ligne === "besoin") {
        a.ref ??= p.ref || null;
        a.start ??= p.start ? p.start.slice(0, 7) : null; // période au mois (AAAA-MM), comme les colonnes du plan
        a.end ??= p.end ? p.end.slice(0, 7) : null;
      }
      if (p.ligne === "besoin" && !a.squad) a.squad = f.pdc.squad;
    }
  }
  const TYPE_ORDER = { RUN: 0, BUILD: 1, INTERNE: 2 };
  const activities = [...actMap.values()]
    .sort((a, b) => (a.type === "INTERNE") - (b.type === "INTERNE") || byName(a.client || "", b.client || "") || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || byName(a.label, b.label))
    .map((a, i) => ({
      id: i + 1, key: a.key, client_id: a.client ? clientId.get(norm(a.client)) : null, label: a.label, type: a.type,
      dp_id: a.dp ? dpId.get(norm(a.dp)) ?? null : null, squad_id: squadId.get(a.squad || a.firstSquad),
      start: a.start, end: a.end, status: "actif", ext_id: a.ref, squads: [...a.squads].sort(byName),
    }));
  const actId = new Map(activities.map((a) => [a.key, a.id]));

  // -- cellules : le fichier le plus récent l'emporte, les doublons d'un même fichier s'additionnent --
  const needs = new Map(), asg = new Map(), abs = new Map();
  const conflicts = new Map(); // fichier → activité → mois en conflit (un seul message par activité)
  const put = (store, key, f, v, conflict) => {
    const prev = store.get(key);
    if (!prev) store.set(key, { file: f.file, v });
    else if (prev.file === f.file) prev.v += v;
    else if (Math.abs(prev.v - v) > 1e-9 && conflict) {
      if (!conflicts.has(f)) conflicts.set(f, new Map());
      const byAct = conflicts.get(f);
      byAct.set(conflict.label, [...(byAct.get(conflict.label) || []), conflict.month]);
    }
  };
  const unknown = new Map();
  for (const f of files) {
    // Agrégation par fichier d'abord, pour que les doublons internes s'additionnent avant l'arbitrage.
    for (const p of f.pdc.plan) {
      const a = actId.get(actKey(p));
      if (p.ligne === "besoin") {
        for (const [m, v] of Object.entries(p.values)) put(needs, `${a}|${m}`, f, v, { label: `${p.client ? p.client + " — " : ""}${p.label}`, month: m });
      } else {
        const c = collabId.get(p.collab ?? norm(p.matricule));
        if (!c) {
          const k = `${f.file}|${p.collab ?? p.matricule}`;
          if (!unknown.has(k)) {
            unknown.set(k, true);
            warn(f, `${p.where || `Plan ligne ${p.line}`} : ${p.who ?? p.matricule} absent de toutes les équipes, affectations ignorées.`);
          }
          continue;
        }
        for (const [m, v] of Object.entries(p.values)) put(asg, `${c}|${a}|${m}`, f, v);
      }
    }
    for (const x of f.pdc.absences) {
      const c = collabId.get(x.collab ?? norm(x.matricule));
      if (!c) {
        warn(f, `${x.where || `Absences ligne ${x.line}`} : ${x.who ?? x.matricule} absent de toutes les équipes, ligne ignorée.`);
        continue;
      }
      for (const [m, v] of Object.entries(x.values)) put(abs, `${c}|${m}`, f, v);
    }
  }
  for (const [f, byAct] of conflicts) {
    for (const [label, ms] of byAct) {
      warn(f, `Besoin ${label} (${[...new Set(ms)].sort().join(", ")}) : un PDC squad plus récent donne une autre valeur, c'est elle qui est retenue.`);
    }
  }
  const round = (v) => Math.round(v * 100) / 100;
  return {
    version: Date.now(),
    squads, dps, clients, collabs, activities,
    needs: [...needs].map(([k, x]) => { const [a, m] = k.split("|"); return [+a, m, round(x.v)]; }),
    asg: [...asg].filter(([, x]) => x.v > 0).map(([k, x]) => { const [c, a, m] = k.split("|"); return [+c, +a, m, round(x.v)]; }),
    abs: [...abs].filter(([, x]) => x.v > 0).map(([k, x]) => { const [c, m] = k.split("|"); return [+c, m, round(x.v)]; }),
    fileWarnings,
  };
}

/** Jeu de données de l'interface, limité à l'horizon. */
export function dataset(c) {
  const cfg = getConfig();
  const months = horizon(cfg.horizonStart || currentMonth(), cfg.horizonLen || 12);
  const inH = new Set(months);
  return {
    version: c.version,
    months: monthsInfo(months),
    squads: c.squads, dps: c.dps, clients: c.clients, activities: c.activities,
    collabs: c.collabs.map(({ capa, ...x }) => ({ ...x, caps: months.map((m) => (capa && capa[m] !== undefined ? capa[m] : capaBrute(x, m))) })),
    needs: c.needs.filter((n) => inH.has(n[1])),
    asg: c.asg.filter((x) => inH.has(x[2])),
    abs: c.abs.filter((x) => inH.has(x[1])),
    settings: { horizon_start: cfg.horizonStart, horizon_len: cfg.horizonLen, stale_days: cfg.staleDays },
    files: c.files,
    lastScan: c.lastScan ? { startedAt: c.lastScan.startedAt, errors: c.lastScan.errors, retained: c.lastScan.retained } : null,
  };
}

/** Calculs par activité et par collaborateur (mêmes règles que l'interface), pour les exports. */
export function compute(data) {
  const months = data.months.map((m) => m.key);
  const idx = new Map(months.map((m, i) => [m, i]));
  const n = months.length;
  const acts = new Map(data.activities.map((a) => [a.id, { act: a, need: Array(n).fill(null), aff: Array(n).fill(0) }]));
  const collabs = new Map(data.collabs.map((c) => [c.id, { c, capB: c.caps, abs: Array(n).fill(0), chg: Array(n).fill(0) }]));
  for (const [a, m, v] of data.needs) if (acts.has(a)) acts.get(a).need[idx.get(m)] = v;
  for (const [c, a, m, v] of data.asg) {
    if (acts.has(a)) acts.get(a).aff[idx.get(m)] += v;
    if (collabs.has(c)) collabs.get(c).chg[idx.get(m)] += v;
  }
  for (const [c, m, v] of data.abs) if (collabs.has(c)) collabs.get(c).abs[idx.get(m)] += v;
  for (const x of acts.values()) x.nc = x.need.map((nd, i) => (nd === null ? 0 : Math.max(0, nd - x.aff[i])));
  for (const x of collabs.values()) {
    x.capN = x.capB.map((b, i) => Math.max(0, b - x.abs[i]));
    x.dispo = x.capN.map((cn, i) => cn - x.chg[i]);
  }
  return { months, acts, collabs };
}
