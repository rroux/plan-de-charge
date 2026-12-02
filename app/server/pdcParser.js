// Lecture d'un fichier PDC squad (format provisoire, voir README).
//
// Onglets et colonnes sont repérés par leur titre, sans tenir compte des accents ni de la casse :
// leur ordre est libre et les colonnes supplémentaires sont ignorées. Pour adapter l'application au
// format définitif, il suffit en général de compléter les listes de titres de SHEETS et COLS.
import fs from "node:fs/promises";
import * as XLSX from "xlsx";

// À incrémenter quand la lecture change : les fichiers déjà lus sont alors relus au scan suivant.
export const PARSER_VERSION = 1;

export const norm = (s) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim();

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

const MOIS = { janv: 1, janvier: 1, fevr: 2, fev: 2, fevrier: 2, mars: 3, mar: 3, avr: 4, avril: 4, mai: 5, juin: 6, juil: 7, juillet: 7, aout: 8, sept: 9, sep: 9, septembre: 9, oct: 10, octobre: 10, nov: 11, novembre: 11, dec: 12, decembre: 12 };

const pad = (n) => String(n).padStart(2, "0");

function serialToIso(n) {
  const d = XLSX.SSF.parse_date_code(n);
  return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : null;
}

/** Titre de colonne de mois → « AAAA-MM », sinon null. */
export function monthHeader(v) {
  if (typeof v === "number" && v > 20000 && v < 80000) return serialToIso(v)?.slice(0, 7) ?? null;
  const s = norm(v);
  if (!s) return null;
  let m = /^(20\d\d)[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/.exec(s);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad(+m[2])}`;
  m = /^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](20\d\d)$/.exec(s);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${pad(+m[1])}`;
  m = /^([a-z]+)\.?[\s-]*(\d{2}|\d{4})$/.exec(s);
  if (m && MOIS[m[1]]) return `${m[2].length === 2 ? "20" + m[2] : m[2]}-${pad(MOIS[m[1]])}`;
  return null;
}

/** Date d'une cellule → « AAAA-MM-JJ », null si vide ; lève une erreur si illisible. */
function dateValue(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return serialToIso(v);
  const s = String(v).trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{4})-(\d{2})$/.exec(s) || /^(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return m[1].length === 4 ? `${m[1]}-${m[2]}-01` : `${m[2]}-${pad(+m[1])}-01`;
  throw new Error(`date illisible « ${s.slice(0, 20)} »`);
}

/** Nombre de jours ou quotité : null si vide ; lève une erreur si ce n'est pas un nombre. */
function numValue(v) {
  if (v === null || v === undefined || (typeof v === "string" && !v.trim())) return null;
  if (typeof v === "number") return v;
  const s = String(v).trim().replace(/[\s  ]/g, "").replace(",", ".");
  const pct = s.endsWith("%");
  const n = Number(pct ? s.slice(0, -1) : s);
  if (!Number.isFinite(n)) throw new Error(`« ${String(v).slice(0, 20)} » n'est pas un nombre`);
  return pct ? n / 100 : n;
}

function quotite(v) {
  const n = numValue(v);
  if (n === null) return 1;
  const q = n > 1 ? n / 100 : n; // 80 → 0,8
  if (!(q > 0 && q <= 1)) throw new Error(`quotité « ${v} » hors limites`);
  return q;
}

const truthy = (v) => ["oui", "o", "x", "yes", "1", "true", "vrai", "volant"].includes(norm(v));

function findSheet(wb, kind) {
  const names = SHEETS[kind];
  return wb.SheetNames.find((n) => names.includes(norm(n))) || wb.SheetNames.find((n) => names.some((x) => norm(n).startsWith(x)));
}

const rowsOf = (wb, name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true });

/** Ligne d'en-têtes : la première (sur 30) qui contient toutes les colonnes demandées. */
function header(rows, required) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = (rows[i] || []).map(norm);
    if (required.every((k) => cells.some((c) => COLS[k].includes(c)))) {
      const col = {};
      for (const [k, names] of Object.entries(COLS)) {
        const j = cells.findIndex((c) => names.includes(c));
        if (j >= 0) col[k] = j;
      }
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

const text = (row, j) => (j === undefined || row[j] === null || row[j] === undefined ? "" : String(row[j]).trim());
const empty = (row) => !row || row.every((v) => v === null || v === undefined || String(v).trim() === "");

function readSquad(wb, warnings) {
  const name = findSheet(wb, "squad");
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
  const name = findSheet(wb, "equipe");
  if (!name) throw new Error("Onglet « Équipe » introuvable : ce fichier ne ressemble pas à un PDC squad.");
  const rows = rowsOf(wb, name);
  const h = header(rows, ["matricule"]);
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

const TYPE = (s) => {
  const t = norm(s);
  if (t.includes("build") || t.includes("projet")) return "BUILD";
  if (t.includes("int")) return "INTERNE";
  if (t.includes("run") || t.includes("contrat") || t.includes("recurrent")) return "RUN";
  return null;
};

function readMonths(row, months, warnings, where) {
  const values = {};
  for (const [j, m] of months) {
    try {
      const v = numValue(row[j]);
      if (v === null) continue;
      if (v < 0 || v > 10000) throw new Error(`valeur ${v} hors limites`);
      values[m] = (values[m] || 0) + v;
    } catch (e) {
      warnings.push(`${where}, ${m} : ${e.message}.`);
    }
  }
  return values;
}

function readPlan(wb, warnings) {
  const name = findSheet(wb, "plan");
  if (!name) {
    warnings.push("Onglet « Plan » introuvable : aucun besoin ni affectation pour cette squad.");
    return [];
  }
  const rows = rowsOf(wb, name);
  const h = header(rows, ["label", "ligne"]);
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
  const name = findSheet(wb, "absences");
  if (!name) return [];
  const rows = rowsOf(wb, name);
  const h = header(rows, ["matricule"]);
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

/** Nom de squad déduit du nom de fichier : PDC_SQUAD_Cloud-Infra_2027.xlsx → « Cloud-Infra ». */
export function squadFromFileName(fileName, code) {
  let base = fileName.replace(/\.[^.]+$/, "");
  if (code) base = base.replace(new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "");
  base = base.replace(/\((copie|copy)[^)]*\)/gi, "").replace(/[_-]?(v\d+|20\d\d)(?=$|[_\s-])/gi, "");
  return base.replace(/^[\s_-]+|[\s_-]+$/g, "").replace(/_/g, " ").trim() || fileName;
}

export async function parsePdcFile(filePath, fileName, code) {
  const wb = XLSX.read(await fs.readFile(filePath), { type: "buffer", cellFormula: false, cellHTML: false, cellText: false, cellStyles: false, bookVBA: false });
  const warnings = [];
  const info = readSquad(wb, warnings);
  const collabs = readEquipe(wb, warnings);
  const plan = readPlan(wb, warnings);
  const absences = [...readAbsences(wb, warnings), ...plan.filter((p) => p.ligne === "absence").map(({ line, matricule, values }) => ({ line, matricule, values }))];
  return {
    squad: info.squad || squadFromFileName(fileName, code),
    squadFromFile: Boolean(info.squad),
    updatedAt: info.updatedAt || null,
    collabs,
    plan: plan.filter((p) => p.ligne !== "absence"),
    absences,
    warnings: warnings.slice(0, 200),
  };
}
