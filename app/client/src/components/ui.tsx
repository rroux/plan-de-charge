import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { parseNum } from "../lib";

// -- toasts ---------------------------------------------------------------------

type Toast = { id: number; text: string; kind: "ok" | "err" | "info" };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast["kind"] = "info") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-3), { id, text, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "err" ? 8000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === "err" ? <AlertTriangle size={18} /> : t.kind === "ok" ? <CheckCircle2 size={18} /> : <Info size={18} />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/** Bouton qui affiche un spinner pendant l'action et un toast en cas d'erreur. */
export function ActionButton({ onClick, children, className = "btn", disabled, title, ok }: {
  onClick: () => Promise<unknown>; children: ReactNode; className?: string; disabled?: boolean; title?: string; ok?: string;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <button type="button" className={className} disabled={disabled || busy} title={title}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
          if (ok) toast(ok, "ok");
        } catch (e: any) {
          toast(e.message || "Erreur", "err");
        } finally {
          setBusy(false);
        }
      }}>
      {busy && <Loader2 size={16} className="spin" />}
      {children}
    </button>
  );
}

// -- fenêtre --------------------------------------------------------------------

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Fermer"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

export function Badge({ kind, children, title }: { kind: "red" | "amber" | "green" | "blue" | "grey"; children: ReactNode; title?: string }) {
  return <span className={`badge ${kind}`} title={title}>{children}</span>;
}

// -- cellule de saisie ------------------------------------------------------------
// Saisie façon tableur : la valeur est gardée en brouillon pendant la frappe et
// enregistrée en quittant la cellule (Tab, Entrée, flèches, clic ailleurs).

export function NumInput({ value, onCommit, placeholder, className = "", title, row, col, zeroBlank, label }: {
  value: number | null; onCommit: (v: number | null) => void; placeholder?: string; className?: string; title?: string;
  row: string; col: number; zeroBlank?: boolean; label: string;
}) {
  const show = (v: number | null) => (v === null || (zeroBlank && v === 0) ? "" : String(v).replace(".", ","));
  const [draft, setDraft] = useState<string | null>(null);
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseNum(draft);
    setDraft(null);
    if (v === undefined) {
      toast(`« ${draft} » n'est pas un nombre de jours valide.`, "err");
      return;
    }
    const nv = zeroBlank && v === null ? 0 : v;
    if (nv !== value) onCommit(nv);
  };
  return (
    <input ref={ref} className={`cell ${className}`} inputMode="decimal" data-r={row} data-c={col} aria-label={label}
      value={draft ?? show(value)} placeholder={placeholder} title={title}
      onFocus={(e) => { setDraft(show(value)); requestAnimationFrame(() => e.target.select()); }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Escape") { setDraft(show(value)); setTimeout(() => ref.current?.select()); }
      }} />
  );
}

/** Navigation clavier et collage depuis Excel dans une grille de NumInput. */
export function gridKeys(e: React.KeyboardEvent<HTMLElement>, onFillRight: (row: string, col: number, value: string) => void) {
  const t = e.target as HTMLInputElement;
  if (!(t instanceof HTMLInputElement) || !t.classList.contains("cell")) return;
  const root = e.currentTarget;
  const row = t.dataset.r!, col = Number(t.dataset.c);
  const all = () => Array.from(root.querySelectorAll<HTMLInputElement>("input.cell"));
  const focus = (el?: HTMLInputElement) => { if (el) { e.preventDefault(); el.focus(); } };
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "ArrowRight") {
    e.preventDefault();
    onFillRight(row, col, t.value);
    return;
  }
  if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
    const up = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey);
    const same = all().filter((x) => Number(x.dataset.c) === col);
    const i = same.indexOf(t);
    const next = same[up ? i - 1 : i + 1];
    if (next) focus(next);
    else if (e.key === "Enter") { e.preventDefault(); t.blur(); }
    return;
  }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const atEdge = t.selectionStart === t.selectionEnd
      ? (e.key === "ArrowRight" ? t.selectionEnd === t.value.length : t.selectionStart === 0)
      : t.selectionStart === 0 && t.selectionEnd === t.value.length;
    if (!atEdge) return;
    const inRow = all().filter((x) => x.dataset.r === row);
    const i = inRow.indexOf(t);
    focus(inRow[e.key === "ArrowRight" ? i + 1 : i - 1]);
  }
}

/** Collage d'un bloc copié depuis Excel (tabulations / retours à la ligne). */
export function gridPaste(e: React.ClipboardEvent<HTMLElement>, onBlock: (cells: { row: string; col: number; text: string }[]) => void) {
  const t = e.target as HTMLInputElement;
  if (!(t instanceof HTMLInputElement) || !t.classList.contains("cell")) return;
  const text = e.clipboardData.getData("text/plain");
  if (!/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return;
  e.preventDefault();
  const matrix = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
  const rows: string[] = [];
  for (const el of Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>("input.cell"))) {
    if (!rows.includes(el.dataset.r!)) rows.push(el.dataset.r!);
  }
  const r0 = rows.indexOf(t.dataset.r!), c0 = Number(t.dataset.c);
  const out: { row: string; col: number; text: string }[] = [];
  matrix.forEach((line, dr) => {
    const row = rows[r0 + dr];
    if (row === undefined) return;
    line.forEach((txt, dc) => { if (txt.trim() !== "") out.push({ row, col: c0 + dc, text: txt }); });
  });
  t.blur();
  onBlock(out);
}
