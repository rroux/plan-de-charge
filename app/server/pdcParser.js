// Lecture d'un fichier PDC squad.
//
// Les modèles (pdc/builtins.js et data/modeles.json, voir models.js) sont essayés dans l'ordre ; le premier
// dont les onglets sont présents lit le fichier (pdc/engine.js). Format commun rendu, consolidé par model.js :
//   collabs   : { key, matricule, nom, prenom, profil, skills, dp, volant, quotite, arrive, depart, capa?, where }
//               key = identifiant qui relie un collaborateur d'un fichier à l'autre ; capa = { "AAAA-MM": jours }
//   plan      : { ligne: "besoin" | "affectation", client, type, label, dp, collab?, who?, values, profiles?,
//                 ref?, start?, end?, where }        (values = { "AAAA-MM": jours-homme })
//   absences  : { collab, who, values, where }
import fs from "node:fs/promises";
import * as XLSX from "xlsx";
import { blank, detect, parse } from "./pdc/engine.js";
import { squadFromFileName } from "./pdc/util.js";
import { activeModels, getModel } from "./models.js";

export { monthHeader, norm, squadFromFileName } from "./pdc/util.js";

// À incrémenter quand la lecture change : les fichiers déjà lus sont alors relus au scan suivant
// (un changement de modèle les fait aussi relire, voir modelsVersion()).
export const PARSER_VERSION = 3;

export const readWorkbook = (buf) => XLSX.read(buf, { type: "buffer", cellFormula: false, cellHTML: false, cellText: false, cellStyles: false, bookVBA: false });

/** Lecture d'un classeur avec un modèle donné, ou le premier modèle actif qui le reconnaît. */
export function parseWorkbook(wb, fileName, code, model) {
  const models = model ? [model] : activeModels();
  const t = models.find((m) => detect(wb, m));
  if (!t) {
    throw new Error(`Aucun modèle de PDC squad ne reconnaît ce fichier (onglets : ${wb.SheetNames.join(", ")}). Modèles actifs : ${models.map((x) => x.name).join(" ; ") || "aucun"}.`);
  }
  const r = parse(wb, t);
  return {
    template: t.id,
    templateLabel: t.name,
    squad: r.squad || squadFromFileName(fileName, code),
    squadFromFile: Boolean(r.squad),
    updatedAt: r.updatedAt || null,
    collabs: r.collabs,
    plan: r.plan,
    absences: r.absences,
    warnings: r.warnings.slice(0, 200),
  };
}

export async function parsePdcFile(filePath, fileName, code) {
  return parseWorkbook(readWorkbook(await fs.readFile(filePath)), fileName, code);
}

/** Classeur vierge (xlsx) d'un modèle. */
export function blankTemplate(id, months) {
  const m = id ? getModel(id) : activeModels()[0] || getModel("cloud");
  const wb = XLSX.utils.book_new();
  for (const [title, rows, widths] of blank(m, months)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, title.slice(0, 31));
  }
  return { id: m.id, name: m.name, buf: XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }) };
}
