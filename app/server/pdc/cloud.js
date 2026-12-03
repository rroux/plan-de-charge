// Modèle « PDC Squad Cloud » : onglets CONTRATS, COLLABORATEURS, BESOINS, CAPACITES, AFFECTATIONS
// (DISPONIBILITES est calculé dans le classeur et n'est pas lu).
//
//  - CONTRATS : ID contrat, Client, Contrat / Projet, Type (RUN / BUILD), Début, Fin ;
//  - COLLABORATEURS : ID collaborateur (propre au fichier), Collaborateur (« Prénom NOM »), Profil, Quotité ;
//  - BESOINS : un contrat × un profil par ligne, jours-homme par mois ; le besoin d'un contrat est la somme
//    de ses profils (détail par profil conservé) ;
//  - CAPACITES : capacité effective par collaborateur et par mois (base à 100 % × quotité, déjà calculée
//    dans le classeur) ; elle remplace le calcul calendrier de l'application pour les mois présents ;
//  - AFFECTATIONS : collaborateur × contrat, jours-homme par mois.
//
// Les ID collaborateur (P001…) sont propres à chaque fichier : d'un PDC squad à l'autre, un collaborateur
// est reconnu par son nom.
import { dateValue, empty, findSheet, header, norm, numValue, quotite, readMonths, rowsOf, splitName, text, TYPE } from "./util.js";

export const id = "cloud";
export const label = "PDC Squad Cloud (CONTRATS · COLLABORATEURS · BESOINS · CAPACITES · AFFECTATIONS)";

const SHEETS = {
  contrats: ["contrats", "contrat"],
  collabs: ["collaborateurs", "collaborateur"],
  besoins: ["besoins", "besoin"],
  capacites: ["capacites", "capacite"],
  affectations: ["affectations", "affectation"],
};

const COLS = {
  contratId: ["id contrat", "code contrat", "ref contrat"],
  choix: ["choisir le contrat", "contrat selectionne", "selection contrat"],
  client: ["client"],
  label: ["contrat / projet", "contrat projet", "contrat", "projet", "libelle"],
  type: ["type"],
  debut: ["debut", "date de debut"],
  fin: ["fin", "date de fin"],
  collabId: ["id collaborateur", "id collab", "matricule"],
  collab: ["collaborateur", "nom", "nom prenom", "prenom nom"],
  profil: ["profil", "competence"],
  quotite: ["quotite"],
};

export function detect(wb) {
  return Boolean(findSheet(wb, SHEETS.contrats) && findSheet(wb, SHEETS.collabs) && (findSheet(wb, SHEETS.affectations) || findSheet(wb, SHEETS.besoins)));
}

/** ID du contrat d'une ligne : colonne « ID contrat », sinon début de « Choisir le contrat » (« S01-C001 | … »). */
function contractOf(row, col) {
  const id = text(row, col.contratId);
  if (id) return id;
  const choix = text(row, col.choix);
  return choix ? choix.split(" | ")[0].trim() : "";
}

function readContracts(wb, warnings) {
  const name = findSheet(wb, SHEETS.contrats);
  const rows = rowsOf(wb, name);
  const h = header(rows, ["contratId", "label"], COLS);
  if (!h) throw new Error(`Onglet ${name} : en-têtes introuvables (il faut au moins « ID contrat » et « Contrat / Projet »).`);
  const { col } = h;
  const out = new Map();
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    const cid = text(row, col.contratId);
    const lbl = text(row, col.label);
    if (!cid || !lbl) continue; // emplacements libres
    const where = `Onglet ${name} ligne ${i + 1}`;
    if (out.has(norm(cid))) {
      warnings.push(`${where} : ID contrat ${cid} en double, seule la première ligne est retenue.`);
      continue;
    }
    const typeTxt = text(row, col.type);
    const client = text(row, col.client);
    const type = TYPE(typeTxt) || (client ? "RUN" : "INTERNE");
    if (typeTxt && !TYPE(typeTxt)) warnings.push(`${where} : type « ${typeTxt} » inconnu, ${type} retenu.`);
    if (!typeTxt) warnings.push(`${where} : type manquant pour ${cid}, ${type} retenu.`);
    let start = null, end = null;
    try {
      start = col.debut !== undefined ? dateValue(row[col.debut]) : null;
      end = col.fin !== undefined ? dateValue(row[col.fin]) : null;
    } catch (e) {
      warnings.push(`${where} : ${e.message}, dates du contrat ${cid} ignorées.`);
    }
    out.set(norm(cid), { id: cid, client: client || null, label: lbl, type, start, end, line: i + 1 });
  }
  return out;
}

