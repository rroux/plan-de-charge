// Exports Excel : plan de charge consolidé, capacité, besoins non couverts (staffing).
import * as XLSX from "xlsx";
import { label } from "./cal.js";
import { compute } from "./model.js";

function names(data) {
  const m = (xs) => new Map(xs.map((x) => [x.id, x.name]));
  return { clients: m(data.clients), dps: m(data.dps), squads: m(data.squads) };
}

function sheet(wb, title, rows, widths) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = widths.map((wch) => ({ wch }));
  if (rows.length > 1) ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: rows[0].length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, title);
}

const out = (wb) => XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });

function staffingRows(data, comp) {
  const { clients, dps, squads } = names(data);
  const rows = [];
  for (const a of data.activities) {
    const x = comp.acts.get(a.id);
    comp.months.forEach((m, i) => {
      if (x.nc[i] > 0) rows.push([label(m), m, clients.get(a.client_id) || "OPEN interne", a.label, a.type, dps.get(a.dp_id) || "", squads.get(a.squad_id) || "", x.need[i], x.aff[i], x.nc[i]]);
    });
  }
  rows.sort((p, q) => p[1].localeCompare(q[1]) || q[9] - p[9]);
  return rows;
}

function staffingSheet(wb, data, comp) {
  const rows = staffingRows(data, comp);
  const head = ["Mois", "Mois (AAAA-MM)", "Client", "Activité", "Type", "DP", "Squad", "Besoin (j)", "Affecté (j)", "Non couvert (j)"];
  sheet(wb, "Besoins non couverts", [head, ...rows, ["Total", "", "", "", "", "", "", null, null, rows.reduce((s, r) => s + r[9], 0)]], [10, 12, 24, 32, 9, 18, 18, 11, 11, 13]);
}

export function exportPlan(data) {
  const comp = compute(data);
  const { clients, dps, squads } = names(data);
  const collabs = new Map(data.collabs.map((c) => [c.id, c]));
  const head = ["Client", "Type", "Activité", "DP", "Squad", "Ligne", "Matricule", "Collaborateur", ...comp.months];
  const rows = [head];
  for (const a of data.activities) {
    const x = comp.acts.get(a.id);
    const base = [a.client_id ? clients.get(a.client_id) : "", a.type, a.label, dps.get(a.dp_id) || "", squads.get(a.squad_id) || ""];
    rows.push([...base, "Besoin", "", "", ...x.need]);
    const per = new Map();
    for (const [c, aa, m, v] of data.asg) {
      if (aa !== a.id) continue;
      if (!per.has(c)) per.set(c, Array(comp.months.length).fill(null));
      per.get(c)[comp.months.indexOf(m)] = v;
    }
    const ids = [...per.keys()].sort((p, q) => collabs.get(p).kind.localeCompare(collabs.get(q).kind) || collabs.get(p).nom.localeCompare(collabs.get(q).nom, "fr"));
    for (const id of ids) {
      const c = collabs.get(id);
      rows.push([...base, "Affectation", c.matricule, `${c.prenom} ${c.nom}`.trim() + (c.kind === "volant" ? " (volant)" : ""), ...per.get(id)]);
    }
    rows.push([...base, "Non couvert", "", "", ...x.nc.map((v) => v || null)]);
  }
  const wb = XLSX.utils.book_new();
  sheet(wb, "Plan de charge", rows, [24, 9, 30, 18, 18, 13, 11, 26, ...comp.months.map(() => 9)]);
  staffingSheet(wb, data, comp);
  const info = [
    ["Plan de charge consolidé — export"],
    [`Exporté le ${new Date().toLocaleString("fr-FR")} · horizon ${label(comp.months[0])} → ${label(comp.months.at(-1))} · jours-homme`],
    [""],
    ["Consolidation des PDC squad lus au dernier scan. Lignes « Besoin » : besoin prévisionnel (vide = non renseigné, 0 = besoin nul)."],
    ["Lignes « Affectation » : jours affectés nominativement. Lignes « Non couvert » : calculées (besoin − affecté, par mois)."],
    ["Ce fichier ne se réimporte pas : les données se corrigent dans le PDC squad de chaque squad."],
  ];
  sheet(wb, "Lisez-moi", info, [120]);
  return out(wb);
}

export function exportStaffing(data) {
  const wb = XLSX.utils.book_new();
  staffingSheet(wb, data, compute(data));
  return out(wb);
}

