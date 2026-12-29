import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  KeyRound,
  Layers,
  Map as MapIcon,
  Moon,
  Rocket,
  Search,
  Shield,
  SlidersHorizontal,
  Sun,
  Terminal,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { Theme } from '../../hooks/useTheme';
import {
  AccessLevel,
  API_GROUPS,
  ARCHITECTURE_NODES,
  AUTH_MODES_TABLE,
  buildRedactedCurl,
  buildRedactedResponsePreview,
  ENV_REFERENCE,
  GUIDE_SECTIONS,
  HTTP_ERROR_CODES,
  HttpMethod,
  QUICK_START_STEPS,
  REDACTED_BASE_URL,
} from './docsData';
import { RoadmapView } from './RoadmapView';
import { SEEDED_ROADMAP_ITEMS } from './roadmapData';

export type DocsTab = 'guide' | 'api' | 'roadmap';

interface DocsPageProps {
  theme: Theme;
  isAdmin: boolean;
  currentUsername: string;
  initialTab?: DocsTab;
  onChangeRoute?: (path: string) => void;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNavigateAdmin?: () => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const METHOD_BADGE: Record<HttpMethod, string> = {
  GET: 'bg-sky-500/15 text-sky-300 border-sky-400/35',
  POST: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  PUT: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  PATCH: 'bg-violet-500/15 text-violet-300 border-violet-400/35',
  DELETE: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
};

const ACCESS_BADGE: Record<AccessLevel, string> = {
  Public: 'bg-zinc-500/15 text-zinc-300 border-white/15',
  User: 'bg-sky-500/15 text-sky-200 border-sky-400/30',
  'User (Strict)': 'bg-indigo-500/15 text-indigo-200 border-indigo-400/30',
  'Signed URL': 'bg-cyan-500/15 text-cyan-200 border-cyan-400/30',
  Admin: 'bg-amber-500/15 text-amber-200 border-amber-400/35',
  Internal: 'bg-rose-500/15 text-rose-200 border-rose-400/35',
};

export const DocsPage: React.FC<DocsPageProps> = ({
  theme,
  isAdmin,
  currentUsername,
  initialTab = 'guide',
  onChangeRoute,
  onToggleTheme,
  onBackToCinema,
  onNavigateAdmin,
  onNotify,
}) => {
  const [activeView, setActiveView] = useState<DocsTab>(initialTab);
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<HttpMethod | 'ALL'>('ALL');
  const [accessFilter, setAccessFilter] = useState<AccessLevel | 'ALL'>('ALL');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>('POST:/api/auth/token');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [envFilter, setEnvFilter] = useState<
    'ALL' | 'Core & DB' | 'Auth & Security' | 'Streaming & Limits' | 'VPN & Cloud'
  >('ALL');

  useEffect(() => {
    setActiveView(initialTab);
  }, [initialTab]);

  const switchTab = (tab: DocsTab) => {
    setActiveView(tab);
    if (onChangeRoute) {
      onChangeRoute(tab === 'roadmap' ? '/roadmap' : '/docs');
    }
  };

  const totalEndpoints = useMemo(
    () => API_GROUPS.reduce((sum, g) => sum + g.endpoints.length, 0),
    []
  );

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return API_GROUPS.filter((g) => selectedGroup === 'all' || g.id === selectedGroup)
      .map((g) => {
        const eps = g.endpoints.filter((ep) => {
          if (methodFilter !== 'ALL' && ep.method !== methodFilter) return false;
          if (accessFilter !== 'ALL' && ep.access !== accessFilter) return false;
          if (!q) return true;
          return (
            ep.path.toLowerCase().includes(q) ||
            ep.summary.toLowerCase().includes(q) ||
            ep.method.toLowerCase().includes(q) ||
            (ep.body || '').toLowerCase().includes(q) ||
            (ep.query || []).some((p) => p.toLowerCase().includes(q)) ||
            g.title.toLowerCase().includes(q)
          );
        });
        return { ...g, endpoints: eps };
      })
      .filter((g) => g.endpoints.length > 0);
  }, [search, methodFilter, accessFilter, selectedGroup]);

  const filteredEndpointCount = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + g.endpoints.length, 0),
    [filteredGroups]
  );

  const filteredEnv = useMemo(
    () => ENV_REFERENCE.filter((v) => envFilter === 'ALL' || v.group === envFilter),
    [envFilter]
  );

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
  };

  return (
    <div className="dc-docs-root min-h-screen flex flex-col">
      {/* Top Sticky Bar */}
      <header className="sticky top-0 z-40 dc-topbar">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBackToCinema();
            }}
            className="group flex items-center gap-3 focus:outline-none min-w-0"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/25 via-sky-500/20 to-emerald-500/15 border border-white/25 shadow-[0_0_18px_-6px_rgba(139,92,246,0.55)] flex items-center justify-center shrink-0">
              <BrandLogo className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="dc-docs-heading text-base sm:text-lg font-bold tracking-tight text-white truncate">
                  Lumio
                </span>
                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/35 font-mono shrink-0">
                  {activeView === 'roadmap' ? (
                    <>
                      <MapIcon className="w-3 h-3" />
                      <span>1-Year Roadmap</span>
                    </>
                  ) : (
                    <>
                      <BookOpen className="w-3 h-3" />
                      <span>Docs &amp; API</span>
                    </>
                  )}
                </span>
              </div>
              <p className="text-xs text-zinc-400 hidden sm:block">
                Space Grotesk · Inter · IBM Plex Mono · Secrets Redacted
              </p>
            </div>
          </a>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackToCinema();
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold dc-docs-panel hover:opacity-90 text-zinc-200 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back to App</span>
            </a>
            {isAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={onNavigateAdmin}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/35 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full dc-docs-panel text-xs font-medium text-zinc-200 transition"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-indigo-500" />
              )}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Hero Banner + 3-Tab Switcher */}
        <section className="dc-docs-card rounded-2xl p-5 sm:p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/30 text-xs font-mono text-emerald-300">
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span>Secrets, real hostnames &amp; Vault slugs are always redacted in every API URL</span>
            </div>
            <h1 className="dc-docs-heading text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {activeView === 'roadmap'
                ? 'Lumio 1-Year Product Roadmap & Feedback Hub'
                : activeView === 'api'
                ? 'Lumio Interactive API Reference'
                : 'Lumio Architecture & Developer Guide'}
            </h1>
            <p className="text-sm text-zinc-400 leading-relaxed">
              {activeView === 'roadmap'
                ? `Explore ${SEEDED_ROADMAP_ITEMS.length}+ planned features, upgrades, and zero-downtime migrations across 12 monthly milestones — post live comments, ideas, or priority votes saved directly in MongoDB.`
                : `Plain-English guide to every Lumio subsystem plus all ${totalEndpoints} REST, streaming, SSE, and HLS endpoints with copyable redacted cURL commands and response previews.`}
            </p>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl dc-docs-panel self-start xl:self-center shrink-0">
            <button
              type="button"
              onClick={() => switchTab('guide')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                activeView === 'guide' ? 'dc-docs-tab-active' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>App Guide</span>
            </button>
            <button
              type="button"
              onClick={() => switchTab('api')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                activeView === 'api' ? 'dc-docs-tab-active' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>API Explorer</span>
              <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-mono">
                {totalEndpoints}
              </span>
            </button>
            <button
              type="button"
              onClick={() => switchTab('roadmap')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                activeView === 'roadmap' ? 'dc-docs-tab-active' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>1-Year Roadmap</span>
              <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-mono">
                12m
              </span>
            </button>
          </div>
        </section>

        {/* ─── TAB 1: APP GUIDE & QUICK START ─── */}
        {activeView === 'guide' && (
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <aside className="hidden lg:block w-64 shrink-0 sticky top-20 space-y-3">
              <div className="dc-docs-card rounded-2xl p-3 space-y-1">
                <p className="px-2.5 py-1 text-[10.5px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                  On This Page
                </p>
                {[
                  { href: '#quickstart', label: '3-Step Quick Start' },
                  { href: '#architecture', label: 'System Architecture' },
                  { href: '#auth-modes', label: 'Auth Modes & Errors' },
                  ...GUIDE_SECTIONS.map((s) => ({ href: `#${s.id}`, label: s.title })),
                  { href: '#env-vars', label: 'Environment Variables' },
                ].map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    className="block px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06] transition truncate"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
              <button
                type="button"
                onClick={() => switchTab('api')}
                className="w-full px-4 py-3 rounded-2xl dc-docs-card hover:border-sky-400/40 text-xs font-semibold text-white flex items-center justify-between transition"
              >
                <span className="inline-flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-sky-400" />
                  <span>Open API Explorer</span>
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => switchTab('roadmap')}
                className="w-full px-4 py-3 rounded-2xl dc-docs-card hover:border-violet-400/40 text-xs font-semibold text-white flex items-center justify-between transition"
              >
                <span className="inline-flex items-center gap-2">
                  <MapIcon className="w-4 h-4 text-violet-400" />
                  <span>Open 1-Year Roadmap</span>
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </aside>

            <main className="flex-1 min-w-0 space-y-6">
              {/* 3-Step Beginner Quick Start */}
              <section id="quickstart" className="dc-docs-card rounded-2xl p-5 sm:p-6 space-y-4 scroll-mt-20">
                <div className="flex items-center gap-2.5 pb-3 border-b border-white/10">
                  <span className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center shrink-0">
                    <Rocket className="w-4 h-4 text-emerald-400" />
                  </span>
                  <div>
                    <h2 className="dc-docs-heading text-lg font-bold text-white">Quick Start in 3 Simple Steps</h2>
                    <p className="text-xs sm:text-sm text-zinc-400">
                      How Web, Android, and external scripts connect to Lumio safely
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {QUICK_START_STEPS.map((st) => (
                    <div key={st.step} className="dc-docs-panel rounded-xl p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/35 font-mono text-xs font-bold text-sky-300 shrink-0">
                          {st.step}
                        </span>
                        <div>
                          <h3 className="dc-docs-heading text-base font-bold text-white">{st.title}</h3>
                          <p className="text-sm text-zinc-400 leading-relaxed mt-0.5">{st.summary}</p>
                        </div>
                      </div>
                      <div className="dc-docs-code dc-on-dark rounded-xl overflow-hidden">
                        <div className="dc-docs-code-header px-3.5 py-2 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-zinc-300">Redacted cURL Example</span>
                          <button
                            type="button"
                            onClick={() => copyText(`qs-${st.step}`, st.snippet)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono transition"
                          >
                            {copiedId === `qs-${st.step}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-300">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
                          {st.snippet}
                        </pre>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* System Architecture */}
              <section id="architecture" className="dc-docs-card rounded-2xl p-5 sm:p-6 space-y-4 scroll-mt-20">
                <div className="flex items-center gap-2.5 pb-3 border-b border-white/10">
                  <span className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4 text-sky-400" />
                  </span>
                  <div>
                    <h2 className="dc-docs-heading text-lg font-bold text-white">System Architecture</h2>
                    <p className="text-xs sm:text-sm text-zinc-400">
                      Control plane (FastAPI) separated from high-speed streaming data plane (Go sidecar) behind unified Caddy
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {ARCHITECTURE_NODES.map((node) => (
                    <div key={node.name} className="dc-docs-panel p-4 rounded-xl space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-mono font-bold border ${node.color}`}>
                          {node.tier}
                        </span>
                        <span className="text-[11px] font-mono text-zinc-400 truncate">{node.role}</span>
                      </div>
                      <h3 className="dc-docs-heading text-base font-bold text-white">{node.name}</h3>
                      <p className="text-sm text-zinc-400 leading-relaxed">{node.detail}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Auth Modes & Error Codes */}
              <section id="auth-modes" className="dc-docs-card rounded-2xl p-5 sm:p-6 space-y-5 scroll-mt-20">
                <div className="flex items-center gap-2.5 pb-3 border-b border-white/10">
                  <span className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center shrink-0">
                    <Shield className="w-4 h-4 text-violet-400" />
                  </span>
                  <div>
                    <h2 className="dc-docs-heading text-lg font-bold text-white">
                      Authentication Modes &amp; HTTP Error Codes
                    </h2>
                    <p className="text-xs sm:text-sm text-zinc-400">
                      Exact headers, token lifecycles, and how to troubleshoot every API status code
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-white/10 text-[11px] font-mono uppercase text-zinc-400">
                        <th className="py-2.5 pr-4">Mode</th>
                        <th className="py-2.5 pr-4">Used By</th>
                        <th className="py-2.5 pr-4">Required Header / Query</th>
                        <th className="py-2.5">Refresh &amp; Safety</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.08]">
                      {AUTH_MODES_TABLE.map((row) => (
                        <tr key={row.mode}>
                          <td className="py-3 pr-4 font-semibold text-white whitespace-nowrap">{row.mode}</td>
                          <td className="py-3 pr-4 text-zinc-300 whitespace-nowrap">{row.client}</td>
                          <td className="py-3 pr-4 font-mono text-xs text-sky-300">{row.headers}</td>
                          <td className="py-3 text-zinc-400 leading-relaxed">{row.refreshFlow}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="pt-2 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-zinc-400">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    <span>Common HTTP Error Codes</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {HTTP_ERROR_CODES.map((ec) => (
                      <div key={ec.code} className="dc-docs-panel p-3.5 rounded-xl space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-400/35 font-mono text-xs font-bold">
                            {ec.code}
                          </span>
                          <span className="text-xs font-bold text-white">{ec.meaning}</span>
                        </div>
                        <p className="text-xs text-zinc-400 leading-relaxed">{ec.fix}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Feature Deep-Dive Cards */}
              {GUIDE_SECTIONS.map((sec) => (
                <section
                  key={sec.id}
                  id={sec.id}
                  className="dc-docs-card rounded-2xl p-5 sm:p-6 space-y-4 scroll-mt-20"
                >
                  <div className="space-y-1 pb-3 border-b border-white/10">
                    <span className="inline-block px-2.5 py-0.5 rounded-full dc-docs-panel text-[10.5px] font-mono uppercase tracking-wider text-sky-300">
                      {sec.badge}
                    </span>
                    <h2 className="dc-docs-heading text-xl font-bold text-white">{sec.title}</h2>
                    <p className="text-sm text-zinc-400 leading-relaxed">{sec.summary}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {sec.bullets.map((b) => (
                      <div key={b.label} className="dc-docs-panel p-4 rounded-xl space-y-1.5">
                        <p className="dc-docs-heading text-sm font-bold text-white">{b.label}</p>
                        <p className="text-sm text-zinc-400 leading-relaxed">{b.detail}</p>
                      </div>
                    ))}
                  </div>

                  {sec.code && (
                    <div className="dc-docs-code dc-on-dark rounded-xl overflow-hidden">
                      <div className="dc-docs-code-header px-3.5 py-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-300">
                          <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{sec.code.label}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(sec.id, sec.code!.content)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono transition"
                        >
                          {copiedId === sec.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="p-4 text-xs font-mono overflow-x-auto leading-relaxed">
                        {sec.code.content}
                      </pre>
                    </div>
                  )}
                </section>
              ))}

              {/* Environment Variables Table */}
              <section id="env-vars" className="dc-docs-card rounded-2xl p-5 sm:p-6 space-y-4 scroll-mt-20">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4 text-amber-300" />
                    </span>
                    <div>
                      <h2 className="dc-docs-heading text-lg font-bold text-white">Environment Variables (.env)</h2>
                      <p className="text-xs sm:text-sm text-zinc-400">
                        All secret keys stay strictly in your private server .env — never committed to Git
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['ALL', 'Core & DB', 'Auth & Security', 'Streaming & Limits', 'VPN & Cloud'] as const).map(
                      (grp) => (
                        <button
                          key={grp}
                          type="button"
                          onClick={() => setEnvFilter(grp)}
                          className={`px-3 py-1 rounded-lg text-xs font-mono transition ${
                            envFilter === grp
                              ? 'dc-docs-tab-active'
                              : 'dc-docs-panel text-zinc-400 hover:text-white'
                          }`}
                        >
                          {grp}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-white/10 text-[11px] font-mono uppercase text-zinc-400">
                        <th className="py-2.5 pr-4">Variable</th>
                        <th className="py-2.5 pr-4">Default / Redacted Example</th>
                        <th className="py-2.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.08]">
                      {filteredEnv.map((v) => (
                        <tr key={v.name}>
                          <td className="py-3 pr-4 font-mono font-semibold text-sky-300 whitespace-nowrap">
                            {v.name}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-amber-300 whitespace-nowrap">
                            {v.placeholder}
                          </td>
                          <td className="py-3 text-zinc-300 leading-relaxed">{v.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </main>
          </div>
        )}

        {/* ─── TAB 2: INTERACTIVE API EXPLORER ─── */}
        {activeView === 'api' && (
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <aside className="w-full lg:w-64 shrink-0 lg:sticky lg:top-20 space-y-3">
              <div className="dc-docs-card rounded-2xl p-2.5 space-y-1">
                <p className="px-2.5 py-1 text-[10.5px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                  API Domains
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedGroup('all')}
                  className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-xs font-semibold transition ${
                    selectedGroup === 'all'
                      ? 'dc-docs-tab-active'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <span>All Endpoints</span>
                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full bg-white/15">
                    {totalEndpoints}
                  </span>
                </button>
                {API_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroup(g.id)}
                    className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left text-xs font-medium transition ${
                      selectedGroup === g.id
                        ? 'dc-docs-tab-active'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="truncate">{g.title}</span>
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full bg-white/10 shrink-0">
                      {g.endpoints.length}
                    </span>
                  </button>
                ))}
              </div>
            </aside>

            <main className="flex-1 min-w-0 w-full space-y-4">
              {/* Filter Bar */}
              <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search endpoints by path, param, or keyword (e.g. refresh, roadmap, storage-evict, subtitles)..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0d0f12] border border-white/10 focus:border-sky-400/50 focus:outline-none text-sm text-white placeholder:text-zinc-500"
                    />
                  </div>
                  <div className="dc-docs-panel px-3.5 py-2.5 rounded-xl text-xs font-mono text-zinc-300 flex items-center gap-2 shrink-0">
                    <span className="text-zinc-500">Base URL:</span>
                    <span className="text-emerald-300 font-semibold">{REDACTED_BASE_URL}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['ALL', 'GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethodFilter(m)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition ${
                          methodFilter === m
                            ? 'dc-docs-tab-active'
                            : 'dc-docs-panel text-zinc-400 hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['ALL', 'Public', 'User', 'Signed URL', 'Admin', 'Internal'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setAccessFilter(lvl)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition ${
                          accessFilter === lvl
                            ? 'dc-docs-tab-active'
                            : 'dc-docs-panel text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-xs font-mono text-zinc-400">
                  Showing <span className="text-white font-semibold">{filteredEndpointCount}</span> of{' '}
                  {totalEndpoints} endpoints · Click any endpoint for parameters, redacted JSON response preview &amp; 1-click cURL
                </p>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="dc-docs-card rounded-2xl p-10 text-center space-y-2">
                  <p className="text-base font-semibold text-white">No endpoints match your current filters</p>
                  <p className="text-sm text-zinc-400">Clear the search box or switch method/access filters.</p>
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <section key={group.id} className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-white/10">
                      <div>
                        <h2 className={`dc-docs-heading text-lg font-bold ${group.accent}`}>{group.title}</h2>
                        <p className="text-xs sm:text-sm text-zinc-400">{group.subtitle}</p>
                      </div>
                      <span className="text-xs font-mono text-zinc-500">
                        {group.endpoints.length} endpoint{group.endpoints.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {group.endpoints.map((ep) => {
                        const rowKey = `${ep.method}:${ep.path}`;
                        const isOpen = expandedKey === rowKey;
                        const curlSnippet = buildRedactedCurl(ep);
                        const responsePreview = buildRedactedResponsePreview(ep);
                        return (
                          <div key={rowKey} className="dc-docs-panel rounded-xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                              className="w-full px-3.5 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition"
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <span
                                  className={`w-16 text-center px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold border shrink-0 ${METHOD_BADGE[ep.method]}`}
                                >
                                  {ep.method}
                                </span>
                                <code className="text-xs sm:text-[13px] font-mono text-white break-all">{ep.path}</code>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {ep.permission && (
                                  <span className="px-2 py-0.5 rounded-full dc-docs-subpanel text-[10px] font-mono text-zinc-300">
                                    perm:{ep.permission}
                                  </span>
                                )}
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-semibold border ${ACCESS_BADGE[ep.access]}`}
                                >
                                  {ep.access}
                                </span>
                                {isOpen ? (
                                  <ChevronDown className="w-4 h-4 text-sky-400" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-zinc-400" />
                                )}
                              </div>
                            </button>

                            {isOpen && (
                              <div className="dc-docs-subpanel px-4 pb-4 pt-3 border-t border-white/10 space-y-3.5">
                                <p className="text-sm text-zinc-300 leading-relaxed">{ep.summary}</p>

                                {(ep.query && ep.query.length > 0) || ep.body ? (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                    {ep.query && ep.query.length > 0 && (
                                      <div className="dc-docs-panel p-3 rounded-xl space-y-1.5">
                                        <p className="text-[10.5px] font-mono uppercase text-zinc-500">
                                          Query Parameters
                                        </p>
                                        <div className="flex flex-wrap gap-1.5">
                                          {ep.query.map((q) => (
                                            <code
                                              key={q}
                                              className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-300 font-mono text-xs"
                                            >
                                              {q}
                                            </code>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    {ep.body && (
                                      <div className="dc-docs-panel p-3 rounded-xl space-y-1.5">
                                        <p className="text-[10.5px] font-mono uppercase text-zinc-500">
                                          Request Body Schema
                                        </p>
                                        <code className="text-xs font-mono text-amber-300 break-words">
                                          {ep.body}
                                        </code>
                                      </div>
                                    )}
                                  </div>
                                ) : null}

                                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                                  {/* Redacted cURL Snippet */}
                                  <div className="dc-docs-code dc-on-dark rounded-xl overflow-hidden">
                                    <div className="dc-docs-code-header px-3 py-2 flex items-center justify-between">
                                      <span className="text-[11px] font-mono text-zinc-300">
                                        cURL Request (Secrets Redacted)
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => copyText(rowKey, curlSnippet)}
                                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-white/10 hover:bg-white/15 text-[10.5px] font-mono transition"
                                      >
                                        {copiedId === rowKey ? (
                                          <>
                                            <Check className="w-3 h-3 text-emerald-400" />
                                            <span className="text-emerald-300">Copied</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="w-3 h-3" />
                                            <span>Copy cURL</span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                    <pre className="p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
                                      {curlSnippet}
                                    </pre>
                                  </div>

                                  {/* Sample Response Preview */}
                                  <div className="dc-docs-code dc-on-dark rounded-xl overflow-hidden">
                                    <div className="dc-docs-code-header px-3 py-2 flex items-center justify-between">
                                      <span className="text-[11px] font-mono text-zinc-300">
                                        Sample Response Preview (200 OK)
                                      </span>
                                      <span className="text-[10px] font-mono text-emerald-300">JSON / Stream</span>
                                    </div>
                                    <pre className="p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
                                      {responsePreview}
                                    </pre>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </main>
          </div>
        )}

        {/* ─── TAB 3: INTERACTIVE 1-YEAR ROADMAP ─── */}
        {activeView === 'roadmap' && (
          <RoadmapView
            currentUsername={currentUsername}
            isAdmin={isAdmin}
            onNotify={onNotify}
          />
        )}
      </div>
    </div>
  );
};