function readCollabs(wb, warnings) {
  const name = findSheet(wb, SHEETS.collabs);
  const rows = rowsOf(wb, name);
  const h = header(rows, ["collabId", "collab"], COLS);
  if (!h) throw new Error(`Onglet ${name} : en-têtes introuvables (il faut au moins « ID collaborateur » et « Collaborateur »).`);
  const { col } = h;
  const byId = new Map();
  const byName = new Map();
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    const cid = text(row, col.collabId);
    const full = text(row, col.collab);
    if (!full) continue; // identifiant préattribué sans collaborateur
    const where = `Onglet ${name} ligne ${i + 1}`;
    if (!cid) {
      warnings.push(`${where} : ID collaborateur manquant, ${full} ignoré.`);
      continue;
    }
    const key = norm(full);
    if (byName.has(key)) {
      warnings.push(`${where} : ${full} est déjà listé (${byName.get(key).matricule}), ligne ignorée.`);
      continue;
    }
    let q = 1;
    try {
      q = quotite(col.quotite !== undefined ? row[col.quotite] : null);
    } catch (e) {
      warnings.push(`${where} : ${e.message}, 100 % retenu pour ${full}.`);
    }
    const c = { key, matricule: cid, ...splitName(full), profil: text(row, col.profil) || null, skills: null, dp: null, volant: false, quotite: q, arrive: null, depart: null, line: i + 1, where: `${name} l.${i + 1}` };
    byId.set(norm(cid), c);
    byName.set(key, c);
  }
  return byId;
}

function readCapacities(wb, collabs, warnings) {
  const name = findSheet(wb, SHEETS.capacites);
  if (!name) {
    warnings.push("Onglet CAPACITES introuvable : capacités calculées par l'application (jours ouvrés × quotité).");
    return;
  }
  const rows = rowsOf(wb, name);
  const h = header(rows, ["collabId"], COLS);
  if (!h || !h.months.length) {
    warnings.push(`Onglet ${name} : en-têtes introuvables (« ID collaborateur » et colonnes de mois), capacités calculées par l'application.`);
    return;
  }
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    const c = collabs.get(norm(text(row, h.col.collabId)));
    if (!c) continue;
    c.capa = readMonths(row, h.months, warnings, `Onglet ${name} ligne ${i + 1}`);
  }
}

function readNeeds(wb, contracts, warnings) {
  const name = findSheet(wb, SHEETS.besoins);
  if (!name) {
    warnings.push("Onglet BESOINS introuvable : aucun besoin pour cette squad.");
    return new Map();
  }
  const rows = rowsOf(wb, name);
  const h = header(rows, ["profil"], COLS);
  if (!h || (h.col.contratId === undefined && h.col.choix === undefined)) throw new Error(`Onglet ${name} : en-têtes introuvables (il faut « ID contrat » ou « Choisir le contrat », et « Profil »).`);
  if (!h.months.length) throw new Error(`Onglet ${name} : aucune colonne de mois reconnue (titres attendus : 2027-01, 01/2027 ou janv. 27).`);
  const out = new Map(); // contrat → { values, profiles }
  const unknown = new Set();
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (empty(row)) continue;
    const cid = contractOf(row, h.col);
    if (!cid) continue;
    const where = `Onglet ${name} ligne ${i + 1}`;
    const values = readMonths(row, h.months, warnings, where);
    if (!contracts.has(norm(cid))) {
      // Lignes préparées pour des contrats pas encore créés : signalées seulement si elles portent des jours.
      if (Object.values(values).some((v) => v > 0) && !unknown.has(cid)) warnings.push(`${where} : contrat ${cid} absent de l'onglet CONTRATS, besoins ignorés.`);
      if (Object.values(values).some((v) => v > 0)) unknown.add(cid);
      continue;
    }
    const profil = text(row, h.col.profil) || "AUTRES";
    if (!out.has(norm(cid))) out.set(norm(cid), { values: {}, profiles: {} });
    const n = out.get(norm(cid));
    for (const [m, v] of Object.entries(values)) {
      n.values[m] = (n.values[m] || 0) + v;
      n.profiles[profil] ??= {};
      n.profiles[profil][m] = (n.profiles[profil][m] || 0) + v;
    }
  }
  return out;
}

