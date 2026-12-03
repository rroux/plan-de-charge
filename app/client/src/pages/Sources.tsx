import { FormEvent, Fragment, useEffect, useState } from "react";
import { Download, FolderSearch, Plus, RefreshCw, X } from "lucide-react";
import { api, download, fdatetime } from "../lib";
import { PdcFile, useStore } from "../store";
import { ActionButton, Badge, useToast } from "../components/ui";
import { ModelsCard } from "./Modeles";

type Source = { id: string; name: string; path: string; domain: string; username: string; hasPassword: boolean; recursive: boolean; enabled: boolean };
type Config = {
  sources: Source[]; codes: string[]; schedule: { mode: string; time: string }; onlyModified: boolean;
  horizonStart: string | null; horizonLen: number; staleDays: number; nextRun: string | null;
};
type ScanItem = { status: "retained" | "ignored" | "error" | "warning"; file: string; detail: string; code?: string };
type Scan = {
  id: string; startedAt: string; finishedAt?: string; trigger: string; retained: number; unchanged: number; ignored: number; errors: number;
  items: ScanItem[]; sources: { id: string; name: string; ok: boolean; files: number; message: string }[];
  changes?: { collabsAdded: number; collabsRemoved: number; activities: number; cells: number };
};
type TestResult = { pending?: boolean; ok?: boolean; message?: string; visible?: number; matching?: number; sample?: string[]; identity?: string };

const SCHEDULES: [string, string][] = [["workdays", "Jours ouvrés (lun. → ven.)"], ["daily", "Tous les jours"], ["hourly", "Toutes les heures"], ["manual", "Manuellement"]];
const EMPTY = { name: "", path: "", auth: "session", domain: "", username: "", password: "", recursive: true, enabled: true, hasPassword: false };
const iso = (s: string | null | undefined) => (s ? Date.parse(s) / 1000 : null);
const base = (p: string) => p.split(/[\\/]/).pop() || p;

