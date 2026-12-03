// Moteur de lecture commun à tous les modèles de PDC squad (intégrés ou importés).
//
// Un modèle décrit, pour chaque contenu (voir builtins.js), l'onglet et les titres de colonnes à lire.
// parse() rend le format commun consolidé par model.js (voir pdcParser.js).
import { BUILTINS, ROLES } from "./builtins.js";
import { dateValue, empty, monthHeader, norm, numValue, quotite, readMonths, rowsOf, splitName, text, truthy, TYPE } from "./util.js";

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim()).filter(Boolean);

/** Onglet du classeur qui correspond à l'un des titres acceptés (égalité, sinon début du nom). */
export function findSheet(wb, titles) {
  const names = list(titles).map(norm);
  if (!names.length) return null;
  return wb.SheetNames.find((n) => names.includes(norm(n))) || wb.SheetNames.find((n) => names.some((x) => x && norm(n).startsWith(x))) || null;
}

/** Onglets qui doivent être présents pour qu'un fichier soit lu avec ce modèle. */
export function detectSheets(def) {
  if (list(def.detect).length) return list(def.detect).map((t) => [t]);
  const r = def.roles || {};
  return ["contrats", "collabs", "affectations", "plan"].filter((k) => r[k] && list(r[k].sheet).length).map((k) => list(r[k].sheet));
}

export function detect(wb, def) {
  const need = detectSheets(def);
  return need.length > 0 && need.every((titles) => findSheet(wb, titles));
}

// Colonnes indispensables pour repérer la ligne de titres : chaque groupe doit avoir une colonne trouvée.
function groupsFor(role, def, cols) {
  const has = (k) => list(cols[k]).length > 0;
  const g = {
    contrats: [["label"], ...(has("id") ? [["id"]] : [])],
    collabs: [["name", "nom"], ...(def.identity === "id" ? [["id"]] : [])],
    besoins: [["contrat", "label"]],
    capacites: [["collab"]],
    affectations: [["collab"], ["contrat", "label"]],
    plan: [["ligne"], ["label"]],
    absences: [["collab"]],
  }[role] || [];
  return g.map((keys) => (keys.some(has) ? keys.filter(has) : null));
}

function locateHeader(rows, cols, groups) {
  const aliases = Object.fromEntries(Object.entries(cols).map(([k, v]) => [k, list(v).map(norm)]));
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = (rows[i] || []).map(norm);
    const col = {};
    for (const [k, names] of Object.entries(aliases)) {
      if (!names.length) continue;
      const j = cells.findIndex((c) => c && names.includes(c));
      if (j >= 0) col[k] = j;
    }
    if (groups.every((keys) => keys.some((k) => col[k] !== undefined))) {
      const months = [];
      (rows[i] || []).forEach((c, j) => {
        const m = monthHeader(c);
        if (m) months.push([j, m]);
      });
      return { index: i, col, months };
    }
  }
  return null;
}

const ligneKind = (s) => {
  const k = norm(s);
  return k.startsWith("besoin") ? "besoin" : k.startsWith("affect") ? "affectation" : k.startsWith("absen") || k.startsWith("indispo") ? "absence" : null;
};

