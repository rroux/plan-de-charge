import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./lib";
import { useToast } from "./components/ui";

// -- types ----------------------------------------------------------------------

export type Role = "admin" | "cdp" | "dp" | "consult";
export type Me = { id: number; username: string; display: string | null; role: Role; role_label: string; dp_id: number | null; dp_name: string | null };
export type Month = { key: string; label: string; wd: number; holidays: { date: string; name: string }[] };
export type Squad = { id: number; name: string; ext_id: string | null; file: string; last_update: number | null };
export type Dp = { id: number; name: string; active: number; ext_id: string | null; last_update: number | null };
export type Client = { id: number; name: string; active: number; ext_id: string | null };
export type ActType = "RUN" | "BUILD" | "INTERNE";
export type Activity = {
  id: number; client_id: number | null; label: string; type: ActType; dp_id: number | null; squad_id: number | null;
  start: string | null; end: string | null; status: "prevu" | "actif" | "termine"; ext_id: string | null; squads: string[];
};
export type Collab = {
  id: number; matricule: string | null; nom: string; prenom: string; profil: string | null; skills: string | null;
  squad_id: number | null; dp_id: number | null; kind: "equipe" | "volant"; quotite: number; arrive: string | null;
  depart: string | null; active: number; ext_id: string | null; caps: number[]; src: string;
};
export type PdcFile = {
  file: string; name: string; mtime: number; sourceId: string; code: string; squad: string | null; error: string | null;
  warnings: string[]; collabs: number | null; activities: number | null; updatedAt: string | null; template: string | null;
  status: "ok" | "error" | "duplicate"; duplicateOf?: string;
};
export type Data = {
  version: number; months: Month[]; squads: Squad[]; dps: Dp[]; clients: Client[]; collabs: Collab[]; activities: Activity[];
  needs: [number, string, number][]; asg: [number, number, string, number][]; abs: [number, string, number][];
  settings: { horizon_start: string | null; horizon_len: number; stale_days: number };
  files: PdcFile[]; lastScan: { startedAt: string; errors: number; retained: number } | null;
};
export type Change =
  | { k: "need"; a: number; m: string; v: number | null; old?: number | null }
  | { k: "asg"; a: number; c: number; m: string; v: number; old?: number }
  | { k: "abs"; c: number; m: string; v: number; old?: number };

// -- plan : données indexées + calculs (mêmes règles que backend/app/model.py) --------

export type ActCalc = {
  need: (number | null)[]; aff: number[]; nc: number[]; over: number[]; off: boolean[];
  ncSum: number; overSum: number; needSet: boolean; proposed: boolean; outOfPeriod: boolean; overload: boolean;
};
export type CollabCalc = {
  capB: number[]; abs: number[]; capN: number[]; run: number[]; build: number[]; int: number[]; tot: number[];
  dispo: number[]; taux: (number | null)[]; absent: boolean[]; outOfPeriod: boolean[];
};

export class Plan {
  months: Month[];
  M: number;
  mi = new Map<string, number>();
  acts = new Map<number, Activity>();
  collabs = new Map<number, Collab>();
  clients = new Map<number, Client>();
  dps = new Map<number, Dp>();
  squads = new Map<number, Squad>();
  need = new Map<number, (number | null)[]>();
  asg = new Map<string, number[]>();
  byAct = new Map<number, Set<number>>();
  byCollab = new Map<number, Set<number>>();
  abs = new Map<number, number[]>();

  constructor(d: Data) {
    this.months = d.months;
    this.M = d.months.length;
    d.months.forEach((m, i) => this.mi.set(m.key, i));
    d.activities.forEach((a) => this.acts.set(a.id, a));
    d.collabs.forEach((c) => this.collabs.set(c.id, c));
    d.clients.forEach((c) => this.clients.set(c.id, c));
    d.dps.forEach((x) => this.dps.set(x.id, x));
    d.squads.forEach((x) => this.squads.set(x.id, x));
    for (const [a, m, v] of d.needs) this.setNeed(a, m, v);
    for (const [c, a, m, v] of d.asg) this.setAsg(c, a, m, v);
    for (const [c, m, v] of d.abs) this.setAbs(c, m, v);
  }