export default function Sources() {
  const { data, scanning, reload } = useStore();
  const toast = useToast();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [history, setHistory] = useState<Scan[]>([]);
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      const [c, h] = await Promise.all([api<Config>("/api/config"), api<Scan[]>("/api/scans")]);
      setCfg(c);
      setHistory(h);
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  };
  useEffect(() => { refresh(); }, [scanning, data.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const scan = async () => {
    try {
      await api("/api/scan", { body: {} });
      toast("Scan lancé : les écrans se mettront à jour à la fin.", "info");
    } catch (e: any) {
      toast(e.message, "err");
    }
  };

  if (!cfg) return error ? <div className="error" role="alert">{error}</div> : <div className="skeleton" style={{ height: 240 }} />;
  const saveCfg = async (body: Partial<Config>, msg: string) => {
    try {
      setCfg(await api<Config>("/api/config", { method: "PUT", body }));
      toast(msg, "ok");
      await reload();
    } catch (e: any) {
      toast(e.message, "err");
    }
  };
  const lastSources = new Map((history[0]?.sources || []).map((s) => [s.id, s]));

  return (
    <div className="stack">
      {error && <div className="error" role="alert">{error}</div>}
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <p className="muted" style={{ maxWidth: 820 }}>
          Les collaborateurs, squads, DP, clients, activités et le plan viennent uniquement des fichiers PDC squad trouvés dans ces dossiers.
          Un fichier = une squad. Pour corriger une donnée, modifiez le fichier de la squad, puis lancez un scan.
        </p>
        <div className="head-actions">
          <ActionButton className="btn" onClick={() => download("/api/modele-pdc-squad.xlsx")}><Download size={16} /> Modèle de PDC squad</ActionButton>
          <button className="btn primary" onClick={scan} disabled={!!scanning}>
            <RefreshCw size={16} className={scanning ? "spin" : ""} /> {scanning || "Scanner maintenant"}
          </button>
        </div>
      </div>

      <div className="src-steps">
        <SourcesCard cfg={cfg} lastSources={lastSources} refresh={refresh} />
        <CodesCard cfg={cfg} saveCfg={saveCfg} />
        <ScheduleCard cfg={cfg} saveCfg={saveCfg} />
      </div>

      <ModelsCard version={data.version} />
      <FilesCard files={data.files} />
      <HistoryCard history={history} />
    </div>
  );
}

// -- 1. Où chercher ----------------------------------------------------------------------

function SourcesCard({ cfg, lastSources, refresh }: { cfg: Config; lastSources: Map<string, Scan["sources"][number]>; refresh: () => Promise<void> }) {
  const toast = useToast();
  const { reload } = useStore();
  const [editing, setEditing] = useState<string | null>(null); // "new" | id
  const [form, setForm] = useState({ ...EMPTY });
  const [test, setTest] = useState<TestResult | null>(null);
  const [sure, setSure] = useState<string | null>(null);

  const open = (s: Source | null) => {
    setEditing(s ? s.id : "new");
    setForm(s ? { ...EMPTY, ...s, auth: s.username ? "account" : "session", password: "" } : { ...EMPTY });
    setTest(null);
  };
  const body = () => {
    const { auth, hasPassword: _h, ...f } = form;
    const b: Record<string, unknown> = auth === "session" ? { ...f, domain: "", username: "", password: "", clearPassword: true } : { ...f };
    if (!b.password) delete b.password;
    return b;
  };
  const runTest = async () => {
    setTest({ pending: true });
    try {
      setTest(await api<TestResult>("/api/sources/test", { body: { ...body(), id: editing !== "new" ? editing : undefined } }));
    } catch (e: any) {
      setTest({ ok: false, message: e.message });
    }
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (editing === "new") await api("/api/sources", { body: body() });
      else await api(`/api/sources/${editing}`, { method: "PUT", body: body() });
      setEditing(null);
      toast("Source enregistrée : lancez un scan pour lire ses fichiers.", "ok");
      await refresh();
    } catch (err: any) {
      toast(err.message, "err");
    }
  };
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg, "ok");
      await refresh();
      await reload();
    } catch (e: any) {
      toast(e.message, "err");
    }
  };
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  return (
    <section className="card stack-sm">
      <h2><span className="step-n">1</span> Où chercher</h2>
      <p className="hint">Chemin UNC d'un partage (<span className="mono">\\serveur\partage\dossier</span>), lecteur réseau ou dossier local. Par défaut, les fichiers sont lus avec votre session Windows.</p>
      {!cfg.sources.length && !editing && <div className="note">Aucune source : indiquez le dossier où sont rangés les PDC squad.</div>}
      {cfg.sources.map((s) => editing === s.id ? null : (
        <div className="src" key={s.id}>
          <div className="src-head">
            <strong>{s.name}</strong>
            {!s.enabled ? <Badge kind="grey">Désactivée</Badge>
              : lastSources.get(s.id)?.ok === false ? <Badge kind="red">Inaccessible</Badge>
              : lastSources.get(s.id) ? <Badge kind="green">{lastSources.get(s.id)!.files} fichier(s)</Badge>
              : <Badge kind="amber">Pas encore scannée</Badge>}
          </div>
          <span className="mono src-path">{s.path}</span>
          <span className="hint">{s.username ? `Compte de service ${s.domain ? `${s.domain}\\` : ""}${s.username}${s.hasPassword ? " · mot de passe enregistré" : ""}` : "Session Windows"}{s.recursive ? " · sous-dossiers inclus" : ""}</span>
          {lastSources.get(s.id)?.ok === false && <span className="hint red">{lastSources.get(s.id)!.message}</span>}
          <div className="row-wrap">
            <button className="btn sm" onClick={() => open(s)}>Modifier</button>
            <button className="btn sm" onClick={() => act(() => api(`/api/sources/${s.id}`, { method: "PUT", body: { enabled: !s.enabled } }), s.enabled ? "Source désactivée" : "Source activée")}>{s.enabled ? "Désactiver" : "Activer"}</button>
            {sure === s.id
              ? <><button className="btn sm danger" onClick={() => { setSure(null); act(() => api(`/api/sources/${s.id}`, { method: "DELETE" }), "Source supprimée"); }}>Confirmer la suppression</button>
                  <button className="btn sm ghost" onClick={() => setSure(null)}>Annuler</button></>
              : <button className="btn sm ghost" onClick={() => setSure(s.id)}>Supprimer</button>}
          </div>
        </div>
      ))}
      {editing ? (
        <form className="form src" onSubmit={save}>
          <strong>{editing === "new" ? "Nouvelle source" : "Modifier la source"}</strong>
          <label className="field">Nom<input value={form.name} onChange={set("name")} placeholder="Partage OPEN" /></label>
          <label className="field">Chemin<input value={form.path} onChange={set("path")} placeholder="\\serveur\partage\Plans de charge" required /></label>
          <fieldset className="auth">
            <legend>Connexion au partage</legend>
            <label className="check"><input type="radio" name="s-auth" checked={form.auth === "session"} onChange={() => setForm({ ...form, auth: "session" })} /> <span><b>Session Windows</b> (recommandé) : vos droits actuels, rien n'est enregistré</span></label>
            <label className="check"><input type="radio" name="s-auth" checked={form.auth === "account"} onChange={() => setForm({ ...form, auth: "account" })} /> <span><b>Compte de service</b> : seulement si votre session n'a pas accès</span></label>
          </fieldset>
          {form.auth === "account" && (
            <>
              <div className="form-row">
                <label className="field">Domaine<input value={form.domain} onChange={set("domain")} placeholder="facultatif" /></label>
                <label className="field">Compte<input value={form.username} onChange={set("username")} autoComplete="off" required /></label>
              </div>
              <label className="field">Mot de passe
                <input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" placeholder={form.hasPassword ? "Inchangé" : ""} />
                <small className="muted">Chiffré sur ce PC, jamais renvoyé au navigateur.</small>
              </label>
            </>
          )}
          <label className="check"><input type="checkbox" checked={form.recursive} onChange={set("recursive")} /> Inclure les sous-dossiers</label>
          <div className="row-wrap">
            <button type="button" className="btn" onClick={runTest} disabled={!form.path || test?.pending}>{test?.pending ? "Test…" : "Tester"}</button>
            <button type="submit" className="btn primary">Enregistrer</button>
            <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Annuler</button>
          </div>
          {test && !test.pending && (test.ok
            ? <div className="stack-sm">
                <span><Badge kind={test.matching ? "green" : "amber"}>{test.visible} fichier(s) Excel, {test.matching} avec un code</Badge></span>
                {test.identity && <span className="hint">Lu avec le compte {test.identity}</span>}
                {!!test.sample?.length && <span className="hint">{test.sample.join(" · ")}</span>}
              </div>
            : <div className="error" role="alert">{test.message}</div>)}
        </form>
      ) : (
        <div><button className="btn" onClick={() => open(null)}><Plus size={16} /> Ajouter une source</button></div>
      )}
    </section>
  );
}

