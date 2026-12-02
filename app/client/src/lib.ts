// -- API ----------------------------------------------------------------------

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const HEADERS = { "X-Requested-With": "plan-de-charge" };

async function check(res: Response, _path: string) {
  if (!res.ok) {
    const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
    const detail = data?.message ?? data?.detail;
    throw new ApiError(res.status, typeof detail === "string" ? detail : `Erreur ${res.status}`);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: { ...HEADERS, ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  await check(res, path);
  return (res.headers.get("content-type")?.includes("json") ? await res.json() : null) as T;
}

export async function upload<T = any>(path: string, form: FormData): Promise<T> {
  const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: HEADERS, body: form });
  await check(res, path);
  return res.json();
}

/** Télécharge une réponse binaire sous son nom de fichier. */
export async function download(path: string) {
  const res = await fetch(path, { credentials: "same-origin", headers: HEADERS });
  await check(res, path);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "")?.[1] || "export.xlsx";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// -- formats ------------------------------------------------------------------

const TZ = "Europe/Paris";
const D = (ts: number) => new Date(ts * 1000);
export const fdate = (ts?: number | null) => (ts ? D(ts).toLocaleDateString("fr-FR", { timeZone: TZ }) : "—");
export const fdatetime = (ts?: number | null) =>
  ts ? `${fdate(ts)} ${D(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: TZ })}` : "—";

export function ago(ts: number | null | undefined): string {
  if (!ts) return "jamais";
  const s = Date.now() / 1000 - ts;
  if (s < 3600) return "il y a moins d'une heure";
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "hier" : `il y a ${d} jours`;
}

export const daysSince = (ts: number | null | undefined) => (ts ? Math.floor((Date.now() / 1000 - ts) / 86400) : Infinity);

/** Jours-homme : entier si possible, sinon une décimale (virgule). */
export function j(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  const r = Math.round(n * 10) / 10;
  return r.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

export const pct = (x: number | null) => (x === null || !Number.isFinite(x) ? "—" : `${Math.round(x * 100)} %`);

export function parseNum(s: string): number | null | undefined {
  const t = s.trim().replace(/\s| /g, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined; // undefined = saisie invalide
}

export const norm = (s: string | null | undefined) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* stockage indisponible : préférence non gardée */
  }
}
