// Modèle « Format simple » : onglets Squad / Équipe / Plan / Absences (format provisoire d'origine).
// Onglets et colonnes sont repérés par leur titre (accents et casse ignorés, ordre libre).
import { dateValue, empty, findSheet, header, norm, quotite, readMonths, rowsOf, text, truthy, TYPE } from "./util.js";

export const id = "simple";
export const label = "Format simple (Squad · Équipe · Plan · Absences)";

const SHEETS = {
  squad: ["squad", "synthese", "infos", "informations"],
  equipe: ["equipe", "collaborateurs", "effectif", "ressources"],
  plan: ["plan", "plan de charge", "pdc", "affectations"],
  absences: ["absences", "indisponibilites", "conges"],
};

const COLS = {
  matricule: ["matricule", "id collaborateur", "identifiant", "trigramme"],
  nom: ["nom"],
  prenom: ["prenom"],
  nomComplet: ["collaborateur", "nom prenom", "prenom nom", "nom complet", "ressource"],
  profil: ["profil", "role", "poste", "fonction"],
  skills: ["competences", "competence", "skills"],
  dp: ["dp", "directeur de projet", "directeur projet", "rattachement"],
  volant: ["volant", "type collaborateur", "statut"],
  quotite: ["quotite", "temps de travail", "temps partiel", "tps"],
  arrive: ["arrivee", "date d arrivee", "entree", "date d entree", "debut"],
  depart: ["depart", "date de depart", "sortie", "date de sortie", "fin"],
  client: ["client"],
  type: ["type", "type d activite", "nature"],
  label: ["activite", "libelle", "contrat", "projet", "contrat / projet", "contrat projet"],
  ligne: ["ligne", "type de ligne"],
};

function readSquad(wb, warnings) {
  const name = findSheet(wb, SHEETS.squad);
  if (!name) return {};
  const out = {};
  for (const row of rowsOf(wb, name).slice(0, 40)) {
    for (let j = 0; j < (row || []).length - 1; j++) {
      const k = norm(row[j]);
      const v = row[j + 1];
      if (v === null || v === undefined || v === "") continue;
      if (k === "squad" || k === "nom de la squad" || k === "equipe") out.squad ??= String(v).trim();
      if (k.startsWith("mis a jour") || k.startsWith("mise a jour") || k === "date de mise a jour") {
        try {
          out.updatedAt ??= dateValue(v);
        } catch (e) {
          warnings.push(`Onglet ${name} : ${e.message}`);
        }
      }
    }
  }
  return out;
}

function readEquipe(wb, warnings) {
  const name = findSheet(wb, SHEETS.equipe);
  if (!name) throw new Error("Onglet « Équipe » introuvable : ce fichier ne ressemble pas à un PDC squad.");
  const rows = rowsOf(wb, name);
  const h = header(rows, ["matricule"], COLS);
  if (!h || (h.col.nom === undefined && h.col.nomComplet === undefined)) {
    throw new Error(`Onglet ${name} : en-têtes introuvables (il faut au moins « Matricule » et « Nom »).`);
  }
  const { col } = h;
  const out = [];
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (empty(row)) continue;
    const line = i + 1;
    const matricule = text(row, col.matricule);
    let nom = text(row, col.nom), prenom = text(row, col.prenom);
    if (!nom && col.nomComplet !== undefined) {
      const parts = text(row, col.nomComplet).split(/\s+/);
      prenom = parts.shift() || "";
      nom = parts.join(" ");
    }
    if (!matricule && !nom) continue;
    if (!matricule) {
      warnings.push(`Onglet ${name} ligne ${line} : matricule manquant, ${prenom} ${nom} ignoré.`);
      continue;
    }
    try {
      const c = {
        matricule, nom: nom || matricule, prenom, line,
        profil: text(row, col.profil) || null,
        skills: text(row, col.skills) || null,
        dp: text(row, col.dp) || null,
        volant: col.volant !== undefined && truthy(row[col.volant]),
        quotite: quotite(col.quotite !== undefined ? row[col.quotite] : null),
        arrive: col.arrive !== undefined ? dateValue(row[col.arrive]) : null,
        depart: col.depart !== undefined ? dateValue(row[col.depart]) : null,
      };
      if (c.arrive && c.depart && c.depart < c.arrive) throw new Error("la date de départ précède l'arrivée");
      out.push(c);
    } catch (e) {
      warnings.push(`Onglet ${name} ligne ${line} : ${e.message}, ${matricule} ignoré.`);
    }
  }
  return out;
}