// -- 2. Quels fichiers --------------------------------------------------------------------

function CodesCard({ cfg, saveCfg }: { cfg: Config; saveCfg: (b: Partial<Config>, msg: string) => Promise<void> }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    const v = code.trim();
    if (!v || cfg.codes.some((c) => c.toLowerCase() === v.toLowerCase())) return;
    setCode("");
    saveCfg({ codes: [...cfg.codes, v] }, `Code ${v} ajouté`);
  };
  const res = (() => {
    const n = name.trim();
    if (!n) return null;
    if (n.startsWith("~$")) return { ok: false, text: "Ignoré : fichier temporaire Excel" };
    if (!/\.xls[xm]$/i.test(n)) return { ok: false, text: "Ignoré : seuls les .xlsx et .xlsm sont lus" };
    const hit = cfg.codes.find((c) => n.toLowerCase().includes(c.toLowerCase()));
    return hit ? { ok: true, text: `Retenu : code ${hit}` } : { ok: false, text: "Ignoré : aucun code dans le nom" };
  })();
  return (
    <section className="card stack-sm">
      <h2><span className="step-n">2</span> Quels fichiers</h2>
      <p className="hint">Un fichier est lu si son nom contient l'un de ces codes (majuscules et minuscules confondues). Fichiers .xlsx et .xlsm, fichiers temporaires « ~$ » exclus.</p>
      {!cfg.codes.length && <div className="note">Aucun code : aucun fichier ne sera retenu.</div>}
      <div className="row-wrap">
        {cfg.codes.map((c) => (
          <span className="code-chip mono" key={c}>{c}
            <button className="icon-btn" aria-label={`Retirer le code ${c}`} onClick={() => saveCfg({ codes: cfg.codes.filter((x) => x !== c) }, `Code ${c} retiré`)}><X size={13} /></button>
          </span>
        ))}
      </div>
      <form className="row-wrap" onSubmit={add}>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Nouveau code, ex. PDC_SQUAD" aria-label="Nouveau code d'identification" style={{ flex: 1, minWidth: 0 }} />
        <button className="btn" type="submit">Ajouter</button>
      </form>
      <label className="field">Tester un nom de fichier
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="PDC_SQUAD_Cloud-Infra_2027.xlsx" className="mono" />
      </label>
      {res && <span className={`hint ${res.ok ? "green" : "red"}`}>{res.text}</span>}
    </section>
  );
}