export function exportCapacity(data) {
  const comp = compute(data);
  const { dps, squads } = names(data);
  const acts = new Map(data.activities.map((a) => [a.id, a]));
  const byType = new Map();
  for (const [c, a, m, v] of data.asg) {
    const k = `${c}|${m}|${acts.get(a)?.type || "RUN"}`;
    byType.set(k, (byType.get(k) || 0) + v);
  }
  const head = ["Matricule", "Collaborateur", "Profil", "Compétences", "Squad", "Rattachement", "Type", "Quotité", "Mois", "Capacité brute",
    "Indisponibilités", "Capacité nette", "RUN", "BUILD", "Interne", "Total affecté", "Disponible", "Taux de charge"];
  const rows = [head];
  const list = [...comp.collabs.values()].sort((p, q) => p.c.nom.localeCompare(q.c.nom, "fr") || p.c.prenom.localeCompare(q.c.prenom, "fr"));
  for (const x of list) {
    const c = x.c;
    comp.months.forEach((m, i) => {
      const capn = x.capN[i];
      const t = (ty) => byType.get(`${c.id}|${m}|${ty}`) || 0;
      rows.push([c.matricule, `${c.prenom} ${c.nom}`.trim(), c.profil, c.skills, squads.get(c.squad_id) || "",
        c.kind === "volant" ? "Volant" : dps.get(c.dp_id) || "", c.kind === "volant" ? "Volant" : "Équipe DP", c.quotite, m,
        x.capB[i], x.abs[i], capn, t("RUN"), t("BUILD"), t("INTERNE"), x.chg[i], x.dispo[i], capn ? Math.round((x.chg[i] / capn) * 1000) / 1000 : null]);
    });
  }
  const wb = XLSX.utils.book_new();
  sheet(wb, "Capacité", rows, [10, 24, 22, 30, 18, 18, 11, 8, 9, 10, 10, 10, 8, 8, 8, 10, 10, 10]);
  return out(wb);
}

/** Modèle vierge de PDC squad (format provisoire), avec une ligne d'exemple par onglet. */
export function templatePdc(months) {
  const wb = XLSX.utils.book_new();
  sheet(wb, "Squad", [["Squad", "[Nom de la squad]"], ["Mis à jour le", new Date().toLocaleDateString("fr-FR")]], [18, 30]);
  sheet(wb, "Équipe", [
    ["Matricule", "Nom", "Prénom", "Profil", "Compétences", "DP", "Volant", "Quotité", "Arrivée", "Départ"],
    ["M0001", "[NOM]", "[Prénom]", "Ingénieur systèmes", "Linux, Azure", "[DP]", "Non", "100%", "", ""],
  ], [11, 18, 16, 22, 30, 20, 8, 9, 11, 11]);
  sheet(wb, "Plan", [
    ["Client", "Type", "Activité", "DP", "Ligne", "Matricule", ...months],
    ["[Client]", "RUN", "[Contrat]", "[DP]", "Besoin", "", ...months.map(() => 20)],
    ["[Client]", "RUN", "[Contrat]", "[DP]", "Affectation", "M0001", ...months.map(() => 15)],
    ["", "INTERNE", "Formation", "", "Affectation", "M0001", 2, ...months.slice(1).map(() => null)],
  ], [22, 9, 28, 20, 12, 11, ...months.map(() => 9)]);
  sheet(wb, "Absences", [["Matricule", ...months], ["M0001", 3, ...months.slice(1).map(() => null)]], [11, ...months.map(() => 9)]);
  sheet(wb, "Lisez-moi", [
    ["PDC squad — format provisoire lu par le Plan de charge local"],
    ["Un fichier par squad. Les onglets et les colonnes sont repérés par leur titre (ordre libre, colonnes en plus ignorées)."],
    ["Équipe : une ligne par collaborateur (Matricule et Nom obligatoires). Volant : Oui / Non. Quotité : 100%, 80% ou 0,8."],
    ["Plan : une ligne Besoin par activité, une ligne Affectation par collaborateur, une colonne par mois (2027-01, 01/2027 ou janv. 27)."],
    ["Type : RUN, BUILD ou INTERNE. Une activité est identifiée par Client + Type + Activité, identiques d'une squad à l'autre."],
    ["Absences (facultatif) : jours d'indisponibilité par collaborateur et par mois."],
  ], [120]);
  return out(wb);
}