export function parse(wb, def) {
  const warnings = [];
  const roles = def.roles || {};
  const titles = (role, sheet) => {
    const t = roles[role].cols || {};
    return Object.entries(t).filter(([, v]) => list(v).length).map(([k, v]) => `${k} « ${list(v)[0]} »`).join(", ") || sheet;
  };

  // Ouvre un onglet et repère sa ligne de titres ; null si l'onglet n'est pas dans le fichier.
  const open = (role, required) => {
    const r = roles[role];
    if (!r || !list(r.sheet).length) return null;
    const name = findSheet(wb, r.sheet);
    if (!name) {
      if (required) throw new Error(`Onglet « ${list(r.sheet)[0]} » introuvable.`);
      const what = { besoins: "aucun besoin lu", affectations: "aucune affectation lue", capacites: "capacités calculées par l'application (jours ouvrés × quotité)", contrats: "contrats déduits des autres onglets" }[role];
      if (what) warnings.push(`Onglet « ${list(r.sheet)[0]} » introuvable : ${what}.`);
      return null;
    }
    const rows = rowsOf(wb, name);
    if (role === "squad") return { name, rows };
    const groups = groupsFor(role, def, r.cols || {});
    if (groups.includes(null)) throw new Error(`Modèle « ${def.name} » incomplet : colonnes indispensables non renseignées pour l'onglet ${name}.`);
    const h = locateHeader(rows, r.cols || {}, groups);
    if (!h) throw new Error(`Onglet ${name} : ligne de titres introuvable (colonnes attendues : ${titles(role, name)}).`);
    const meta = ROLES.find((x) => x.key === role);
    if (meta?.months && !h.months.length) throw new Error(`Onglet ${name} : aucune colonne de mois reconnue (titres attendus : 2027-01, 01/2027, janv. 27 ou une date).`);
    return { name, rows, ...h };
  };

  // -- infos de la squad ------------------------------------------------------------------
  const info = {};
  const sq = open("squad", false);
  if (sq) {
    for (const row of sq.rows.slice(0, 40)) {
      for (let j = 0; j < (row || []).length - 1; j++) {
        const k = norm(row[j]);
        const v = row[j + 1];
        if (v === null || v === undefined || v === "") continue;
        if (k === "squad" || k === "nom de la squad" || k === "equipe") info.squad ??= String(v).trim();
        if (k.startsWith("mis a jour") || k.startsWith("mise a jour") || k === "date de mise a jour") {
          try {
            info.updatedAt ??= dateValue(v);
          } catch (e) {
            warnings.push(`Onglet ${sq.name} : ${e.message}`);
          }
        }
      }
    }
  }

  // -- contrats -------------------------------------------------------------------------
  const contracts = new Map(); // id ou libellé normalisé → contrat
  const contractList = [];
  const typeOf = (typeTxt, client, where, what) => {
    const type = TYPE(typeTxt) || (client ? "RUN" : "INTERNE");
    if (typeTxt && !TYPE(typeTxt)) warnings.push(`${where} : type « ${typeTxt} » inconnu, ${type} retenu.`);
    else if (!typeTxt && what) warnings.push(`${where} : type manquant pour ${what}, ${type} retenu.`);
    return type;
  };
  const ct = open("contrats", false);
  if (ct) {
    for (let i = ct.index + 1; i < ct.rows.length; i++) {
      const row = ct.rows[i];
      const id = text(row, ct.col.id);
      const label = text(row, ct.col.label);
      if (!label) continue; // emplacement libre
      const where = `Onglet ${ct.name} ligne ${i + 1}`;
      const key = norm(id || label);
      if (contracts.has(key)) {
        warnings.push(`${where} : ${id || label} en double, seule la première ligne est retenue.`);
        continue;
      }
      const client = text(row, ct.col.client);
      let start = null, end = null;
      try {
        start = ct.col.start !== undefined ? dateValue(row[ct.col.start]) : null;
        end = ct.col.end !== undefined ? dateValue(row[ct.col.end]) : null;
      } catch (e) {
        warnings.push(`${where} : ${e.message}, dates de ${id || label} ignorées.`);
      }
      const c = { id: id || null, client: client || null, label, type: typeOf(text(row, ct.col.type), client, where, id || label), dp: text(row, ct.col.dp) || null, start, end, line: i + 1, sheet: ct.name, values: {}, profiles: {} };
      contracts.set(key, c);
      if (id && !contracts.has(norm(label))) contracts.set(norm(label), c);
      contractList.push(c);
    }
  }
  const contractRef = (v) => contracts.get(norm(v)) || (v.includes(" | ") ? contracts.get(norm(v.split(" | ")[0])) : undefined);

  // -- collaborateurs ---------------------------------------------------------------------
  const cb = open("collabs", true);
  const byLocal = new Map(), byName = new Map(), collabs = [];
  for (let i = cb.index + 1; i < cb.rows.length; i++) {
    const row = cb.rows[i];
    if (empty(row)) continue;
    const where = `Onglet ${cb.name} ligne ${i + 1}`;
    const id = text(row, cb.col.id);
    let nom = text(row, cb.col.nom), prenom = text(row, cb.col.prenom);
    if (!nom && cb.col.name !== undefined) ({ nom, prenom } = splitName(text(row, cb.col.name)));
    const full = `${prenom} ${nom}`.trim();
    if (!full) continue; // identifiant préparé sans collaborateur
    if (def.identity === "id" && !id) {
      warnings.push(`${where} : identifiant manquant, ${full} ignoré.`);
      continue;
    }
    const key = def.identity === "id" ? norm(id) : norm(full);
    if (byName.has(norm(full)) || (id && byLocal.has(norm(id)))) {
      warnings.push(`${where} : ${full}${id ? ` (${id})` : ""} déjà listé, ligne ignorée.`);
      continue;
    }
    const c = { key, matricule: id || "", nom, prenom, profil: text(row, cb.col.profil) || null, skills: text(row, cb.col.skills) || null, dp: text(row, cb.col.dp) || null, volant: cb.col.volant !== undefined && truthy(row[cb.col.volant]), quotite: 1, arrive: null, depart: null, line: i + 1, where: `${cb.name} l.${i + 1}` };
    try {
      c.quotite = quotite(cb.col.quotite !== undefined ? row[cb.col.quotite] : null);
    } catch (e) {
      warnings.push(`${where} : ${e.message}, 100 % retenu pour ${full}.`);
    }
    try {
      c.arrive = cb.col.arrive !== undefined ? dateValue(row[cb.col.arrive]) : null;
      c.depart = cb.col.depart !== undefined ? dateValue(row[cb.col.depart]) : null;
      if (c.arrive && c.depart && c.depart < c.arrive) throw new Error("la date de départ précède l'arrivée");
    } catch (e) {
      warnings.push(`${where} : ${e.message}, dates de ${full} ignorées.`);
      c.arrive = c.depart = null;
    }
    if (id) byLocal.set(norm(id), c);
    byName.set(norm(full), c);
    collabs.push(c);
  }
  // Référence à un collaborateur : identifiant du fichier, sinon nom ; inconnu ici, il peut être dans une autre squad.
  const collabRef = (v) => {
    const c = byLocal.get(norm(v)) || byName.get(norm(v));
    return c ? { collab: c.key, who: `${c.prenom} ${c.nom}`.trim() } : { collab: norm(v), who: v };
  };

  // -- capacités ------------------------------------------------------------------------------
  const cp = open("capacites", false);
  if (cp) {
    for (let i = cp.index + 1; i < cp.rows.length; i++) {
      const row = cp.rows[i];
      const v = text(row, cp.col.collab);
      const c = v && (byLocal.get(norm(v)) || byName.get(norm(v)));
      if (c) c.capa = readMonths(row, cp.months, warnings, `Onglet ${cp.name} ligne ${i + 1}`);
    }
  }

  // -- lignes rattachées à une activité (besoins, affectations, plan mixte) --------------------
  const plan = [];
  const absences = [];
  const unknownRefs = new Set();
  const readActivityRows = (o, role) => {
    let last = {};
    for (let i = o.index + 1; i < o.rows.length; i++) {
      const row = o.rows[i];
      if (empty(row)) continue;
      const line = i + 1;
      const where = `Onglet ${o.name} ligne ${line}`;
      const ligne = role === "plan" ? ligneKind(text(row, o.col.ligne)) : role === "besoins" ? "besoin" : "affectation";
      if (!ligne) continue; // lignes calculées (non couvert, totaux)
      const ref = text(row, o.col.contrat);
      let act = null;
      if (o.col.contrat !== undefined && ref) {
        const c = contractRef(ref);
        if (!c) {
          const values = readMonths(row, o.months, [], where);
          if (Object.values(values).some((x) => x > 0) && !unknownRefs.has(ref)) {
            unknownRefs.add(ref);
            warnings.push(`${where} : ${ref} absent de l'onglet ${ct?.name || "des contrats"}, ligne ignorée.`);
          }
          continue;
        }
        act = c;
      } else if (o.col.label !== undefined) {
        // Cellules fusionnées ou laissées vides sous une activité : on reprend celles de la ligne au-dessus.
        const own = text(row, o.col.label);
        const label = own || last.label;
        const client = text(row, o.col.client) || (own ? "" : last.client);
        const typeTxt = text(row, o.col.type) || (own ? "" : last.typeTxt);
        const dp = text(row, o.col.dp) || (own ? "" : last.dp);
        if (ligne !== "absence") last = { label, client, typeTxt, dp };
        if (ligne !== "absence") {
          if (!label) {
            warnings.push(`${where} : activité manquante, ligne ignorée.`);
            continue;
          }
          act = { client: client || null, label, type: typeOf(typeTxt, client, where), dp: dp || null };
        }
      } else continue; // ni contrat ni activité sur la ligne : emplacement libre
      const who = text(row, o.col.collab);
      if (ligne !== "besoin" && !who) {
        if (ligne === "absence" || o.col.collab !== undefined) warnings.push(`${where} : collaborateur manquant, ligne ignorée.`);
        continue;
      }
      const values = readMonths(row, o.months, warnings, where);
      if (ligne === "absence") {
        absences.push({ line, ...collabRef(who), values, where: `${o.name} ligne ${line}` });
      } else if (ligne === "besoin") {
        const profil = text(row, o.col.profil);
        if (act.values) {
          // besoin d'un contrat de l'onglet contrats : cumulé sur le contrat (détail par profil)
          for (const [m, x] of Object.entries(values)) {
            act.values[m] = (act.values[m] || 0) + x;
            if (profil) (act.profiles[profil] ??= {})[m] = (act.profiles[profil][m] || 0) + x;
          }
        } else {
          plan.push({ line, ligne, ...act, values, profiles: profil ? { [profil]: values } : undefined, where: `${o.name} ligne ${line}` });
        }
      } else {
        plan.push({ line, ligne, client: act.client, type: act.type, label: act.label, dp: act.dp, ...collabRef(who), values, where: `${o.name} ligne ${line}` });
      }
    }
  };
  for (const role of ["besoins", "affectations", "plan"]) {
    const o = open(role, false);
    if (o) readActivityRows(o, role);
  }
  const ab = open("absences", false);
  if (ab) {
    for (let i = ab.index + 1; i < ab.rows.length; i++) {
      const row = ab.rows[i];
      const who = text(row, ab.col.collab);
      if (!who) continue;
      absences.push({ line: i + 1, ...collabRef(who), values: readMonths(row, ab.months, warnings, `Onglet ${ab.name} ligne ${i + 1}`), where: `${ab.name} ligne ${i + 1}` });
    }
  }
  // Chaque contrat devient une activité, même sans besoin ni affectation.
  plan.unshift(...contractList.map((c) => ({
    line: c.line, ligne: "besoin", client: c.client, type: c.type, label: c.label, dp: c.dp, ref: c.id, start: c.start, end: c.end,
    values: c.values, profiles: c.profiles, where: `${c.sheet} ligne ${c.line}`,
  })));
  return { squad: info.squad || null, updatedAt: info.updatedAt || null, collabs, plan, absences, warnings };
}

