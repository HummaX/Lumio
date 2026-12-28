import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  KeyRound,
  Layers,
  Moon,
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
  buildRedactedCurl,
  ENV_REFERENCE,
  GUIDE_SECTIONS,
  HttpMethod,
  REDACTED_BASE_URL,
} from './docsData';

interface DocsPageProps {
  theme: Theme;
  isAdmin: boolean;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNavigateAdmin?: () => void;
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
  onToggleTheme,
  onBackToCinema,
  onNavigateAdmin,
}) => {
  const [activeView, setActiveView] = useState<'guide' | 'api'>('guide');
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<HttpMethod | 'ALL'>('ALL');
  const [accessFilter, setAccessFilter] = useState<AccessLevel | 'ALL'>('ALL');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [envFilter, setEnvFilter] = useState<'ALL' | 'Core & DB' | 'Auth & Security' | 'Streaming & Limits' | 'VPN & Cloud'>('ALL');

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
    <div className="min-h-screen flex flex-col bg-[#090a0b]">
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
                <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
                  Lumio
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-gradient-to-r from-violet-500/20 via-sky-500/20 to-emerald-500/15 text-sky-300 border border-sky-400/30 font-mono shrink-0">
                  <BookOpen className="w-3 h-3" />
                  <span>Docs &amp; API</span>
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 hidden sm:block">
                Architecture, Security, Operations &amp; {totalEndpoints} Endpoints (Secrets Redacted)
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
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/10 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back to App</span>
            </a>
            {isAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={onNavigateAdmin}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/30 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 transition"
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
        {/* Hero Banner + View Switcher */}
        <section className="dc-bento-card rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/30 text-[11px] font-mono text-emerald-300">
              <Shield className="w-3.5 h-3.5" />
              <span>Secrets &amp; real hostnames are always redacted in every API URL &amp; example</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Lumio Documentation &amp; API Reference
            </h1>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Complete guide to every Lumio subsystem — Caddy edge proxy, Go streaming sidecar, MongoDB Atlas sync,
              zero-quota Shared Cache, 85% Auto-Evict Guard, Private Vault, Colab AI Subtitles, and all{' '}
              <span className="text-zinc-200 font-semibold">{totalEndpoints} REST &amp; streaming endpoints</span>.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0d0f12] border border-white/10 self-start lg:self-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveView('guide')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition ${
                activeView === 'guide'
                  ? 'bg-gradient-to-r from-violet-500/25 to-sky-500/25 text-white border border-sky-400/35'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-sky-400" />
              <span>App Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('api')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition ${
                activeView === 'api'
                  ? 'bg-gradient-to-r from-violet-500/25 to-sky-500/25 text-white border border-violet-400/35'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 text-violet-400" />
              <span>API Explorer</span>
              <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-mono text-zinc-200">
                {totalEndpoints}
              </span>
            </button>
          </div>
        </section>

        {activeView === 'guide' ? (
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            {/* Sticky Left Table of Contents */}
            <aside className="hidden lg:block w-64 shrink-0 sticky top-20 space-y-3">
              <div className="dc-bento-card rounded-2xl p-3 space-y-1">
                <p className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                  On This Page
                </p>
                <a
                  href="#architecture"
                  className="block px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.05] transition"
                >
                  System Architecture
                </a>
                {GUIDE_SECTIONS.map((sec) => (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    className="block px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.05] transition truncate"
                  >
                    {sec.title}
                  </a>
                ))}
                <a
                  href="#env-vars"
                  className="block px-2.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.05] transition"
                >
                  Environment Variables
                </a>
              </div>
              <button
                type="button"
                onClick={() => setActiveView('api')}
                className="w-full px-4 py-3 rounded-2xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-xs font-semibold text-violet-100 flex items-center justify-between transition"
              >
                <span className="inline-flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-violet-300" />
                  <span>Browse All {totalEndpoints} APIs</span>
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </aside>

            {/* Main Guide Content */}
            <main className="flex-1 min-w-0 space-y-5">
              {/* System Architecture Flow */}
              <section id="architecture" className="dc-bento-card rounded-2xl p-5 space-y-4 scroll-mt-20">
                <div className="flex items-center gap-2.5 pb-3 border-b border-white/10">
                  <span className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center">
                    <Layers className="w-4 h-4 text-sky-400" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-white">System Architecture</h2>
                    <p className="text-xs text-zinc-400">
                      Separation of control plane (FastAPI) and streaming data plane (Go sidecar) behind unified Caddy
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {ARCHITECTURE_NODES.map((node) => (
                    <div
                      key={node.name}
                      className="p-4 rounded-xl bg-[#0d0f12] border border-white/[0.08] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${node.color}`}>
                          {node.tier}
                        </span>
                        <span className="text-[11px] font-mono text-zinc-400 truncate">{node.role}</span>
                      </div>
                      <h3 className="text-sm font-bold text-white">{node.name}</h3>
                      <p className="text-xs text-zinc-400 leading-relaxed">{node.detail}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Feature Deep-Dive Cards */}
              {GUIDE_SECTIONS.map((sec) => (
                <section
                  key={sec.id}
                  id={sec.id}
                  className="dc-bento-card rounded-2xl p-5 space-y-4 scroll-mt-20"
                >
                  <div className="space-y-1 pb-3 border-b border-white/10">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono uppercase tracking-wider text-sky-300">
                      {sec.badge}
                    </span>
                    <h2 className="font-display text-lg font-bold text-white">{sec.title}</h2>
                    <p className="text-xs text-zinc-400">{sec.summary}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {sec.bullets.map((b) => (
                      <div
                        key={b.label}
                        className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/[0.07] space-y-1"
                      >
                        <p className="text-xs font-semibold text-white">{b.label}</p>
                        <p className="text-xs text-zinc-400 leading-relaxed">{b.detail}</p>
                      </div>
                    ))}
                  </div>

                  {sec.code && (
                    <div className="rounded-xl bg-[#07080a] border border-white/10 overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
                          <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{sec.code.label}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(sec.id, sec.code!.content)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] font-mono text-zinc-200 transition"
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
                      <pre className="p-3.5 text-[11.5px] font-mono text-zinc-200 overflow-x-auto leading-relaxed">
                        {sec.code.content}
                      </pre>
                    </div>
                  )}
                </section>
              ))}

              {/* Environment Variables Table */}
              <section id="env-vars" className="dc-bento-card rounded-2xl p-5 space-y-4 scroll-mt-20">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
                      <KeyRound className="w-4 h-4 text-amber-300" />
                    </span>
                    <div>
                      <h2 className="font-display text-base font-bold text-white">Environment Variables (.env)</h2>
                      <p className="text-xs text-zinc-400">
                        All secret keys live strictly in your private server .env — never committed to Git
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'Core & DB', 'Auth & Security', 'Streaming & Limits', 'VPN & Cloud'] as const).map(
                      (grp) => (
                        <button
                          key={grp}
                          type="button"
                          onClick={() => setEnvFilter(grp)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition ${
                            envFilter === grp
                              ? 'bg-white/15 text-white'
                              : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                          }`}
                        >
                          {grp}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[10.5px] font-mono uppercase text-zinc-400">
                        <th className="py-2 pr-3">Variable</th>
                        <th className="py-2 pr-3">Default / Redacted Example</th>
                        <th className="py-2">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {filteredEnv.map((v) => (
                        <tr key={v.name}>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-sky-300 whitespace-nowrap">
                            {v.name}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-amber-200/90 whitespace-nowrap">
                            {v.placeholder}
                          </td>
                          <td className="py-2.5 text-zinc-300">{v.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </main>
          </div>
        ) : (
          /* ─── INTERACTIVE API EXPLORER VIEW ─── */
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            {/* Category Sidebar */}
            <aside className="w-full lg:w-64 shrink-0 lg:sticky lg:top-20 space-y-3">
              <div className="dc-bento-card rounded-2xl p-2.5 space-y-1">
                <p className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                  API Domains
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedGroup('all')}
                  className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-xs font-semibold transition ${
                    selectedGroup === 'all'
                      ? 'bg-sky-500/15 border border-sky-400/35 text-white'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span>All Endpoints</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-white/10">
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
                        ? 'bg-violet-500/15 border border-violet-400/35 text-white'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="truncate">{g.title}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.07] shrink-0">
                      {g.endpoints.length}
                    </span>
                  </button>
                ))}
              </div>
            </aside>

            {/* Endpoint List + Filters */}
            <main className="flex-1 min-w-0 w-full space-y-4">
              {/* Filter Bar */}
              <div className="dc-bento-card rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search endpoints by path, param, or keyword (e.g. refresh, storage-evict, subtitles)..."
                      className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#0d0f12] border border-white/10 focus:border-sky-400/50 focus:outline-none text-xs text-white placeholder:text-zinc-500"
                    />
                  </div>
                  <div className="px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/10 text-[11px] font-mono text-zinc-300 flex items-center gap-2 shrink-0">
                    <span className="text-zinc-500">Base:</span>
                    <span className="text-emerald-300">{REDACTED_BASE_URL}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethodFilter(m)}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-bold border transition ${
                          methodFilter === m
                            ? 'bg-white/15 text-white border-white/30'
                            : 'bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'Public', 'User', 'Signed URL', 'Admin', 'Internal'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setAccessFilter(lvl)}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-mono border transition ${
                          accessFilter === lvl
                            ? 'bg-sky-500/20 text-sky-200 border-sky-400/35'
                            : 'bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[11px] font-mono text-zinc-400">
                  Showing <span className="text-white font-semibold">{filteredEndpointCount}</span> of{' '}
                  {totalEndpoints} endpoints · Click any route to inspect parameters &amp; copy a redacted cURL command
                </p>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="dc-bento-card rounded-2xl p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-white">No endpoints match your current filters</p>
                  <p className="text-xs text-zinc-400">Try clearing the search box or switching method/access filters.</p>
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <section key={group.id} className="dc-bento-card rounded-2xl p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-white/10">
                      <div>
                        <h2 className={`font-display text-base font-bold ${group.accent}`}>{group.title}</h2>
                        <p className="text-[11px] text-zinc-400">{group.subtitle}</p>
                      </div>
                      <span className="text-[10.5px] font-mono text-zinc-500">
                        {group.endpoints.length} endpoint{group.endpoints.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {group.endpoints.map((ep) => {
                        const rowKey = `${ep.method}:${ep.path}`;
                        const isOpen = expandedKey === rowKey;
                        const curlSnippet = buildRedactedCurl(ep);
                        return (
                          <div
                            key={rowKey}
                            className="rounded-xl bg-[#0d0f12] border border-white/[0.07] overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                              className="w-full px-3 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition"
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <span
                                  className={`w-16 text-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border shrink-0 ${METHOD_BADGE[ep.method]}`}
                                >
                                  {ep.method}
                                </span>
                                <code className="text-xs font-mono text-white break-all">{ep.path}</code>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {ep.permission && (
                                  <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[9.5px] font-mono text-zinc-300">
                                    perm:{ep.permission}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[9.5px] font-mono font-semibold border ${ACCESS_BADGE[ep.access]}`}
                                >
                                  {ep.access}
                                </span>
                                {isOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                                )}
                              </div>
                            </button>

                            {isOpen && (
                              <div className="px-3.5 pb-3.5 pt-2 border-t border-white/[0.07] space-y-3 bg-[#090a0d]">
                                <p className="text-xs text-zinc-300 leading-relaxed">{ep.summary}</p>

                                {(ep.query && ep.query.length > 0) || ep.body ? (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
                                    {ep.query && ep.query.length > 0 && (
                                      <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] space-y-1">
                                        <p className="text-[10px] font-mono uppercase text-zinc-500">Query Params</p>
                                        <div className="flex flex-wrap gap-1">
                                          {ep.query.map((q) => (
                                            <code
                                              key={q}
                                              className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 font-mono text-[10.5px]"
                                            >
                                              {q}
                                            </code>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    {ep.body && (
                                      <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] space-y-1">
                                        <p className="text-[10px] font-mono uppercase text-zinc-500">Request Body</p>
                                        <code className="text-[11px] font-mono text-amber-200 break-words">
                                          {ep.body}
                                        </code>
                                      </div>
                                    )}
                                  </div>
                                ) : null}

                                <div className="rounded-lg bg-[#050608] border border-white/10 overflow-hidden">
                                  <div className="px-3 py-1.5 border-b border-white/[0.07] flex items-center justify-between">
                                    <span className="text-[10px] font-mono text-zinc-400">
                                      cURL Example (Secrets &amp; URL Redacted)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copyText(rowKey, curlSnippet)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.07] hover:bg-white/[0.14] text-[10px] font-mono text-zinc-200 transition"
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
                                  <pre className="p-3 text-[11px] font-mono text-zinc-200 overflow-x-auto leading-relaxed">
                                    {curlSnippet}
                                  </pre>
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
      </div>
    </div>
  );
};