// -- 3. Quand -------------------------------------------------------------------------------

function ScheduleCard({ cfg, saveCfg }: { cfg: Config; saveCfg: (b: Partial<Config>, msg: string) => Promise<void> }) {
  const [f, setF] = useState({ mode: cfg.schedule.mode, time: cfg.schedule.time, onlyModified: cfg.onlyModified });
  const dirty = f.mode !== cfg.schedule.mode || f.time !== cfg.schedule.time || f.onlyModified !== cfg.onlyModified;
  return (
    <section className="card stack-sm">
      <h2><span className="step-n">3</span> Quand</h2>
      <fieldset className="auth">
        <legend>Scan automatique</legend>
        {SCHEDULES.map(([k, l]) => (
          <label key={k} className="check"><input type="radio" name="sched" checked={f.mode === k} onChange={() => setF({ ...f, mode: k })} /> {l}</label>
        ))}
      </fieldset>
      {f.mode !== "manual" && (
        <label className="field">{f.mode === "hourly" ? "À la minute" : "Heure"}
          <input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        </label>
      )}
      <label className="check"><input type="checkbox" checked={f.onlyModified} onChange={(e) => setF({ ...f, onlyModified: e.target.checked })} /> Ne relire que les fichiers modifiés depuis le dernier scan</label>
      <span className="hint">Prochain scan : {cfg.nextRun ? fdatetime(iso(cfg.nextRun)) : "manuel uniquement"}. L'application doit rester ouverte (fenêtre de start.bat).</span>
      <div>
        <button className="btn primary" disabled={!dirty} onClick={() => saveCfg({ schedule: { mode: f.mode, time: f.time }, onlyModified: f.onlyModified }, "Planification enregistrée")}>Enregistrer</button>
      </div>
    </section>
  );
}

// -- fichiers retenus ------------------------------------------------------------------------