function readPlan(wb, warnings) {
  const name = findSheet(wb, SHEETS.plan);
  if (!name) {
    warnings.push("Onglet « Plan » introuvable : aucun besoin ni affectation pour cette squad.");
    return [];
  }
  const rows = rowsOf(wb, name);
  const h = header(rows, ["label", "ligne"], COLS);
  if (!h) throw new Error(`Onglet ${name} : en-têtes introuvables (il faut au moins « Activité » et « Ligne »).`);
  if (!h.months.length) throw new Error(`Onglet ${name} : aucune colonne de mois reconnue (titres attendus : 2027-01, 01/2027 ou janv. 27).`);
  const { col } = h;
  const out = [];
  let last = {};
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (empty(row)) continue;
    const line = i + 1;
    const kind = norm(text(row, col.ligne));
    const ligne = kind.startsWith("besoin") ? "besoin" : kind.startsWith("affect") ? "affectation" : kind.startsWith("absen") || kind.startsWith("indispo") ? "absence" : null;
    if (!ligne) continue; // lignes calculées (non couvert, totaux)
    // Cellules fusionnées ou laissées vides sous une activité : on reprend l'activité de la ligne au-dessus.
    const label = text(row, col.label) || last.label;
    const client = col.client !== undefined ? text(row, col.client) || (text(row, col.label) ? "" : last.client) : "";
    const typeTxt = text(row, col.type) || (text(row, col.label) ? "" : last.typeTxt);
    const dp = text(row, col.dp) || (text(row, col.label) ? "" : last.dp);
    if (ligne !== "absence") last = { label, client, typeTxt, dp };
    const where = `Onglet ${name} ligne ${line}`;
    const matricule = text(row, col.matricule);
    if (ligne !== "besoin" && !matricule) {
      warnings.push(`${where} : matricule manquant, ligne ignorée.`);
      continue;
    }
    if (ligne !== "absence" && !label) {
      warnings.push(`${where} : activité manquante, ligne ignorée.`);
      continue;
    }
    const type = ligne === "absence" ? null : TYPE(typeTxt) || (client ? "RUN" : "INTERNE");
    if (ligne !== "absence" && typeTxt && !TYPE(typeTxt)) warnings.push(`${where} : type « ${typeTxt} » inconnu, ${type} retenu.`);
    out.push({ line, ligne, client: client || null, type, label: label || null, dp: dp || null, matricule: matricule || null, values: readMonths(row, h.months, warnings, where) });
  }
  return out;
}

function readAbsences(wb, warnings) {
  const name = findSheet(wb, SHEETS.absences);
  if (!name) return [];
  const rows = rowsOf(wb, name);
  const h = header(rows, ["matricule"], COLS);
  if (!h || !h.months.length) {
    warnings.push(`Onglet ${name} : en-têtes introuvables (« Matricule » et des colonnes de mois), onglet ignoré.`);
    return [];
  }
  const out = [];
  for (let i = h.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (empty(row)) continue;
    const matricule = text(row, h.col.matricule);
    if (!matricule) continue;
    out.push({ line: i + 1, matricule, values: readMonths(row, h.months, warnings, `Onglet ${name} ligne ${i + 1}`) });
  }
  return out;
}


/** Reconnaît le modèle : un onglet Équipe et un onglet Plan. */
export function detect(wb) {
  return Boolean(findSheet(wb, SHEETS.equipe) && findSheet(wb, SHEETS.plan));
}

/** Lecture au format commun (voir pdcParser.js). */
export function parse(wb) {
  const warnings = [];
  const info = readSquad(wb, warnings);
  const collabs = readEquipe(wb, warnings).map((c) => ({ ...c, key: norm(c.matricule), where: `Équipe l.${c.line}` }));
  const plan = readPlan(wb, warnings).map((p) => ({ ...p, collab: p.matricule ? norm(p.matricule) : null, who: p.matricule, where: `Plan ligne ${p.line}` }));
  const absences = [...readAbsences(wb, warnings).map((x) => ({ ...x, where: `Absences ligne ${x.line}` })), ...plan.filter((p) => p.ligne === "absence")]
    .map(({ line, matricule, values, where }) => ({ line, collab: norm(matricule), who: matricule, values, where }));
  return { squad: info.squad || null, updatedAt: info.updatedAt || null, collabs, plan: plan.filter((p) => p.ligne !== "absence"), absences, warnings };
}

/** Modèle vierge, avec une ligne d'exemple par onglet. */
export function blank(months) {
  return [
    ["Squad", [["Squad", "[Nom de la squad]"], ["Mis à jour le", new Date().toLocaleDateString("fr-FR")]], [18, 30]],
    ["Équipe", [
      ["Matricule", "Nom", "Prénom", "Profil", "Compétences", "DP", "Volant", "Quotité", "Arrivée", "Départ"],
      ["M0001", "[NOM]", "[Prénom]", "Ingénieur systèmes", "Linux, Azure", "[DP]", "Non", "100%", "", ""],
    ], [11, 18, 16, 22, 30, 20, 8, 9, 11, 11]],
    ["Plan", [
      ["Client", "Type", "Activité", "DP", "Ligne", "Matricule", ...months],
      ["[Client]", "RUN", "[Contrat]", "[DP]", "Besoin", "", ...months.map(() => 20)],
      ["[Client]", "RUN", "[Contrat]", "[DP]", "Affectation", "M0001", ...months.map(() => 15)],
      ["", "INTERNE", "Formation", "", "Affectation", "M0001", 2, ...months.slice(1).map(() => null)],
    ], [22, 9, 28, 20, 12, 11, ...months.map(() => 9)]],
    ["Absences", [["Matricule", ...months], ["M0001", 3, ...months.slice(1).map(() => null)]], [11, ...months.map(() => 9)]],
    ["Lisez-moi", [
      ["PDC squad — « Format simple » lu par le Plan de charge local"],
      ["Un fichier par squad. Les onglets et les colonnes sont repérés par leur titre (ordre libre, colonnes en plus ignorées)."],
      ["Équipe : une ligne par collaborateur (Matricule et Nom obligatoires). Volant : Oui / Non. Quotité : 100%, 80% ou 0,8."],
      ["Plan : une ligne Besoin par activité, une ligne Affectation par collaborateur, une colonne par mois (2027-01, 01/2027 ou janv. 27)."],
      ["Type : RUN, BUILD ou INTERNE. Une activité est identifiée par Client + Type + Activité, identiques d'une squad à l'autre."],
      ["Absences (facultatif) : jours d'indisponibilité par collaborateur et par mois."],
    ], [120]],
  ];
}
