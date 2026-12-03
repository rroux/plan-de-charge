import { exitAfterLog, LOG_FILE } from "./log.js";
import express from "express";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP_DIR, DATA_DIR } from "./storage.js";
import { addSource, deleteSource, getConfig, publicConfig, updateSettings, updateSource } from "./config.js";
import { consolidated, files, getHistory, invalidate, runScan, scanStatus, testSource } from "./scanner.js";
import { dataset } from "./model.js";
import { exportCapacity, exportPlan, exportStaffing } from "./exports.js";
import { blankTemplate, norm, parseWorkbook, readWorkbook } from "./pdcParser.js";
import { describe, propose } from "./pdc/engine.js";
import { ROLES } from "./pdc/builtins.js";
import { cleanModel, deleteModel, exportModel, listModels, resetModel, saveModel, setOrder } from "./models.js";
import { currentMonth, horizon } from "./cal.js";
import { nextRun, startScheduler } from "./scheduler.js";

const PORT = Number(process.env.PORT || 3100);
// Par défaut l'application n'écoute que sur ce PC. HOST=0.0.0.0 pour l'ouvrir au réseau.
const HOST = process.env.HOST || "127.0.0.1";

const app = express();
app.use(express.json({ limit: "1mb" }));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const stamp = () => new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "h");
const file = (res, buf, name) => res.type(XLSX_TYPE).attachment(name).send(buf);

app.get("/api/health", (req, res) => res.json({ ok: true }));
app.get("/api/data", (req, res) => res.json(dataset(consolidated())));
app.get("/api/version", (req, res) => res.json({ version: consolidated().version, scan: scanStatus() }));

app.get("/api/config", (req, res) => res.json({ ...publicConfig(), nextRun: nextRun(getConfig().schedule) }));
app.put("/api/config", (req, res) => {
  const cfg = updateSettings(req.body || {});
  invalidate();
  res.json({ ...cfg, nextRun: nextRun(getConfig().schedule) });
});

app.post("/api/sources", (req, res) => res.status(201).json({ id: addSource(req.body || {}) }));
app.put("/api/sources/:id", (req, res) => {
  updateSource(req.params.id, req.body || {});
  invalidate();
  res.json({ ok: true });
});
app.delete("/api/sources/:id", (req, res) => {
  deleteSource(req.params.id);
  invalidate();
  res.json({ ok: true });
});

// Test d'une source : soit une source enregistrée (id), soit les champs du formulaire.
app.post(
  "/api/sources/test",
  wrap(async (req, res) => {
    const body = req.body || {};
    const saved = body.id && getConfig().sources.find((s) => s.id === body.id);
    const source = { ...(saved || {}), ...body, recursive: body.recursive ?? saved?.recursive ?? true };
    if (!source.path) return res.status(400).json({ ok: false, message: "Indiquez le chemin de la source." });
    res.json(await testSource(source, body.password || undefined));
  }),
);

app.post("/api/scan", (req, res) => {
  const status = scanStatus();
  if (status.running) return res.status(409).json({ message: "Un scan est déjà en cours.", ...status });
  runScan("Manuel").catch((err) => console.error("Scan en échec :", err));
  res.status(202).json({ started: true });
});
app.get("/api/scan/status", (req, res) => res.json(scanStatus()));
app.get("/api/scans", (req, res) => res.json(getHistory()));

app.get("/api/export/plan.xlsx", (req, res) => file(res, exportPlan(dataset(consolidated())), `plan-de-charge-${stamp()}.xlsx`));
app.get("/api/export/capacite.xlsx", (req, res) => file(res, exportCapacity(dataset(consolidated())), `capacite-${stamp()}.xlsx`));
app.get("/api/export/staffing.xlsx", (req, res) => file(res, exportStaffing(dataset(consolidated())), `besoins-non-couverts-${stamp()}.xlsx`));
// -- modèles de PDC squad -------------------------------------------------------------------

// Classeurs exemples analysés pendant un import ou une modification de modèle (en mémoire, jamais écrits).
const samples = new Map();
const keepSample = (wb, name) => {
  const token = Math.random().toString(36).slice(2);
  samples.set(token, { wb, name, at: Date.now() });
  for (const [k, v] of samples) if (samples.size > 5 || Date.now() - v.at > 3600e3) samples.delete(k);
  return token;
};
const sample = (token) => {
  const s = samples.get(token);
  if (!s) throw Object.assign(new Error("Fichier exemple expiré : choisissez-le à nouveau."), { status: 410 });
  return s;
};

