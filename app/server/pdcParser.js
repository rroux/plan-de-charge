// Lecture d'un fichier PDC squad.
//
// Plusieurs modèles de classeur sont reconnus (dossier pdc/) ; pour chaque fichier, le premier modèle dont
// detect() répond oui est utilisé. Chaque modèle rend le même format commun, consolidé par model.js :
//   collabs   : { key, matricule, nom, prenom, profil, skills, dp, volant, quotite, arrive, depart, capa?, where }
//               key = identifiant qui relie un collaborateur d'un fichier à l'autre ; capa = { "AAAA-MM": jours }
//   plan      : { ligne: "besoin" | "affectation", client, type, label, dp, collab?, who?, values, profiles?,
//                 ref?, start?, end?, where }        (values = { "AAAA-MM": jours-homme })
//   absences  : { collab, who, values, where }
//
// Ajouter un modèle : créer pdc/<modele>.js (id, label, detect, parse, blank) et l'ajouter à TEMPLATES
// ci-dessous, avant les modèles plus génériques ; incrémenter PARSER_VERSION.
import fs from "node:fs/promises";
import * as XLSX from "xlsx";
import * as cloud from "./pdc/cloud.js";
import * as simple from "./pdc/simple.js";
import { squadFromFileName } from "./pdc/util.js";

export { monthHeader, norm, squadFromFileName } from "./pdc/util.js";

// À incrémenter quand la lecture change : les fichiers déjà lus sont alors relus au scan suivant.
export const PARSER_VERSION = 2;

export const TEMPLATES = [cloud, simple];

export const templatesInfo = () => TEMPLATES.map((t) => ({ id: t.id, label: t.label }));

export function detectTemplate(wb) {
  return TEMPLATES.find((t) => t.detect(wb)) || null;
}

export async function parsePdcFile(filePath, fileName, code) {
  const wb = XLSX.read(await fs.readFile(filePath), { type: "buffer", cellFormula: false, cellHTML: false, cellText: false, cellStyles: false, bookVBA: false });
  const t = detectTemplate(wb);
  if (!t) {
    throw new Error(`Modèle de PDC squad non reconnu (onglets : ${wb.SheetNames.join(", ")}). Modèles connus : ${TEMPLATES.map((x) => x.label).join(" ; ")}.`);
  }
  const r = t.parse(wb);
  return {
    template: t.id,
    templateLabel: t.label,
    squad: r.squad || squadFromFileName(fileName, code),
    squadFromFile: Boolean(r.squad),
    updatedAt: r.updatedAt || null,
    collabs: r.collabs,
    plan: r.plan,
    absences: r.absences,
    warnings: r.warnings.slice(0, 200),
  };
}

/** Modèle vierge (xlsx) d'un modèle de PDC squad. */
export function blankTemplate(id, months) {
  const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
  const wb = XLSX.utils.book_new();
  for (const [title, rows, widths] of t.blank(months)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, title);
  }
  return { id: t.id, buf: XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) };
}