  getNeed(a: number, i: number) { return this.need.get(a)?.[i] ?? null; }
  getAsg(c: number, a: number, i: number) { return this.asg.get(`${c}:${a}`)?.[i] ?? 0; }
  getAbs(c: number, i: number) { return this.abs.get(c)?.[i] ?? 0; }

  setNeed(a: number, m: string, v: number | null) {
    const i = this.mi.get(m);
    if (i === undefined) return;
    if (!this.need.has(a)) this.need.set(a, Array(this.M).fill(null));
    this.need.get(a)![i] = v;
  }

  setAsg(c: number, a: number, m: string, v: number) {
    const i = this.mi.get(m);
    if (i === undefined) return;
    const k = `${c}:${a}`;
    if (!this.asg.has(k)) {
      this.asg.set(k, Array(this.M).fill(0));
      if (!this.byAct.has(a)) this.byAct.set(a, new Set());
      if (!this.byCollab.has(c)) this.byCollab.set(c, new Set());
      this.byAct.get(a)!.add(c);
      this.byCollab.get(c)!.add(a);
    }
    this.asg.get(k)![i] = v;
  }

  setAbs(c: number, m: string, v: number) {
    const i = this.mi.get(m);
    if (i === undefined) return;
    if (!this.abs.has(c)) this.abs.set(c, Array(this.M).fill(0));
    this.abs.get(c)![i] = v;
  }

  apply(ch: Change) {
    if (ch.k === "need") this.setNeed(ch.a, ch.m, ch.v);
    else if (ch.k === "asg") this.setAsg(ch.c, ch.a, ch.m, ch.v);
    else this.setAbs(ch.c, ch.m, ch.v);
  }

  current(ch: Change): number | null {
    const i = this.mi.get(ch.m)!;
    if (ch.k === "need") return this.getNeed(ch.a, i);
    if (ch.k === "asg") return this.getAsg(ch.c, ch.a, i);
    return this.getAbs(ch.c, i);
  }

  /** Mois hors de la période de l'activité (début / fin prévisionnelle). */
  offPeriod(a: Activity, i: number) {
    const k = this.months[i].key;
    return (!!a.start && k < a.start) || (!!a.end && k > a.end);
  }

  clientName(a: Activity) { return a.client_id ? this.clients.get(a.client_id)?.name ?? "?" : "OPEN interne"; }
  actName(a: Activity) { return `${this.clientName(a)} — ${a.type === "INTERNE" ? "" : a.type + " "}${a.label}`; }
  collabName(c: Collab) { return `${c.prenom} ${c.nom}`; }

  computeCollabs(): Map<number, CollabCalc> {
    const out = new Map<number, CollabCalc>();
    const z = () => Array(this.M).fill(0) as number[];
    for (const c of this.collabs.values()) {
      const x: CollabCalc = { capB: c.caps, abs: this.abs.get(c.id) ?? z(), capN: [], run: z(), build: z(), int: z(), tot: z(), dispo: [], taux: [], absent: [], outOfPeriod: [] };
      for (const a of this.byCollab.get(c.id) ?? []) {
        const act = this.acts.get(a);
        const arr = this.asg.get(`${c.id}:${a}`)!;
        const bucket = act?.type === "BUILD" ? x.build : act?.type === "INTERNE" ? x.int : x.run;
        arr.forEach((v, i) => { bucket[i] += v; x.tot[i] += v; });
      }
      for (let i = 0; i < this.M; i++) {
        x.capN[i] = Math.max(0, c.caps[i] - x.abs[i]);
        x.dispo[i] = x.capN[i] - x.tot[i];
        x.taux[i] = x.capN[i] > 0 ? x.tot[i] / x.capN[i] : x.tot[i] > 0 ? Infinity : null;
        x.absent[i] = c.caps[i] === 0;
        x.outOfPeriod[i] = c.caps[i] === 0 && x.tot[i] > 0;
      }
      out.set(c.id, x);
    }
    return out;
  }