// Après un changement de modèle, les fichiers sont relus tout de suite (s'il y a des sources).
const rescan = () => {
  if (getConfig().sources.some((s) => s.enabled) && !scanStatus().running) runScan("Modèles modifiés").catch((err) => console.error(err));
};

app.get("/api/modeles", (req, res) => {
  const count = new Map();
  for (const f of files()) if (f.templateId && f.status !== "error") count.set(f.templateId, (count.get(f.templateId) || 0) + 1);
  res.json({ models: listModels().map((m) => ({ ...m, files: count.get(m.id) || 0 })), roles: ROLES });
});

app.post("/api/modeles/analyse", express.raw({ type: "application/octet-stream", limit: "40mb" }), (req, res) => {
  if (!req.body?.length) return res.status(400).json({ message: "Fichier vide." });
  const name = decodeURIComponent(String(req.get("X-File-Name") || "fichier.xlsx"));
  let wb;
  try {
    wb = readWorkbook(req.body);
  } catch {
    return res.status(400).json({ message: "Ce fichier n'est pas un classeur Excel lisible." });
  }
  const sheets = describe(wb);
  res.json({ token: keepSample(wb, name), fileName: name, sheets, proposal: propose(sheets, name) });
});

app.post("/api/modeles/test", (req, res) => {
  const { wb, name } = sample(req.body?.token);
  const model = cleanModel(req.body?.model, req.body?.model?.id || "test");
  const cfg = getConfig();
  const code = cfg.codes.find((c) => name.toLowerCase().includes(c.toLowerCase())) || "";
  let pdc;
  try {
    pdc = parseWorkbook(wb, name, code, model);
  } catch (err) {
    return res.json({ ok: false, message: err.message });
  }
  const own = new Set(pdc.collabs.map((c) => c.key));
  const warnings = [...pdc.warnings];
  const missing = new Set(pdc.plan.filter((p) => p.ligne === "affectation" && !own.has(p.collab)).map((p) => p.who));
  for (const w of missing) warnings.push(`${w} : affecté mais absent de l'onglet des collaborateurs de ce fichier (ignoré s'il n'est dans aucune autre squad).`);
  const months = [...new Set(pdc.plan.flatMap((p) => Object.keys(p.values)).concat(pdc.collabs.flatMap((c) => Object.keys(c.capa || {}))))].sort();
  const first = months[0];
  const acts = new Map();
  for (const p of pdc.plan) {
    const k = `${norm(p.client)}|${p.type}|${norm(p.label)}`;
    const a = acts.get(k) || { client: p.client, label: p.label, type: p.type, need: null, aff: 0, collabs: new Set() };
    if (p.ligne === "besoin" && p.values[first] !== undefined) a.need = (a.need || 0) + p.values[first];
    if (p.ligne === "affectation") {
      a.aff += p.values[first] || 0;
      if (Object.values(p.values).some((v) => v > 0)) a.collabs.add(p.collab);
    }
    acts.set(k, a);
  }
  res.json({
    ok: true, squad: pdc.squad, collabs: pdc.collabs.length, activities: acts.size,
    assignments: pdc.plan.filter((p) => p.ligne === "affectation" && Object.values(p.values).some((v) => v > 0)).length,
    capacities: pdc.collabs.filter((c) => c.capa).length, months: months.length ? [months[0], months.at(-1)] : null, firstMonth: first || null,
    preview: [...acts.values()].slice(0, 8).map((a) => ({ ...a, collabs: a.collabs.size })), warnings: warnings.slice(0, 50), warningCount: warnings.length,
  });
});

