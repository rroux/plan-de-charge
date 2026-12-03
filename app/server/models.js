// Modèles de PDC squad : intégrés (pdc/builtins.js, modifiables) et importés, enregistrés dans data/modeles.json.
//   { custom: [modèle…], overrides: { idIntégré: modèle }, order: [id…], disabled: [id…] }
import crypto from "node:crypto";
import { BUILTINS, ROLES } from "./pdc/builtins.js";
import { readJson, writeJson } from "./storage.js";

const FILE = "modeles.json";
let state = readJson(FILE, null) || {};
state = { custom: state.custom || [], overrides: state.overrides || {}, order: state.order || [], disabled: state.disabled || [] };
const save = () => writeJson(FILE, state);

const clone = (x) => JSON.parse(JSON.stringify(x));
const strList = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(";") : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 20);

/** Modèle nettoyé (seuls les contenus et colonnes connus sont gardés) ; lève une erreur s'il est inutilisable. */
export function cleanModel(input, id) {
  const name = String(input?.name || "").trim().slice(0, 80);
  if (!name) throw Object.assign(new Error("Donnez un nom au modèle."), { status: 400 });
  const roles = {};
  for (const meta of ROLES) {
    const r = input?.roles?.[meta.key];
    const sheet = strList(r?.sheet);
    if (!sheet.length) continue;
    const cols = {};
    for (const k of meta.cols) {
      const v = strList(r.cols?.[k]);
      if (v.length) cols[k] = v;
    }
    roles[meta.key] = meta.key === "squad" ? { sheet } : { sheet, cols };
  }
  const identity = input?.identity === "id" ? "id" : "name";
  const problems = [];
  if (!roles.collabs) problems.push("indiquez l'onglet des collaborateurs");
  else {
    if (!roles.collabs.cols.name && !roles.collabs.cols.nom) problems.push("indiquez la colonne du nom des collaborateurs");
    if (identity === "id" && !roles.collabs.cols.id) problems.push("indiquez la colonne de l'identifiant des collaborateurs (ou reconnaissez-les par leur nom)");
  }
  if (!roles.affectations && !roles.plan && !roles.besoins) problems.push("indiquez au moins l'onglet des affectations");
  if (roles.contrats && !roles.contrats.cols.label) problems.push("indiquez la colonne du libellé des contrats");
  for (const k of ["affectations", "capacites", "absences"]) if (roles[k] && !roles[k].cols.collab) problems.push(`indiquez la colonne du collaborateur de l'onglet ${roles[k].sheet[0]}`);
  for (const k of ["besoins", "affectations"]) if (roles[k] && !roles[k].cols.contrat && !roles[k].cols.label) problems.push(`indiquez la colonne du contrat ou de l'activité de l'onglet ${roles[k].sheet[0]}`);
  if (roles.plan && (!roles.plan.cols.ligne || !roles.plan.cols.label)) problems.push("indiquez les colonnes « Ligne » et « Activité » du plan mixte");
  if (problems.length) throw Object.assign(new Error(`Modèle incomplet : ${problems.join(" ; ")}.`), { status: 400 });
  return { id, name, description: String(input?.description || "").trim().slice(0, 200), identity, detect: strList(input?.detect), roles };
}

/** Tous les modèles, dans l'ordre de reconnaissance. */
export function listModels() {
  const all = [
    ...BUILTINS.map((b) => ({ ...clone(state.overrides[b.id] || b), id: b.id, builtin: true, modified: Boolean(state.overrides[b.id]) })),
    ...state.custom.map((c) => ({ ...clone(c), builtin: false, modified: false })),
  ];
  const rank = (m) => {
    const i = state.order.indexOf(m.id);
    return i >= 0 ? i : 1000 + (m.builtin ? -500 : 0) + all.indexOf(m);
  };
  return all.sort((a, b) => rank(a) - rank(b)).map((m) => ({ ...m, enabled: !state.disabled.includes(m.id) }));
}

export const activeModels = () => listModels().filter((m) => m.enabled);

/** Empreinte des modèles actifs : quand elle change, tous les fichiers sont relus au scan suivant. */
export function modelsVersion() {
  const json = JSON.stringify(activeModels().map(({ id, identity, detect, roles }) => ({ id, identity, detect, roles })));
  return crypto.createHash("sha1").update(json).digest("hex").slice(0, 12);
}

export function getModel(id) {
  const m = listModels().find((x) => x.id === id);
  if (!m) throw Object.assign(new Error("Modèle introuvable."), { status: 404 });
  return m;
}

export function saveModel(input, id) {
  if (id && BUILTINS.some((b) => b.id === id)) {
    state.overrides[id] = cleanModel(input, id);
  } else if (id) {
    const i = state.custom.findIndex((c) => c.id === id);
    if (i < 0) throw Object.assign(new Error("Modèle introuvable."), { status: 404 });
    state.custom[i] = cleanModel(input, id);
  } else {
    id = `m-${crypto.randomBytes(4).toString("hex")}`;
    state.custom.push(cleanModel(input, id));
    // Un modèle importé passe avant les modèles intégrés, plus génériques.
    state.order = [id, ...listModels().map((m) => m.id).filter((x) => x !== id)];
  }
  save();
  return id;
}

export function resetModel(id) {
  delete state.overrides[id];
  save();
}

export function deleteModel(id) {
  if (BUILTINS.some((b) => b.id === id)) throw Object.assign(new Error("Un modèle intégré ne se supprime pas : désactivez-le."), { status: 400 });
  state.custom = state.custom.filter((c) => c.id !== id);
  state.order = state.order.filter((x) => x !== id);
  state.disabled = state.disabled.filter((x) => x !== id);
  save();
}

export function setOrder(order, disabled) {
  const ids = new Set(listModels().map((m) => m.id));
  if (Array.isArray(order)) state.order = order.filter((x) => ids.has(x));
  if (Array.isArray(disabled)) state.disabled = disabled.filter((x) => ids.has(x));
  if (!activeModels().length) throw Object.assign(new Error("Gardez au moins un modèle actif."), { status: 400 });
  save();
}

/** Modèle à partager entre postes : la description seule, sans aucune donnée. */
export function exportModel(id) {
  const { name, description, identity, detect, roles } = getModel(id);
  return { format: "plan-de-charge/modele-pdc-squad", version: 1, name, description, identity, detect, roles };
}