function readAssignments(wb, contracts, collabs, warnings) {
  const name = findSheet(wb, SHEETS.affectations);
  if (!name) {
    warnings.push("Onglet AFFECTATIONS introuvable : aucune affectation pour cette squad.");
    return [];
  }
  const rows = rowsOf(wb, name);
  const h = header(rows, ["collabId"], COLS);
  if (!h || (h.col.contratId === undefined && h.col.choix === undefined)) throw new Error(`Onglet ${name} : en-têtes introuvables (il faut « ID collaborateur » et « ID contrat » ou « Choisir le contrat »).`);
  if (!h.months.length) throw new Error(`Onglet ${name} : aucune colonne de mois reconnue (titres attendus : 2027-01, 01/2027 ou janv. 27).`);
  const out = [];
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    const cid = contractOf(row, h.col);
    if (!cid) continue; // emplacement d'affectation non utilisé
    const line = i + 1;
    const where = `Onglet ${name} ligne ${line}`;
    const values = readMonths(row, h.months, warnings, where);
    const ct = contracts.get(norm(cid));
    const pid = text(row, h.col.collabId);
    const c = collabs.get(norm(pid));
    if (!ct) {
      if (Object.keys(values).length) warnings.push(`${where} : contrat ${cid} absent de l'onglet CONTRATS, affectation ignorée.`);
      continue;
    }
    if (!c) {
      if (Object.keys(values).length) warnings.push(`${where} : collaborateur ${pid || "(vide)"} absent de l'onglet COLLABORATEURS, affectation ignorée.`);
      continue;
    }
    out.push({ line, ligne: "affectation", client: ct.client, type: ct.type, label: ct.label, dp: null, collab: c.key, who: `${c.prenom} ${c.nom}`.trim(), values, where });
  }
  return out;
}

export function parse(wb) {
  const warnings = [];
  const contracts = readContracts(wb, warnings);
  const collabs = readCollabs(wb, warnings);
  readCapacities(wb, collabs, warnings);
  const needs = readNeeds(wb, contracts, warnings);
  const plan = [...contracts.values()].map((ct) => ({
    line: ct.line, ligne: "besoin", client: ct.client, type: ct.type, label: ct.label, dp: null, ref: ct.id, start: ct.start, end: ct.end,
    values: needs.get(norm(ct.id))?.values || {}, profiles: needs.get(norm(ct.id))?.profiles || {}, where: `CONTRATS l.${ct.line}`,
  }));
  plan.push(...readAssignments(wb, contracts, collabs, warnings));
  return { squad: null, updatedAt: null, collabs: [...collabs.values()], plan, absences: [], warnings };
}

/** Modèle vierge : onglets et titres lus par l'application (sans les formules du classeur d'origine). */
export function blank(months) {
  const ids = (p, n) => Array.from({ length: n }, (_, i) => `${p}${String(i + 1).padStart(3, "0")}`);
  return [
    ["CONTRATS", [["ID contrat", "Client", "Contrat / Projet", "Type", "Début", "Fin"], ...ids("S01-C", 20).map((x) => [x])], [12, 22, 30, 9, 11, 11]],
    ["COLLABORATEURS", [["ID collaborateur", "Collaborateur", "Profil", "Quotité"], ...ids("P", 50).map((x) => [x])], [16, 26, 12, 9]],
    ["BESOINS", [["ID contrat", "Profil", ...months]], [12, 12, ...months.map(() => 9)]],
    ["CAPACITES", [["ID collaborateur", "Collaborateur", "Profil", "Quotité", ...months], ...ids("P", 50).map((x) => [x])], [16, 26, 12, 9, ...months.map(() => 9)]],
    ["AFFECTATIONS", [["ID collaborateur", "ID contrat", ...months]], [16, 12, ...months.map(() => 9)]],
    ["Lisez-moi", [
      ["PDC squad — modèle « PDC Squad Cloud » lu par le Plan de charge local"],
      ["Un fichier par squad ; le nom de la squad est tiré du nom du fichier (PDC_Squad_<Squad>.xlsx)."],
      ["CONTRATS : un contrat par ligne. Type : RUN ou BUILD. Un contrat est reconnu d'une squad à l'autre par Client + Type + Contrat / Projet."],
      ["COLLABORATEURS : ID propre au fichier, nom « Prénom NOM » (c'est le nom qui relie un collaborateur d'un fichier à l'autre), profil, quotité."],
      ["BESOINS : jours-homme par contrat, profil et mois. CAPACITES : jours disponibles par mois (quotité appliquée). AFFECTATIONS : jours par collaborateur, contrat et mois."],
      ["Les colonnes calculées du classeur d'origine (sélections, recherches, DISPONIBILITES) peuvent être conservées : elles sont ignorées."],
    ], [120]],
  ];
}
