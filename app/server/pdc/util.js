// Outils communs aux modèles de PDC squad : titres normalisés, mois, dates, nombres.
import * as XLSX from "xlsx";

export const norm = (s) =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim();

const MOIS = { janv: 1, janvier: 1, fevr: 2, fev: 2, fevrier: 2, mars: 3, mar: 3, avr: 4, avril: 4, mai: 5, juin: 6, juil: 7, juillet: 7, aout: 8, sept: 9, sep: 9, septembre: 9, oct: 10, octobre: 10, nov: 11, novembre: 11, dec: 12, decembre: 12 };

const pad = (n) => String(n).padStart(2, "0");

export function serialToIso(n) {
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
export function dateValue(v) {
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
export function numValue(v) {
  if (v === null || v === undefined || (typeof v === "string" && !v.trim())) return null;
  if (typeof v === "number") return v;
  const s = String(v).trim().replace(/[\s  ]/g, "").replace(",", ".");
  const pct = s.endsWith("%");
  const n = Number(pct ? s.slice(0, -1) : s);
  if (!Number.isFinite(n)) throw new Error(`« ${String(v).slice(0, 20)} » n'est pas un nombre`);
  return pct ? n / 100 : n;
}

export function quotite(v) {
  const n = numValue(v);
  if (n === null) return 1;
  const q = n > 1 ? n / 100 : n; // 80 → 0,8
  if (!(q > 0 && q <= 1)) throw new Error(`quotité « ${v} » hors limites`);
  return q;
}

export const truthy = (v) => ["oui", "o", "x", "yes", "1", "true", "vrai", "volant"].includes(norm(v));

export function findSheet(wb, names) {
  return wb.SheetNames.find((n) => names.includes(norm(n))) || wb.SheetNames.find((n) => names.some((x) => norm(n).startsWith(x)));
}

export const rowsOf = (wb, name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true });

/** Ligne d'en-têtes : la première (sur 30) qui contient toutes les colonnes demandées. */
export function header(rows, required, COLS) {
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

export const text = (row, j) => (j === undefined || row[j] === null || row[j] === undefined ? "" : String(row[j]).trim());
export const empty = (row) => !row || row.every((v) => v === null || v === undefined || String(v).trim() === "");

export const TYPE = (s) => {
  const t = norm(s);
  if (t.includes("build") || t.includes("projet")) return "BUILD";
  if (t.includes("int")) return "INTERNE";
  if (t.includes("run") || t.includes("contrat") || t.includes("recurrent")) return "RUN";
  return null;
};

export function readMonths(row, months, warnings, where) {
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

/** Nom de squad déduit du nom de fichier : PDC_SQUAD_Cloud-Infra_2027.xlsx → « Cloud-Infra ». */
export function squadFromFileName(fileName, code) {
  let base = fileName.replace(/\.[^.]+$/, "");
  if (code) base = base.replace(new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "");
  base = base.replace(/\((copie|copy)[^)]*\)/gi, "").replace(/[_-]?(v\d+|20\d\d)(?=$|[_\s-])/gi, "");
  return base.replace(/^[\s_-]+|[\s_-]+$/g, "").replace(/_/g, " ").trim() || fileName;
}

/** « Solene GALOU » → { prenom: "Solene", nom: "GALOU" } : les mots en capitales forment le nom. */
export function splitName(full) {
  const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { prenom: "", nom: "" };
  const isUpper = (w) => /\p{L}/u.test(w) && w === w.toUpperCase() && w.replace(/[^\p{L}]/gu, "").length > 1;
  const first = parts.findIndex(isUpper);
  if (first > 0 && parts.slice(first).every(isUpper)) return { prenom: parts.slice(0, first).join(" "), nom: parts.slice(first).join(" ") };
  if (parts.length === 1) return { prenom: "", nom: parts[0] };
  return { prenom: parts.slice(0, -1).join(" "), nom: parts.at(-1) };
}
