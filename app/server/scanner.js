import path from "node:path";
import { getConfig } from "./config.js";
import { connect, disconnect, isCandidate, listFiles, matchCode } from "./files.js";
import { norm, parsePdcFile, PARSER_VERSION } from "./pdcParser.js";
import { readJson, writeJson } from "./storage.js";
import { consolidate } from "./model.js";
import { modelsVersion } from "./models.js";

const STORE = "squads.json";
const HISTORY = "scans.json";
const MAX_HISTORY = 50;

// store.files : { [chemin]: { mtime, size, parser, sourceId, code, pdc | error } }
let store = readJson(STORE, { files: {} });
let history = readJson(HISTORY, []);
let running = null;
let cache = null; // consolidation, recalculée après chaque scan ou changement de sources

export function getHistory() {
  return history;
}

export function scanStatus() {
  return running ? { running: true, startedAt: running.startedAt, progress: running.progress } : { running: false };
}

export function invalidate() {
  cache = null;
}

/**
 * Fichiers retenus : un fichier = une squad. Deux fichiers de la même squad (copie, ancienne version) :
 * le plus récemment modifié l'emporte, l'autre est signalé en doublon.
 */
export function files() {
  const enabled = new Set(getConfig().sources.filter((s) => s.enabled).map((s) => s.id));
  const list = [];
  const bySquad = new Map();
  for (const [file, e] of Object.entries(store.files)) {
    if (!enabled.has(e.sourceId)) continue;
    const item = {
      file, name: path.basename(file), mtime: e.mtime, sourceId: e.sourceId, code: e.code,
      squad: e.pdc?.squad || null, error: e.error || null, warnings: e.pdc?.warnings || [],
      collabs: e.pdc?.collabs.length ?? null, activities: e.pdc ? new Set(e.pdc.plan.map((p) => `${norm(p.client)}|${p.type}|${norm(p.label)}`)).size : null,
      updatedAt: e.pdc?.updatedAt || null, template: e.pdc?.templateLabel || null, templateId: e.pdc?.template || null, status: e.error ? "error" : "ok", pdc: e.pdc,
    };
    list.push(item);
    if (item.pdc) {
      const k = norm(item.squad);
      const prev = bySquad.get(k);
      if (!prev || prev.mtime < item.mtime) {
        if (prev) {
          prev.status = "duplicate";
          prev.duplicateOf = item.name;
        }
        bySquad.set(k, item);
      } else {
        item.status = "duplicate";
        item.duplicateOf = prev.name;
      }
    }
  }
  return list.sort((a, b) => String(a.squad || "~").localeCompare(String(b.squad || "~"), "fr") || a.name.localeCompare(b.name));
}

export function consolidated() {
  if (!cache) {
    const list = files();
    cache = consolidate(list.filter((f) => f.pdc && f.status !== "duplicate"));
    cache.files = list.map(({ pdc, ...f }) => ({ ...f, warnings: [...f.warnings, ...(cache.fileWarnings.get(f.file) || [])] }));
    cache.lastScan = history[0] || null;
  }
  return cache;
}

