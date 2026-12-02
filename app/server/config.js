import crypto from "node:crypto";
import { readJson, writeJson } from "./storage.js";
import { encrypt } from "./secret.js";

const FILE = "config.json";

const DEFAULTS = {
  sources: [],
  // Un fichier n'est lu que si son nom contient l'un de ces codes (casse ignorée).
  codes: ["PDC_SQUAD"],
  schedule: { mode: "workdays", time: "07:00" },
  onlyModified: true,
  // Plan de charge : premier mois affiché (null = mois en cours) et nombre de mois.
  horizonStart: null,
  horizonLen: 12,
  // Points d'attention : un PDC squad non mis à jour depuis plus de N jours est signalé.
  staleDays: 30,
};

let config = readJson(FILE, null);
if (!config) {
  config = { ...DEFAULTS };
  writeJson(FILE, config);
}
config = { ...DEFAULTS, ...config, schedule: { ...DEFAULTS.schedule, ...config.schedule } };

export function getConfig() {
  return config;
}

// Version envoyée au navigateur : jamais de mot de passe, seulement un indicateur.
export function publicConfig() {
  return {
    ...config,
    sources: config.sources.map(({ passwordEnc, ...s }) => ({ ...s, hasPassword: Boolean(passwordEnc) })),
  };
}

function save() {
  writeJson(FILE, config);
}

const SCHEDULE_MODES = ["daily", "workdays", "hourly", "manual"];

export function updateSettings(body) {
  if (Array.isArray(body.codes)) {
    const seen = new Set();
    config.codes = body.codes
      .map((c) => String(c).trim())
      .filter((c) => c && !seen.has(c.toLowerCase()) && seen.add(c.toLowerCase()));
  }
  if (body.schedule) {
    const mode = SCHEDULE_MODES.includes(body.schedule.mode) ? body.schedule.mode : config.schedule.mode;
    const time = /^\d{2}:\d{2}$/.test(body.schedule.time || "") ? body.schedule.time : config.schedule.time;
    config.schedule = { mode, time };
  }
  if (typeof body.onlyModified === "boolean") config.onlyModified = body.onlyModified;
  if ("horizonStart" in body) {
    const v = body.horizonStart;
    if (v === null || v === "") config.horizonStart = null;
    else if (/^20\d\d-(0[1-9]|1[0-2])$/.test(String(v))) config.horizonStart = String(v);
    else throw Object.assign(new Error("Mois de début attendu au format AAAA-MM."), { status: 400 });
  }
  if ([6, 12, 18, 24].includes(Number(body.horizonLen))) config.horizonLen = Number(body.horizonLen);
  if (Number.isFinite(Number(body.staleDays)) && Number(body.staleDays) > 0) config.staleDays = Math.round(Number(body.staleDays));
  save();
  return publicConfig();
}

function cleanSource(input, previous = {}) {
  const src = {
    id: previous.id || crypto.randomUUID(),
    name: String(input.name ?? previous.name ?? "").trim() || "Source sans nom",
    path: String(input.path ?? previous.path ?? "").trim(),
    domain: String(input.domain ?? previous.domain ?? "").trim(),
    username: String(input.username ?? previous.username ?? "").trim(),
    passwordEnc: previous.passwordEnc || "",
    recursive: input.recursive ?? previous.recursive ?? true,
    enabled: input.enabled ?? previous.enabled ?? true,
  };
  // Mot de passe : absent = inchangé, clearPassword = effacé.
  if (input.clearPassword) src.passwordEnc = "";
  else if (input.password) src.passwordEnc = encrypt(input.password);
  if (!src.path) throw Object.assign(new Error("Le chemin de la source est obligatoire."), { status: 400 });
  return src;
}

export function addSource(input) {
  const src = cleanSource(input);
  config.sources.push(src);
  save();
  return src.id;
}

export function updateSource(id, input) {
  const i = config.sources.findIndex((s) => s.id === id);
  if (i < 0) throw Object.assign(new Error("Source introuvable."), { status: 404 });
  config.sources[i] = cleanSource(input, config.sources[i]);
  save();
}

export function deleteSource(id) {
  config.sources = config.sources.filter((s) => s.id !== id);
  save();
}