/** Classeur vierge d'un modèle : un onglet par contenu, titres de colonnes et mois de l'horizon. */
export function blank(def, months) {
  const out = [];
  for (const meta of ROLES) {
    const r = def.roles?.[meta.key];
    if (!r || !list(r.sheet).length) continue;
    if (meta.key === "squad") {
      out.push([list(r.sheet)[0], [["Squad", "[Nom de la squad]"], ["Mis à jour le", new Date().toLocaleDateString("fr-FR")]], [18, 30]]);
      continue;
    }
    const head = meta.cols.filter((k) => list(r.cols?.[k]).length).map((k) => list(r.cols[k])[0]);
    const all = [...head, ...(meta.months ? months : [])];
    out.push([list(r.sheet)[0], [all], all.map((t, i) => (i < head.length ? Math.max(10, String(t).length + 2) : 9))]);
  }
  out.push(["Lisez-moi", [
    [`PDC squad — modèle « ${def.name} » lu par le Plan de charge local`],
    ["Un fichier par squad ; sans onglet Squad, le nom de la squad est tiré du nom du fichier (PDC_Squad_<Squad>.xlsx)."],
    ["Onglets et colonnes sont repérés par leur titre : ordre libre, colonnes supplémentaires (calculs, commentaires) ignorées."],
    ["Colonnes de mois : 2027-01, 01/2027, janv. 27 ou une date ; valeurs en jours-homme."],
  ], [120]]);
  return out;
}

