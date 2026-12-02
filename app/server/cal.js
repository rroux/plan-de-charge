// Calendrier : mois de l'horizon, jours fériés (France métropolitaine), jours ouvrés
// et capacité brute d'un collaborateur.

const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const plus = (d, n) => new Date(d.getTime() + n * 86400000);

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(y, month, day);
}

const _hol = new Map();
export function holidays(y) {
  if (!_hol.has(y)) {
    const p = easter(y);
    _hol.set(y, new Map([
      [iso(utc(y, 1, 1)), "Jour de l'an"], [iso(plus(p, 1)), "Lundi de Pâques"], [iso(utc(y, 5, 1)), "Fête du travail"],
      [iso(utc(y, 5, 8)), "Victoire 1945"], [iso(plus(p, 39)), "Ascension"], [iso(plus(p, 50)), "Lundi de Pentecôte"],
      [iso(utc(y, 7, 14)), "Fête nationale"], [iso(utc(y, 8, 15)), "Assomption"], [iso(utc(y, 11, 1)), "Toussaint"],
      [iso(utc(y, 11, 11)), "Armistice"], [iso(utc(y, 12, 25)), "Noël"],
    ]));
  }
  return _hol.get(y);
}

export const parseKey = (k) => k.split("-").map(Number);

export function add(k, n) {
  const [y, m] = parseKey(k);
  const t = y * 12 + (m - 1) + n;
  return `${String(Math.floor(t / 12)).padStart(4, "0")}-${String((t % 12) + 1).padStart(2, "0")}`;
}

export function label(k) {
  const [y, m] = parseKey(k);
  return `${MOIS[m - 1]} ${String(y % 100).padStart(2, "0")}`;
}

const _wd = new Map();
/** Jours ouvrés du mois (AAAA-MM-JJ), fériés exclus. */
export function workdays(k) {
  if (!_wd.has(k)) {
    const [y, m] = parseKey(k);
    const hol = holidays(y);
    const out = [];
    for (let d = utc(y, m, 1); d.getUTCMonth() === m - 1; d = plus(d, 1)) {
      const wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6 && !hol.has(iso(d))) out.push(iso(d));
    }
    _wd.set(k, out);
  }
  return _wd.get(k);
}

export function monthHolidays(k) {
  const [y] = parseKey(k);
  return [...holidays(y)].filter(([d]) => d.startsWith(k)).sort().map(([date, name]) => ({ date, name }));
}

export const horizon = (start, n = 12) => Array.from({ length: n }, (_, i) => add(start, i));

export const monthsInfo = (keys) => keys.map((k) => ({ key: k, label: label(k), wd: workdays(k).length, holidays: monthHolidays(k) }));

/** Jours ouvrés du mois où le collaborateur est présent (arrivée et départ inclus) × quotité, au demi-jour. */
export function capaBrute(c, k) {
  if (!c.active) return 0;
  const arr = c.arrive || "", dep = c.depart || "";
  const n = workdays(k).filter((d) => (!arr || d >= arr) && (!dep || d <= dep)).length;
  return Math.round(n * Number(c.quotite || 0) * 2) / 2;
}

export function currentMonth(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