  computeActs(cc: Map<number, CollabCalc>): Map<number, ActCalc> {
    const out = new Map<number, ActCalc>();
    for (const a of this.acts.values()) {
      const need = this.need.get(a.id) ?? Array(this.M).fill(null);
      const aff = Array(this.M).fill(0) as number[];
      let outOfPeriod = false, overload = false;
      const off = need.map((_, i) => this.offPeriod(a, i));
      for (const c of this.byAct.get(a.id) ?? []) {
        const arr = this.asg.get(`${c}:${a.id}`)!;
        const x = cc.get(c);
        arr.forEach((v, i) => {
          aff[i] += v;
          if (v > 0 && (off[i] || x?.outOfPeriod[i])) outOfPeriod = true;
          if (v > 0 && x && (x.taux[i] ?? 0) > 1.0001) overload = true;
        });
      }
      const nc = need.map((n, i) => (n === null ? 0 : Math.max(0, n - aff[i])));
      const over = need.map((n, i) => (n === null ? 0 : Math.max(0, aff[i] - n)));
      const active = need.map((_, i) => !off[i]);
      const needSet = need.some((n, i) => n !== null && active[i]);
      out.set(a.id, {
        need, aff, nc, over, off, outOfPeriod, overload, needSet,
        ncSum: nc.reduce((s, v) => s + v, 0), overSum: over.reduce((s, v) => s + v, 0),
        proposed: a.type !== "INTERNE" && need.some((n, i) => n === null && aff[i] > 0 && active[i]),
      });
    }
    return out;
  }
}

// -- droits : application en lecture seule (les données viennent des PDC squad) ------------

/** Utilisateur unique du poste : consultation. */
export const ME: Me = { id: 0, username: "poste", display: null, role: "consult", role_label: "Consultation", dp_id: null, dp_name: null };

export function rights(_me: Me) {
  return {
    editor: false,
    canNeed: (_a: Activity) => false,
    canAsg: (_c: Collab, _a: Activity) => false,
    canAbs: (_c: Collab) => false,
    canCreateAct: false,
  };
}

// -- contexte ------------------------------------------------------------------------

type Ctx = {
  data: Data; plan: Plan; rev: number; me: Me; R: ReturnType<typeof rights>;
  cc: Map<number, CollabCalc>; ac: Map<number, ActCalc>;
  save: (changes: Change[]) => Promise<void>; reload: () => Promise<void>; scanning: string | null;
};
const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const planRef = useRef<Plan | null>(null);
  const version = useRef(0);
  const toast = useToast();

  const reload = useCallback(async () => {
    try {
      const d = await api<Data>("/api/data");
      planRef.current = new Plan(d);
      version.current = d.version;
      setData(d);
      setRev((r) => r + 1);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Un scan (planifié ou manuel) a changé les données : rechargement automatique.
  const [scanning, setScanning] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const r = await api<{ version: number; scan: { running: boolean; progress?: string } }>("/api/version");
        if (!alive) return;
        setScanning(r.scan.running ? r.scan.progress || "Scan en cours" : null);
        if (r.version !== version.current) reload();
      } catch { /* serveur arrêté : on réessaiera */ }
    };
    const id = setInterval(tick, 4000);
    document.addEventListener("visibilitychange", tick);
    return () => { alive = false; clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [reload]);

  // Lecture seule : aucune saisie n'est envoyée au serveur.
  const save = useCallback(async (_changes: Change[]) => {
    toast("Lecture seule : modifiez le PDC squad de la squad, puis lancez un scan.", "info");
  }, [toast]);

  const plan = planRef.current;
  const calcs = useMemo(() => {
    if (!plan) return null;
    const cc = plan.computeCollabs();
    return { cc, ac: plan.computeActs(cc) };
  }, [plan, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !data) return <div className="page"><div className="error" role="alert">{error}</div></div>;
  if (!data || !plan || !calcs) return <div className="page" aria-busy="true"><div className="skeleton" style={{ height: 320 }} /></div>;
  return (
    <StoreCtx.Provider value={{ data, plan, rev, me: ME, R: rights(ME), cc: calcs.cc, ac: calcs.ac, save, reload, scanning }}>
      {children}
    </StoreCtx.Provider>
  );
}

export function useStore() {
  const s = useContext(StoreCtx);
  if (!s) throw new Error("StoreProvider manquant");
  return s;
}
