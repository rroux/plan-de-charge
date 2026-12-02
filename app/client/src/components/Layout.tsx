import { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { BarChart3, CalendarRange, Database, FolderSearch, Gauge, RefreshCw } from "lucide-react";
import { fdatetime } from "../lib";
import { useStore } from "../store";

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="10" y="34" width="9" height="18" rx="2" fill="#5B84E8" />
      <rect x="27" y="22" width="9" height="30" rx="2" fill="#5B84E8" />
      <rect x="44" y="28" width="9" height="24" rx="2" fill="#E08A2E" />
      <path d="M6 20h52" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { data, scanning } = useStore();
  const { pathname } = useLocation();
  const nav: [string, string, ReactNode][] = [
    ["/cockpit", "Cockpit", <Gauge size={18} key="c" />],
    ["/plan", "Plan de charge", <CalendarRange size={18} key="p" />],
    ["/capacite", "Capacité", <BarChart3 size={18} key="k" />],
    ["/referentiels", "Référentiels & sources", <Database size={18} key="r" />],
  ];
  const last = data.lastScan;
  const used = data.files.filter((f) => f.status !== "duplicate" && f.collabs !== null).length;
  return (
    <div className="shell">
      <nav className="side" aria-label="Navigation principale">
        <div className="brand">
          <Logo />
          <div>
            <span className="eyebrow">Centre de production OPEN</span>
            <strong>Plan de charge</strong>
          </div>
        </div>
        <div className="navlist">
          {nav.map(([to, label, icon]) => (
            <NavLink key={to} to={to} className={({ isActive }) => (isActive ? "on" : "")}>
              {icon}<span>{label}</span>
            </NavLink>
          ))}
        </div>
        <div className="side-foot" aria-live="polite">
          <span className="eyebrow">{scanning ? "Scan en cours" : "Dernier scan"}</span>
          {scanning
            ? <strong><RefreshCw size={13} className="spin" /> {scanning}</strong>
            : <strong>{last ? `${fdatetime(Date.parse(last.startedAt) / 1000)}${last.errors ? ` · ${last.errors} erreur(s)` : " · OK"}` : "Aucun"}</strong>}
          <span className="muted-dark">{used} PDC squad · {data.collabs.length} collaborateurs</span>
          <NavLink to="/referentiels/sources" className="btn ghost dark sm"><FolderSearch size={15} /> Sources</NavLink>
        </div>
      </nav>
      <main className="main">
        {!data.collabs.length && !pathname.startsWith("/referentiels") && (
          <div className="page empty-banner">
            <div className="note"><FolderSearch size={16} /> <span>Aucun PDC squad lu pour l'instant : les écrans se rempliront après le premier scan. <NavLink to="/referentiels/sources">Configurer les sources PDC squad</NavLink></span></div>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