function FilesCard({ files }: { files: PdcFile[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="card stack-sm">
      <div className="section-head">
        <h2><FolderSearch size={17} /> Fichiers PDC squad</h2>
        <span className="hint">Un fichier = une squad · deux fichiers pour la même squad : le plus récent l'emporte</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Squad</th><th>Fichier</th><th>Modifié</th><th>Mis à jour (fichier)</th><th className="r">Collab.</th><th className="r">Activités</th><th>État</th></tr></thead>
          <tbody>
            {files.map((f) => (
              <FileRow key={f.file} f={f} open={open === f.file} toggle={() => setOpen(open === f.file ? null : f.file)} />
            ))}
          </tbody>
        </table>
        {!files.length && <div className="g-empty">Aucun fichier lu pour l'instant : ajoutez une source puis lancez un scan.</div>}
      </div>
    </section>
  );
}

function FileRow({ f, open, toggle }: { f: PdcFile; open: boolean; toggle: () => void }) {
  const state = f.status === "duplicate"
    ? <Badge kind="grey">Ignoré · doublon de {f.duplicateOf}</Badge>
    : f.error
      ? <Badge kind="red">{f.collabs !== null ? "Erreur · données précédentes conservées" : "Erreur"}</Badge>
      : f.warnings.length ? <Badge kind="amber">Lu · {f.warnings.length} alerte(s)</Badge> : <Badge kind="green">Lu</Badge>;
  const details = [...(f.error ? [f.error] : []), ...f.warnings];
  return (
    <>
      <tr>
        <td><strong>{f.squad || "?"}</strong></td>
        <td title={f.file}><span className="mono small">{base(f.file)}</span>{f.template && <div className="small muted">Modèle : {f.template.replace(/ \(.*\)$/, "")}</div>}</td>
        <td className="nowrap">{fdatetime(f.mtime / 1000)}</td>
        <td className="nowrap">{f.updatedAt ? fdatetime(iso(f.updatedAt)).slice(0, 10) : "—"}</td>
        <td className="num">{f.collabs ?? "—"}</td>
        <td className="num">{f.activities ?? "—"}</td>
        <td>{state} {details.length > 0 && <button className="btn xs ghost" aria-expanded={open} onClick={toggle}>{open ? "masquer" : "voir"}</button>}</td>
      </tr>
      {open && (
        <tr><td colSpan={7}>
          <ul className="small file-notes">{details.map((d, i) => <li key={i}>{d}</li>)}</ul>
        </td></tr>
      )}
    </>
  );
}

// -- historique ---------------------------------------------------------------------------------

function HistoryCard({ history }: { history: Scan[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="card stack-sm">
      <h2>Historique des scans</h2>
      {!history.length && <p className="muted">Aucun scan pour l'instant.</p>}
      <div className="table-wrap">
        <table className="table">
          <tbody>
            {history.slice(0, 20).map((h) => {
              const c = h.changes;
              const items = h.items.filter((i) => i.status !== "ignored");
              return (
                <Fragment key={h.id}>
                  <tr>
                    <td className="nowrap">{fdatetime(iso(h.startedAt))}</td>
                    <td>{h.trigger}</td>
                    <td>{h.errors ? <Badge kind="red">{h.errors} erreur(s)</Badge> : <Badge kind="green">OK</Badge>}</td>
                    <td className="small">
                      {h.retained} fichier(s) retenu(s) dont {h.unchanged} inchangé(s)
                      {c && ` · ${c.collabsAdded ? `+${c.collabsAdded} collaborateur(s), ` : ""}${c.collabsRemoved ? `${c.collabsRemoved} retiré(s), ` : ""}${c.cells} cellule(s) du plan modifiée(s)`}
                    </td>
                    <td>{items.length > 0 && <button className="btn xs ghost" aria-expanded={open === h.id} onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? "masquer" : "détail"}</button>}</td>
                  </tr>
                  {open === h.id && (
                    <tr><td colSpan={5}>
                      <ul className="small file-notes">{items.map((i, k) => <li key={k} className={i.status === "error" ? "red" : ""}>{i.file ? `${base(i.file)} : ` : ""}{i.detail}</li>)}</ul>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
