import { ChangeEvent, Fragment, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Check, Download, FileJson, FileSpreadsheet, Upload } from "lucide-react";
import { api, download } from "../lib";
import { ActionButton, Badge, useToast } from "../components/ui";

// -- types ---------------------------------------------------------------------------

type Cols = Record<string, string[]>;
type RoleDef = { sheet: string[]; cols?: Cols };
export type Model = {
  id: string; name: string; description?: string; identity: "id" | "name"; detect: string[]; roles: Record<string, RoleDef>;
  builtin?: boolean; modified?: boolean; enabled?: boolean; files?: number;
};
type RoleMeta = { key: string; label: string; months: boolean; cols: string[] };
type Header = { col: number; title: string; month: string | null; samples: (string | number)[] };
type Sheet = { name: string; headerRow: number; rows: number; headers: Header[] };
type Sample = { token: string; fileName: string; sheets: Sheet[] };
type TestResult = {
  ok: boolean; message?: string; squad?: string; collabs?: number; activities?: number; assignments?: number; capacities?: number;
  months?: [string, string] | null; firstMonth?: string | null; warnings?: string[]; warningCount?: number;
  preview?: { client: string | null; label: string; type: string; need: number | null; aff: number; collabs: number }[];
};

const COL_LABELS: Record<string, string> = {
  id: "Identifiant", client: "Client", label: "Libellé du contrat / de l'activité", type: "Type (RUN, BUILD, INTERNE)", start: "Date de début", end: "Date de fin",
  dp: "DP / rattachement", name: "Nom complet (Prénom NOM)", nom: "Nom", prenom: "Prénom", profil: "Profil", skills: "Compétences", volant: "Volant (Oui / Non)",
  quotite: "Quotité", arrive: "Arrivée", depart: "Départ", contrat: "Contrat (identifiant ou sélection)", collab: "Collaborateur (identifiant ou nom)",
  ligne: "Ligne (Besoin / Affectation / Absence)",
};
// Colonnes indispensables : chaque groupe doit avoir au moins une colonne renseignée.
const REQUIRED: Record<string, string[][]> = {
  contrats: [["label"]], collabs: [["name", "nom"]], besoins: [["contrat", "label"]], capacites: [["collab"]],
  affectations: [["collab"], ["contrat", "label"]], plan: [["ligne"], ["label"]], absences: [["collab"]],
};
const join = (v?: string[]) => (v || []).join(" ; ");
const split = (s: string) => s.split(";").map((x) => x.trim()).filter(Boolean);
const nrm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Onglets qui font reconnaître un fichier (ceux du modèle s'ils sont indiqués, sinon les principaux contenus). */
function detectSheets(m: Model) {
  if (m.detect?.length) return m.detect;
  return ["contrats", "collabs", "affectations", "plan"].map((k) => m.roles[k]?.sheet?.[0]).filter(Boolean) as string[];
}

function findSheet(sample: Sample | null, titles: string[] | undefined) {
  if (!sample || !titles?.length) return null;
  const names = titles.map(nrm);
  return sample.sheets.find((s) => names.includes(nrm(s.name))) || sample.sheets.find((s) => names.some((x) => x && nrm(s.name).startsWith(x))) || null;
}

async function analyse(file: File): Promise<Sample & { proposal: Model }> {
  const res = await fetch("/api/modeles/analyse", {
    method: "POST", credentials: "same-origin", body: file,
    headers: { "X-Requested-With": "plan-de-charge", "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || `Erreur ${res.status}`);
  return data;
}

// -- bloc « Modèles de PDC squad » (onglet Sources) ----------------------------------------------

export function ModelsCard({ version }: { version: number }) {
  const toast = useToast();
  const nav = useNavigate();
  const [models, setModels] = useState<Model[]>([]);
  const load = () => api<{ models: Model[] }>("/api/modeles").then((d) => setModels(d.models)).catch((e) => toast(e.message, "err"));
  useEffect(() => { load(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const order = async (ids: string[], disabled: string[]) => {
    await api("/api/modeles-ordre", { method: "PUT", body: { order: ids, disabled } });
    await load();
  };
  const ids = models.map((m) => m.id);
  const disabled = models.filter((m) => !m.enabled).map((m) => m.id);
  const move = (i: number, d: number) => {
    const next = [...ids];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    return order(next, disabled);
  };
  const importJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      await api("/api/modeles/importer", { body: JSON.parse(await f.text()) });
      toast("Modèle importé : les fichiers vont être relus.", "ok");
      await load();
    } catch (err: any) {
      toast(err instanceof SyntaxError ? "Ce fichier n'est pas un modèle exporté (.json)." : err.message, "err");
    }
  };

  return (
    <section className="card stack-sm">
      <div className="section-head">
        <h2><FileSpreadsheet size={17} /> Modèles de PDC squad</h2>
        <span className="hint">Chaque fichier est lu avec le premier modèle actif qui le reconnaît, dans cet ordre</span>
        <div className="head-actions">
          <label className="btn">
            <FileJson size={16} /> Importer un .json
            <input type="file" accept=".json,application/json" onChange={importJson} hidden />
          </label>
          <button className="btn primary" onClick={() => nav("/referentiels/modeles/nouveau")}><Upload size={16} /> Importer un modèle</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Ordre</th><th>Modèle</th><th>Origine</th><th>Reconnu par les onglets</th><th className="r">Fichiers lus</th><th>Actions</th></tr></thead>
          <tbody>
            {models.map((m, i) => (
              <tr key={m.id} className={m.enabled ? "" : "muted"}>
                <td className="nowrap">
                  <span className="mono">{i + 1}</span>{" "}
                  <button className="btn xs ghost" disabled={i === 0} onClick={() => move(i, -1).catch((e) => toast(e.message, "err"))} aria-label={`Monter ${m.name}`}><ArrowUp size={13} /></button>
                  <button className="btn xs ghost" disabled={i === models.length - 1} onClick={() => move(i, 1).catch((e) => toast(e.message, "err"))} aria-label={`Descendre ${m.name}`}><ArrowDown size={13} /></button>
                </td>
                <td><strong>{m.name}</strong>{m.description && <div className="small muted">{m.description}</div>}</td>
                <td>
                  {m.builtin ? (m.modified ? <Badge kind="amber">Intégré · modifié</Badge> : <Badge kind="grey">Intégré</Badge>) : <Badge kind="blue">Importé</Badge>}
                  {!m.enabled && <> <Badge kind="grey">Désactivé</Badge></>}
                </td>
                <td className="mono small">{detectSheets(m).join(" · ")}</td>
                <td className="num">{m.files ?? 0}</td>
                <td>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <Link className="btn sm" to={`/referentiels/modeles/${m.id}`}>Modifier</Link>
                    {m.builtin && m.modified && (
                      <ActionButton className="btn sm" ok="Modèle d'origine rétabli : les fichiers vont être relus." onClick={async () => {
                        if (!window.confirm(`Annuler les modifications de « ${m.name} » et revenir au modèle d'origine ?`)) return;
                        await api(`/api/modeles/${m.id}/retablir`, { body: {} });
                        await load();
                      }}>Rétablir l'original</ActionButton>
                    )}
                    <ActionButton className="btn sm" title="Classeur vierge de ce modèle (titres d'onglets et de colonnes)" onClick={() => download(`/api/modele-pdc-squad.xlsx?modele=${m.id}`)}><Download size={14} /> Vierge</ActionButton>
                    <ActionButton className="btn sm" title="Fichier .json à importer sur un autre poste (aucune donnée)" onClick={() => download(`/api/modeles/${m.id}/export`)}><FileJson size={14} /> Exporter</ActionButton>
                    <ActionButton className="btn sm" onClick={() => order(ids, m.enabled ? [...disabled, m.id] : disabled.filter((x) => x !== m.id))}>{m.enabled ? "Désactiver" : "Activer"}</ActionButton>
                    {!m.builtin && (
                      <ActionButton className="btn sm ghost red" onClick={async () => {
                        if (!window.confirm(`Supprimer le modèle « ${m.name} » ? Les fichiers qu'il lisait ne seront plus reconnus.`)) return;
                        await api(`/api/modeles/${m.id}`, { method: "DELETE" });
                        await load();
                      }}>Supprimer</ActionButton>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Modèles intégrés : modifiables directement, « Rétablir l'original » annule les modifications. Les modèles sont enregistrés sur ce poste (app\data) ; « Exporter » donne un petit fichier .json, sans aucune donnée, à importer sur un autre poste.</p>
    </section>
  );
}

// -- assistant d'import / de modification ------------------------------------------------------------

const EMPTY: Model = { id: "", name: "", identity: "name", detect: [], roles: {} };

export function ModelEditor() {
  const { id = "nouveau" } = useParams();
  const isNew = id === "nouveau";
  const nav = useNavigate();
  const toast = useToast();
  const [roles, setRoles] = useState<RoleMeta[]>([]);
  const [model, setModel] = useState<Model>(EMPTY);
  const [original, setOriginal] = useState<Model | null>(null);
  const [sample, setSample] = useState<Sample | null>(null);
  const [step, setStep] = useState(1);
  const [role, setRole] = useState("collabs");
  const [test, setTest] = useState<TestResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ models: Model[]; roles: RoleMeta[] }>("/api/modeles").then((d) => {
      setRoles(d.roles);
      if (!isNew) {
        const m = d.models.find((x) => x.id === id);
        if (!m) return setError("Modèle introuvable.");
        setModel(m);
        setOriginal(m);
      }
    }).catch((e) => setError(e.message));
  }, [id, isNew]);

  const chooseFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy(true);
    try {
      const r = await analyse(f);
      setSample({ token: r.token, fileName: r.fileName, sheets: r.sheets });
      setTest(null);
      if (isNew) setModel((m) => ({ ...r.proposal, id: "", name: m.name || r.proposal.name }));
    } catch (err: any) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  };

  const setSheet = (key: string, value: string) => setModel((m) => {
    const roles = { ...m.roles };
    const sheet = split(value);
    if (!sheet.length) delete roles[key];
    else roles[key] = { ...(roles[key] || { cols: {} }), sheet };
    if (key === "squad" && roles.squad) delete roles.squad.cols;
    return { ...m, roles };
  });
  const setCol = (key: string, col: string, value: string) => setModel((m) => {
    const r = m.roles[key];
    const cols = { ...(r.cols || {}) };
    const v = split(value);
    if (v.length) cols[col] = v;
    else delete cols[col];
    return { ...m, roles: { ...m.roles, [key]: { ...r, cols } } };
  });

  const used = roles.filter((r) => r.key !== "squad" && model.roles[r.key]?.sheet?.length);
  const usedSheets = new Set(roles.map((r) => findSheet(sample, model.roles[r.key]?.sheet)?.name).filter(Boolean));
  const missing = useMemo(() => {
    const out: string[] = [];
    for (const r of used) {
      const cols = model.roles[r.key].cols || {};
      const groups = [...(REQUIRED[r.key] || []), ...(r.key === "collabs" && model.identity === "id" ? [["id"]] : [])];
      for (const g of groups) if (!g.some((k) => cols[k]?.length)) out.push(`${r.label} : ${g.map((k) => COL_LABELS[k]).join(" ou ")}`);
    }
    if (!model.roles.collabs) out.unshift("Onglet des collaborateurs");
    if (!model.roles.affectations && !model.roles.plan && !model.roles.besoins) out.push("Onglet des affectations");
    return out;
  }, [model, used]); // eslint-disable-line react-hooks/exhaustive-deps

  const runTest = async () => {
    if (!sample) return;
    setTest({ ok: false, message: "Lecture en cours…" });
    try {
      setTest(await api<TestResult>("/api/modeles/test", { body: { token: sample.token, model } }));
    } catch (e: any) {
      setTest({ ok: false, message: e.message });
    }
  };
  useEffect(() => { if (step === 3) runTest(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (isNew) await api("/api/modeles", { body: { model } });
    else await api(`/api/modeles/${id}`, { method: "PUT", body: { model } });
    toast("Modèle enregistré : les fichiers PDC squad vont être relus.", "ok");
    nav("/referentiels/sources");
  };

  if (error) return <div className="page"><div className="error" role="alert">{error}</div></div>;
  const title = isNew ? "Importer un modèle de PDC squad" : `Modifier le modèle · ${original?.name || ""}`;
  const STEPS = ["Fichier et onglets", "Colonnes", "Test et enregistrement"];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <Link to="/referentiels/sources" className="small">← Sources PDC squad</Link>
          <h1>{title}</h1>
          {original?.builtin && <p className="muted">Modèle intégré : vos modifications le remplacent ; « Rétablir l'original » (liste des modèles) les annule.</p>}
        </div>
      </header>
      <ol className="wiz-steps">
        {STEPS.map((s, i) => (
          <li key={s} className={step === i + 1 ? "on" : step > i + 1 ? "done" : ""}>
            <button type="button" onClick={() => setStep(i + 1)} disabled={i + 1 > step && (isNew && !sample)}>{step > i + 1 && <Check size={15} />} {i + 1} · {s}</button>
          </li>
        ))}
      </ol>

      {step === 1 && (
        <div className="wiz-cols">
          <section className="card stack-sm wiz-side">
            <h2>Fichier exemple</h2>
            <label className={`drop ${busy ? "busy" : ""}`}>
              {sample ? <><span className="mono">{sample.fileName}</span><span className="small muted">{sample.sheets.length} onglets · analysé</span></>
                : <><Upload size={18} /><span>{isNew ? "Choisir un PDC squad de ce modèle (.xlsx, .xlsm)" : "Facultatif : un fichier pour voir les titres et tester"}</span></>}
              <span className="btn sm">{sample ? "Choisir un autre fichier" : "Parcourir…"}</span>
              <input type="file" accept=".xlsx,.xlsm,.xls" onChange={chooseFile} hidden />
            </label>
            <p className="hint">Le fichier sert seulement à repérer les onglets et les titres de colonnes, et à tester. Il n'est ni conservé ni envoyé ailleurs : seul le modèle (les correspondances) est enregistré.</p>
            <label className="field">Nom du modèle
              <input value={model.name} onChange={(e) => setModel({ ...model, name: e.target.value })} placeholder="ex. PDC Squad Réseau" />
            </label>
            <div className="stack-sm">
              <span className="field">Un fichier est lu avec ce modèle quand il contient les onglets</span>
              <div className="row-wrap" style={{ gap: 6 }}>{detectSheets(model).map((s) => <span key={s} className="code-chip">{s}</span>)}</div>
              <span className="hint">Déduit des onglets indiqués ci-contre (contrats, collaborateurs, affectations).</span>
            </div>
          </section>
          <section className="card stack-sm" style={{ flex: 1, minWidth: 0 }}>
            <div className="section-head"><h2>Où se trouve chaque contenu ?</h2>{sample && isNew && <span className="hint">Proposition d'après les noms d'onglets et les titres · à vérifier</span>}</div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Contenu</th><th style={{ width: 260 }}>Onglet du fichier</th><th>Titres trouvés dans l'onglet</th></tr></thead>
                <tbody>
                  {roles.map((r) => {
                    const sh = findSheet(sample, model.roles[r.key]?.sheet);
                    const months = sh?.headers.filter((h) => h.month) || [];
                    const req = r.key === "collabs" || (r.key === "affectations" && !model.roles.plan);
                    return (
                      <tr key={r.key}>
                        <td><strong>{r.label}</strong>{req && <span className="red"> *</span>}</td>
                        <td>
                          <input type="text" list="pdc-sheets" value={join(model.roles[r.key]?.sheet)} onChange={(e) => setSheet(r.key, e.target.value)}
                            placeholder="— absent —" aria-label={`Onglet : ${r.label}`} style={{ width: "100%" }} />
                        </td>
                        <td className="small">
                          {!model.roles[r.key]?.sheet?.length ? <span className="muted">non lu</span>
                            : !sample ? <span className="muted">{(Object.values(model.roles[r.key]?.cols || {}) as string[][]).map((v) => v[0]).join(" · ")}</span>
                              : !sh ? <span className="red">onglet absent du fichier exemple</span>
                                : <>{sh.headers.filter((h) => !h.month).map((h) => h.title).join(" · ")}{months.length > 0 && <span className="green"> · {months.length} mois ({months[0].month} → {months[months.length - 1].month})</span>}</>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="pdc-sheets">{sample?.sheets.map((s) => <option key={s.name} value={s.name} />)}</datalist>
            </div>
            {sample && sample.sheets.some((s) => !usedSheets.has(s.name)) && (
              <p className="hint">Onglets non lus (calculs, synthèses…) : {sample.sheets.filter((s) => !usedSheets.has(s.name)).map((s) => s.name).join(", ")}.</p>
            )}
            <p className="hint">Plusieurs titres possibles : séparez-les par « ; ». Indispensables : les collaborateurs et les affectations (ou un plan mixte). Facultatifs : contrats, besoins, capacités (sinon jours ouvrés × quotité), absences.</p>
            <div className="wiz-foot">
              <Link className="btn" to="/referentiels/sources">Annuler</Link>
              <button className="btn primary" disabled={(isNew && !sample) || !model.name.trim()} onClick={() => { setRole(used[0]?.key || "collabs"); setStep(2); }}>Suivant : colonnes →</button>
            </div>
          </section>
        </div>
      )}

      {step === 2 && (
        <div className="wiz-cols">
          <nav className="card wiz-side role-nav" aria-label="Contenus du modèle">
            {used.map((r) => {
              const cols = model.roles[r.key].cols || {};
              const groups = [...(REQUIRED[r.key] || []), ...(r.key === "collabs" && model.identity === "id" ? [["id"]] : [])];
              const ok = groups.every((g) => g.some((k) => cols[k]?.length));
              return (
                <button key={r.key} type="button" className={role === r.key ? "on" : ""} onClick={() => setRole(r.key)}>
                  <span><strong className="mono">{model.roles[r.key].sheet[0]}</strong><br /><span className="small muted">{r.label}</span></span>
                  {ok ? <Check size={16} className="green" /> : <span className="small red">à compléter</span>}
                </button>
              );
            })}
            <fieldset className="auth">
              <legend>D'un fichier à l'autre, reconnaître un collaborateur par</legend>
              <label><input type="radio" checked={model.identity === "id"} onChange={() => setModel({ ...model, identity: "id" })} /> son identifiant (matricule, trigramme…)</label>
              <label><input type="radio" checked={model.identity === "name"} onChange={() => setModel({ ...model, identity: "name" })} /> son nom et prénom</label>
              <span className="hint">Choisissez le nom quand les identifiants sont propres à chaque fichier (P001, P002…).</span>
            </fieldset>
          </nav>
          <section className="card stack-sm" style={{ flex: 1, minWidth: 0 }}>
            {(() => {
              const meta = roles.find((r) => r.key === role);
              const def = model.roles[role];
              if (!meta || !def) return <p className="muted">Indiquez d'abord les onglets à l'étape 1.</p>;
              const sh = findSheet(sample, def.sheet);
              const headers = sh?.headers.filter((h) => !h.month) || [];
              const months = sh?.headers.filter((h) => h.month) || [];
              const groups = [...(REQUIRED[role] || []), ...(role === "collabs" && model.identity === "id" ? [["id"]] : [])];
              const mark = (k: string) => {
                const g = groups.find((x) => x.includes(k));
                if (!g) return null;
                const others = g.filter((x) => x !== k);
                return <span className="red"> *{others.length > 0 && <span className="small"> (ou {others.map((x) => COL_LABELS[x].toLowerCase()).join(", ")})</span>}</span>;
              };
              return (
                <>
                  <div className="section-head"><h2>Onglet <span className="mono">{def.sheet[0]}</span> → {meta.label}</h2>{sh && <span className="hint">ligne de titres repérée automatiquement (ligne {sh.headerRow} dans l'exemple)</span>}</div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th style={{ width: 260 }}>Information lue par l'application</th><th style={{ width: 280 }}>Titre de la colonne dans le fichier</th><th>{sample ? "Valeurs lues dans l'exemple" : ""}</th></tr></thead>
                      <tbody>
                        {meta.cols.map((k) => {
                          const v = def.cols?.[k];
                          const h = v && headers.find((x) => v.some((t) => nrm(t) === nrm(x.title)));
                          return (
                            <tr key={k}>
                              <td>{COL_LABELS[k]}{mark(k)}</td>
                              <td><input type="text" list={`cols-${role}`} value={join(v)} onChange={(e) => setCol(role, k, e.target.value)} placeholder="— non lue —" aria-label={COL_LABELS[k]} style={{ width: "100%" }} /></td>
                              <td className="mono small">{!v?.length ? "" : !sample ? "" : h ? h.samples.join(" · ") || <span className="muted">(vide)</span> : <span className="red">titre absent de l'exemple</span>}</td>
                            </tr>
                          );
                        })}
                        {meta.months && (
                          <tr><td>Mois (jours-homme)</td><td colSpan={2} className={months.length ? "green" : sample ? "red" : "muted"}>
                            {months.length ? `${months.length} colonnes de mois reconnues : ${months[0].month} → ${months[months.length - 1].month}` : sample ? "aucune colonne de mois reconnue (titres attendus : 2027-01, 01/2027, janv. 27 ou une date)" : "repérées automatiquement d'après leur titre"}
                          </td></tr>
                        )}
                      </tbody>
                    </table>
                    <datalist id={`cols-${role}`}>{headers.map((h) => <option key={h.col} value={h.title} />)}</datalist>
                  </div>
                  {(role === "besoins" || role === "affectations") && <p className="hint">Indiquez soit la colonne du contrat (renvoie à l'onglet des contrats, par identifiant ou libellé ; « S01-C001 | … » est accepté), soit les colonnes Client / Type / Libellé de l'activité.</p>}
                  {sample && headers.some((h) => !Object.values(def.cols || {}).flat().some((t) => nrm(t) === nrm(h.title))) && (
                    <p className="hint">Colonnes non lues : {headers.filter((h) => !Object.values(def.cols || {}).flat().some((t) => nrm(t) === nrm(h.title))).map((h) => h.title).join(", ")}.</p>
                  )}
                </>
              );
            })()}
            {missing.length > 0 && <div className="note"><span>À compléter : {missing.join(" ; ")}.</span></div>}
            <div className="wiz-foot">
              <button className="btn" onClick={() => setStep(1)}>← Onglets</button>
              <button className="btn primary" disabled={missing.length > 0} onClick={() => setStep(3)}>Suivant : {sample ? "tester" : "enregistrer"} →</button>
            </div>
          </section>
        </div>
      )}

      {step === 3 && (
        <div className="stack">
          {!sample ? (
            <div className="note"><span>Aucun fichier exemple : le modèle n'est pas testé ici. Les fichiers seront relus après l'enregistrement ; vérifiez le résultat dans la liste des fichiers.</span></div>
          ) : !test ? null : !test.ok ? (
            <div className={test.message === "Lecture en cours…" ? "note" : "error"} role="alert">{test.message}</div>
          ) : (
            <>
              <div className="kpis">
                <div className="kpi"><span className="kpi-l">Squad</span><span className="kpi-v" style={{ fontFamily: "var(--sans)" }}>{test.squad}</span><span className="kpi-s">{sample.fileName}</span></div>
                <div className="kpi"><span className="kpi-l">Collaborateurs</span><span className="kpi-v">{test.collabs}</span><span className="kpi-s">{test.capacities ? `${test.capacities} avec capacités` : "capacités calculées"}</span></div>
                <div className="kpi"><span className="kpi-l">Contrats &amp; projets</span><span className="kpi-v">{test.activities}</span></div>
                <div className="kpi"><span className="kpi-l">Affectations</span><span className="kpi-v">{test.assignments}</span><span className="kpi-s">{test.months ? `${test.months[0]} → ${test.months[1]}` : "aucun mois"}</span></div>
                <div className="kpi"><span className="kpi-l">Alertes</span><span className={`kpi-v ${test.warningCount ? "amber" : ""}`}>{test.warningCount}</span></div>
              </div>
              <section className="card stack-sm">
                <h2>Aperçu de la lecture{test.firstMonth ? ` · ${test.firstMonth}` : ""}</h2>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Contrat / projet</th><th>Type</th><th className="r">Besoin</th><th className="r">Affecté</th><th className="r">Collaborateurs</th></tr></thead>
                    <tbody>{test.preview?.map((a, i) => (
                      <tr key={i}><td>{a.client ? <strong>{a.client}</strong> : null}{a.client ? " — " : ""}{a.label}</td><td><span className={`chip ${a.type}`}>{a.type}</span></td>
                        <td className="num">{a.need ?? "—"}</td><td className="num">{a.aff}</td><td className="num">{a.collabs}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                {!!test.warnings?.length && (
                  <Fragment>
                    <h3 className="amber" style={{ margin: 0 }}>Alertes</h3>
                    <ul className="small file-notes">{test.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </Fragment>
                )}
              </section>
            </>
          )}
          <div className="wiz-foot">
            <button className="btn" onClick={() => setStep(2)}>← Colonnes</button>
            <ActionButton className="btn primary" disabled={!!sample && !test?.ok} onClick={save}>Enregistrer et relire les fichiers</ActionButton>
          </div>
        </div>
      )}
    </div>
  );
}