/** Lance un scan de toutes les sources actives. `trigger` = "Planifié" | "Manuel" | "Premier lancement". */
export async function runScan(trigger = "Manuel") {
  if (running) return { alreadyRunning: true };
  const cfg = getConfig();
  const started = Date.now();
  running = { startedAt: new Date(started).toISOString(), progress: "Préparation" };
  const before = cache ? stats(cache) : stats(consolidated());
  const run = { id: started.toString(36), startedAt: running.startedAt, trigger, retained: 0, unchanged: 0, ignored: 0, errors: 0, items: [], sources: [] };
  const log = (status, file, detail, code) => run.items.length < 2000 && run.items.push({ status, file, detail, code });
  const seen = new Set();
  const models = modelsVersion();

  try {
    if (!cfg.sources.some((s) => s.enabled)) log("warning", "", "Aucune source active : indiquez où se trouvent les PDC squad.");
    if (!cfg.codes.length) log("warning", "", "Aucun code d'identification : aucun fichier ne peut être retenu.");
    for (const source of cfg.sources.filter((s) => s.enabled)) {
      running.progress = `Lecture de ${source.name}`;
      const srcLog = { id: source.id, name: source.name, ok: true, files: 0, message: "" };
      let conn;
      try {
        conn = await connect(source);
        const { files: found, errors } = await listFiles(source);
        for (const e of errors) log("error", e.path, e.message);
        for (const f of found) {
          seen.add(f.path);
          if (!isCandidate(f.name)) {
            run.ignored++;
            continue;
          }
          const code = matchCode(f.name, cfg.codes);
          if (!code) {
            run.ignored++;
            delete store.files[f.path];
            continue;
          }
          srcLog.files++;
          const prev = store.files[f.path];
          if (cfg.onlyModified && prev && prev.mtime === f.mtime && prev.size === f.size && prev.parser === PARSER_VERSION && prev.models === models && prev.code === code && prev.sourceId === source.id) {
            if (prev.error) {
              run.errors++;
              log("error", f.path, `${prev.error} (fichier inchangé)`, code);
            } else {
              run.retained++;
              run.unchanged++;
            }
            continue;
          }
          running.progress = `Lecture de ${f.name}`;
          try {
            const pdc = await parsePdcFile(f.path, f.name, code);
            store.files[f.path] = { mtime: f.mtime, size: f.size, parser: PARSER_VERSION, models, sourceId: source.id, code, pdc };
            run.retained++;
            log("retained", f.path, `Squad ${pdc.squad} : ${pdc.collabs.length} collaborateur(s)${pdc.warnings.length ? `, ${pdc.warnings.length} alerte(s)` : ""}`, code);
          } catch (err) {
            // Fichier illisible : les données précédentes de la squad sont gardées si elles existent.
            const kept = prev?.pdc ? { pdc: prev.pdc, mtime: prev.mtime, size: prev.size } : {};
            store.files[f.path] = { mtime: f.mtime, size: f.size, parser: PARSER_VERSION, models, sourceId: source.id, code, ...kept, error: err.message };
            run.errors++;
            log("error", f.path, err.message + (prev?.pdc ? " (données précédentes conservées)" : ""), code);
          }
        }
      } catch (err) {
        srcLog.ok = false;
        srcLog.message = err.message;
        run.errors++;
        log("error", source.path, err.message);
      } finally {
        await disconnect(conn);
      }
      run.sources.push(srcLog);
    }

    // Fichiers disparus des sources joignables (ou sources supprimées) : retirés.
    const reachable = new Set(run.sources.filter((s) => s.ok).map((s) => s.id));
    for (const [file, entry] of Object.entries(store.files)) {
      if (!seen.has(file) && (reachable.has(entry.sourceId) || !cfg.sources.some((s) => s.id === entry.sourceId))) delete store.files[file];
    }
    writeJson(STORE, store);
  } finally {
    run.finishedAt = new Date().toISOString();
    run.durationMs = Date.now() - started;
    cache = null;
    try {
      run.changes = diff(before, stats(consolidated()));
    } catch (err) {
      console.error("Consolidation impossible :", err);
    }
    history = [run, ...history].slice(0, MAX_HISTORY);
    writeJson(HISTORY, history);
    cache = null;
    running = null;
  }
  return run;
}

function stats(c) {
  return {
    collabs: new Set(c.collabs.map((x) => x.key)),
    activities: c.activities.length,
    cells: new Map([...c.needs.map(([a, m, v]) => [`n${a}|${m}`, v]), ...c.asg.map(([cc, a, m, v]) => [`a${cc}|${a}|${m}`, v])]),
  };
}

// Résumé lisible des changements d'un scan (nouveaux collaborateurs, départs, cellules du plan modifiées).
function diff(a, b) {
  const plus = [...b.collabs].filter((m) => !a.collabs.has(m)).length;
  const moins = [...a.collabs].filter((m) => !b.collabs.has(m)).length;
  let cells = 0;
  for (const [k, v] of b.cells) if (a.cells.get(k) !== v) cells++;
  for (const k of a.cells.keys()) if (!b.cells.has(k)) cells++;
  return { collabsAdded: plus, collabsRemoved: moins, activities: b.activities, cells };
}

// Compte utilisé pour lire la source : le compte de service saisi, sinon la session Windows qui a lancé l'application.
function sessionIdentity(source) {
  if (source.username) return source.domain ? `${source.domain}\\${source.username}` : source.username;
  const user = process.env.USERNAME || process.env.USER || "";
  return process.env.USERDOMAIN && user ? `${process.env.USERDOMAIN}\\${user}` : user;
}

/** Test d'une source sans l'enregistrer : accès, nombre de fichiers visibles et retenus. */
export async function testSource(source, password) {
  const cfg = getConfig();
  let conn;
  try {
    conn = await connect(source, password);
    const { files: found } = await listFiles(source);
    const candidates = found.filter((f) => isCandidate(f.name));
    const matching = candidates.filter((f) => matchCode(f.name, cfg.codes));
    return { ok: true, visible: candidates.length, matching: matching.length, sample: matching.slice(0, 8).map((f) => f.name), identity: sessionIdentity(source) };
  } catch (err) {
    return { ok: false, message: err.message };
  } finally {
    await disconnect(conn);
  }
}