// -- analyse d'un fichier exemple (import d'un modèle) ------------------------------------------------

const ALIASES = (() => {
  const a = {};
  for (const b of BUILTINS) {
    for (const [role, r] of Object.entries(b.roles)) {
      a[role] ??= { sheet: [], cols: {} };
      a[role].sheet.push(...list(r.sheet).map(norm));
      for (const [k, v] of Object.entries(r.cols || {})) (a[role].cols[k] ??= []).push(...list(v).map(norm));
    }
  }
  a.besoins.sheet.push("besoin", "charge previsionnelle", "demande");
  a.affectations.sheet.push("affectation", "charge", "staffing");
  a.capacites.sheet.push("capacite", "disponibilite theorique");
  a.contrats.sheet.push("contrat", "projets", "projet", "activites");
  a.collabs.sheet.push("collaborateur", "equipe", "ressources");
  a.collabs.cols.id.push("trigramme", "id", "code collaborateur");
  for (const r of ["besoins", "affectations", "plan", "capacites", "absences"]) {
    const c = a[r].cols;
    if (r !== "capacites" && r !== "absences") {
      c.contrat = [...(c.contrat || []), "id contrat", "code contrat", "code projet", "choisir le contrat", "contrat", "projet"];
      c.label = [...(c.label || []), "activite", "libelle", "intitule"];
      c.client = [...(c.client || []), "client"];
      c.type = [...(c.type || []), "type", "nature"];
    }
    if (r !== "besoins") c.collab = [...(c.collab || []), "id collaborateur", "matricule", "trigramme", "collaborateur", "ressource"];
  }
  a.besoins.cols.profil = ["profil", "competence", "role"];
  a.contrats.cols.label.push("intitule", "libelle", "projet");
  a.contrats.cols.id.push("code", "code projet", "code contrat", "id projet");
  a.contrats.cols.type.push("nature");
  return a;
})();