app.post("/api/modeles", (req, res) => {
  const id = saveModel(req.body?.model || {});
  rescan();
  res.status(201).json({ id });
});
app.post("/api/modeles/importer", (req, res) => {
  const m = req.body || {};
  if (m.format !== "plan-de-charge/modele-pdc-squad") return res.status(400).json({ message: "Ce fichier n'est pas un modèle de PDC squad exporté par l'application." });
  const id = saveModel(m);
  rescan();
  res.status(201).json({ id });
});
app.put("/api/modeles-ordre", (req, res) => {
  setOrder(req.body?.order, req.body?.disabled);
  rescan();
  res.json({ ok: true });
});
app.put("/api/modeles/:id", (req, res) => {
  saveModel(req.body?.model || {}, req.params.id);
  rescan();
  res.json({ ok: true });
});
app.post("/api/modeles/:id/retablir", (req, res) => {
  resetModel(req.params.id);
  rescan();
  res.json({ ok: true });
});
app.delete("/api/modeles/:id", (req, res) => {
  deleteModel(req.params.id);
  rescan();
  res.json({ ok: true });
});
app.get("/api/modeles/:id/export", (req, res) => {
  const m = exportModel(req.params.id);
  res.type("application/json").attachment(`Modele_PDC_${m.name.replace(/[^\w-]+/g, "_")}.json`).send(JSON.stringify(m, null, 2));
});
app.get("/api/modele-pdc-squad.xlsx", (req, res) => {
  const cfg = getConfig();
  const t = blankTemplate(req.query.modele ? String(req.query.modele) : null, horizon(cfg.horizonStart || currentMonth(), cfg.horizonLen || 12));
  file(res, t.buf, `PDC_Squad_Modele_${t.name.replace(/[^\w-]+/g, "_")}.xlsx`);
});

app.use("/api", (req, res) => res.status(404).json({ message: "Route inconnue." }));

const dist = path.join(APP_DIR, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
} else {
  app.get("/", (req, res) => res.type("text").send("Interface non compilée : lancez « npm run build » puis relancez le serveur."));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ message: err.message || "Erreur interne." });
});

const APP_URL = `http://${HOST === "0.0.0.0" || HOST === "127.0.0.1" ? "localhost" : HOST}:${PORT}`;

function openBrowser(url) {
  const [cmd, args] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  execFile(cmd, args, { windowsHide: true }, (err) => err && console.warn(`Ouverture du navigateur impossible : ouvrez ${url} à la main.`));
}

console.log(`Démarrage · Node.js ${process.version} · ${os.platform()} ${os.release()} · utilisateur ${os.userInfo().username}`);
console.log(`Application : ${APP_DIR}`);
console.log(`Données : ${DATA_DIR}`);
console.log(`Journal : ${LOG_FILE}`);

const server = app.listen(PORT, HOST, () => {
  console.log("");
  console.log(`  OK  Application démarrée : ${APP_URL}`);
  console.log("      Laissez cette fenêtre ouverte ; la fermer arrête l'application et les scans planifiés.");
  console.log("");
  startScheduler();
  if (process.env.OPEN_BROWSER === "1") openBrowser(APP_URL);
  // Premier lancement avec des sources déjà configurées : scan immédiat.
  if (!getHistory().length && getConfig().sources.length) runScan("Premier lancement").catch((err) => console.error(err));
});

server.on("error", async (err) => {
  if (err.code === "EADDRINUSE") {
    // Le port est pris : est-ce déjà le Plan de charge lancé dans une autre fenêtre ?
    const running = await fetch(`http://127.0.0.1:${PORT}/api/scan/status`)
      .then((r) => r.json())
      .then((d) => typeof d.running === "boolean")
      .catch(() => false);
    if (running) {
      console.log(`L'application tourne déjà dans une autre fenêtre : ouverture de ${APP_URL}`);
      if (process.env.OPEN_BROWSER === "1") openBrowser(APP_URL);
      return exitAfterLog(0);
    }
    console.error(`ERREUR : le port ${PORT} est déjà utilisé par un autre programme.`);
    console.error(`Choisissez un autre port : dans une invite de commandes, tapez « set PORT=3110 » puis lancez start.bat.`);
  } else if (err.code === "EACCES") {
    console.error(`ERREUR : accès refusé au port ${PORT}. Choisissez un port au-dessus de 1024 (set PORT=3110).`);
  } else {
    console.error(`ERREUR : démarrage du serveur impossible : ${err.message}`);
  }
  exitAfterLog(2);
});

process.on("uncaughtException", (err) => {
  console.error("ERREUR inattendue :", err);
  exitAfterLog(1);
});