/** Onglets d'un classeur : ligne de titres présumée, titres, mois, exemples de valeurs. */
export function describe(wb) {
  return wb.SheetNames.map((name) => {
    const rows = rowsOf(wb, name);
    let best = 0, bestCount = -1;
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const n = (rows[i] || []).filter((c) => (typeof c === "string" && c.trim()) || monthHeader(c)).length;
      if (n > bestCount) [best, bestCount] = [i, n];
    }
    const head = rows[best] || [];
    const headers = [];
    head.forEach((c, j) => {
      const month = monthHeader(c);
      const title = month || (c === null || c === undefined ? "" : String(c).trim());
      if (!title) return;
      const samples = [];
      for (let i = best + 1; i < Math.min(rows.length, best + 400) && samples.length < 3; i++) {
        const v = rows[i]?.[j];
        if (v !== null && v !== undefined && String(v).trim() !== "") samples.push(typeof v === "number" ? Math.round(v * 100) / 100 : String(v).slice(0, 40));
      }
      headers.push({ col: j, title, month: month || null, samples });
    });
    return { name, headerRow: best + 1, rows: rows.length, headers };
  });
}

/** Proposition de modèle d'après les noms d'onglets et les titres de colonnes. */
export function propose(sheets, fileName) {
  const used = new Set();
  const roles = {};
  const pick = (role) => {
    const al = ALIASES[role];
    const cand = sheets.filter((s) => !used.has(s.name));
    const exact = cand.find((s) => al.sheet.includes(norm(s.name)));
    const loose = exact || cand.find((s) => al.sheet.some((x) => norm(s.name).startsWith(x)));
    return loose || null;
  };
  for (const role of ["contrats", "collabs", "besoins", "capacites", "affectations", "plan", "absences", "squad"]) {
    const s = pick(role);
    if (!s) continue;
    if (role === "plan" && !s.headers.some((h) => ["ligne", "type de ligne"].includes(norm(h.title)))) continue;
    const meta = ROLES.find((r) => r.key === role);
    if (meta.months && !s.headers.some((h) => h.month)) continue;
    const cols = {};
    const titles = s.headers.filter((h) => !h.month).map((h) => h.title);
    for (const k of meta.cols) {
      const al = ALIASES[role].cols?.[k] || [];
      const t = al.map((a) => titles.find((x) => norm(x) === a)).find(Boolean);
      if (t && !Object.values(cols).some((v) => v[0] === t)) cols[k] = [t];
    }
    if (cols.contrat && (role === "besoins" || role === "affectations")) for (const k of ["client", "type", "label", "dp"]) delete cols[k];
    used.add(s.name);
    roles[role] = role === "squad" ? { sheet: [s.name] } : { sheet: [s.name], cols };
  }
  const idTitle = norm(roles.collabs?.cols?.id?.[0]);
  const identity = ["matricule", "trigramme", "identifiant"].includes(idTitle) || !(roles.collabs?.cols?.name || roles.collabs?.cols?.nom) ? "id" : "name";
  const base = String(fileName || "Nouveau modèle").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return { name: base, identity, detect: [], roles };
}
