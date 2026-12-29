import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Code2,
  Cpu,
  Database,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Map as MapIcon,
  Moon,
  Rocket,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Sun,
  Zap,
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
import { CodeBlock } from './CodeBlock';
import { DocsCommandPalette } from './DocsCommandPalette';
import { RoadmapView } from './RoadmapView';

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

const METHOD_CLASS: Record<HttpMethod, string> = {
  GET: 'dc-method-get',
  POST: 'dc-method-post',
  PUT: 'dc-method-put',
  PATCH: 'dc-method-patch',
  DELETE: 'dc-method-delete',
};

const ACCESS_LABEL_STYLE: Record<AccessLevel, string> = {
  Public: 'text-emerald-400',
  User: 'text-sky-400',
  'User (Strict)': 'text-indigo-400',
  'Signed URL': 'text-teal-400',
  Admin: 'text-amber-400',
  Internal: 'text-rose-400',
};

const ARCH_ICONS = [Globe, Zap, Server, Cpu, Database, Cloud];

/** Renders an API path with highlighted `{param}` tokens. */
function renderFormattedPath(path: string) {
  const parts = path.split(/(\{[^}]+\})/g);
  return parts.map((part, idx) =>
    part.startsWith('{') && part.endsWith('}') ? (
      <span
        key={idx}
        className="mx-0.5 px-1.5 py-0.5 rounded bg-[#f06a6a]/15 text-[#f06a6a] font-semibold"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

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
  const [activeGuideId, setActiveGuideId] = useState<string>('quickstart');
  const [selectedArchIdx, setSelectedArchIdx] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<HttpMethod | 'ALL'>('ALL');
  const [accessFilter, setAccessFilter] = useState<AccessLevel | 'ALL'>('ALL');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>('POST:/api/auth/token');
  const [codeTabByKey, setCodeTabByKey] = useState<Record<string, 'curl' | 'response'>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [externalRoadmapFocusId, setExternalRoadmapFocusId] = useState<string | null>(null);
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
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

  const guideLinks = useMemo(
    () => [
      { id: 'quickstart', label: 'Quick Start', badge: '3 steps' },
      { id: 'architecture', label: 'Architecture', badge: 'Visual' },
      { id: 'auth-modes', label: 'Auth & Errors' },
      ...GUIDE_SECTIONS.map((s) => ({ id: s.id, label: s.title })),
      { id: 'env-vars', label: 'Environment (.env)' },
    ],
    []
  );

  const jumpToGuideSection = (id: string) => {
    setActiveView('guide');
    setActiveGuideId(id);
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const selectedArchNode = ARCHITECTURE_NODES[selectedArchIdx] || ARCHITECTURE_NODES[0];

  return (
    <div className="dc-docs-root min-h-screen flex flex-col">
      {/* Unified Pinned Top Bar */}
      <header className="sticky top-0 z-40 dc-docs-topbar">
        <div className="max-w-[1520px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-6 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackToCinema();
              }}
              className="group flex items-center gap-2.5 focus:outline-none shrink-0"
            >
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#f06a6a] to-[#d94862] flex items-center justify-center shadow-sm">
                <BrandLogo className="w-4 h-4" />
              </div>
              <div className="flex items-center gap-2">
                <span className="dc-docs-heading text-[15px] font-bold tracking-tight text-white">
                  Lumio
                </span>
                <span className="hidden md:inline-block text-[11px] font-medium px-2 py-0.5 rounded-md dc-docs-panel text-zinc-400">
                  Docs &amp; Plan
                </span>
              </div>
            </a>

            {/* Animated Spring Underline Navigation Tabs */}
            <nav className="hidden sm:flex items-center gap-1 h-14">
              {([
                { id: 'guide', label: 'Guide', Icon: BookOpen },
                { id: 'api', label: 'API Reference', count: String(totalEndpoints), Icon: Code2 },
                { id: 'roadmap', label: 'Roadmap', count: '12m', Icon: MapIcon },
              ] as const).map((tab) => {
                const active = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => switchTab(tab.id)}
                    className={`relative h-14 px-3.5 inline-flex items-center gap-2 text-[13px] font-semibold transition ${
                      active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <tab.Icon className={`w-3.5 h-3.5 ${active ? 'text-[#f06a6a]' : ''}`} />
                    <span>{tab.label}</span>
                    {'count' in tab && (
                      <span className="px-1.5 py-0.5 rounded-md dc-docs-panel text-[10.5px] font-mono text-zinc-400">
                        {tab.count}
                      </span>
                    )}
                    {active && (
                      <motion.span
                        layoutId="lumio-docs-nav-underline"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[#f06a6a]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="inline-flex items-center gap-2 h-8 px-3 rounded-lg dc-docs-panel text-xs text-zinc-400 hover:text-white transition"
              title="Quick Search (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Quick search…</span>
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/10 text-zinc-300">
                ⌘K
              </kbd>
            </button>
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackToCinema();
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold dc-docs-panel hover:opacity-90 text-zinc-200 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">App</span>
            </a>
            {isAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={onNavigateAdmin}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold dc-docs-panel hover:opacity-90 text-zinc-200 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#f06a6a]" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg dc-docs-panel text-xs font-medium text-zinc-200 transition"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-600" />
              )}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>

        {/* Mobile Compact Sub-Nav */}
        <div className="sm:hidden px-4 pb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {([
            { id: 'guide', label: 'Guide' },
            { id: 'api', label: `API (${totalEndpoints})` },
            { id: 'roadmap', label: 'Roadmap' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition ${
                activeView === tab.id ? 'dc-docs-tab-active' : 'dc-docs-panel text-zinc-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 max-w-[1520px] w-full mx-auto px-4 sm:px-6">
        {/* ─── TAB 1: VISUAL APP GUIDE (PINNED LEFT RAIL) ─── */}
        {activeView === 'guide' && (
          <div className="flex flex-col lg:flex-row gap-8 items-start">
            {/* Pinned Independent-Scroll Left Sidebar */}
            <aside className="hidden lg:flex flex-col w-60 shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto dc-docs-sidebar py-6 pr-4 border-r border-white/[0.07] space-y-5">
              <div className="space-y-0.5">
                <p className="px-2.5 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                  On This Page
                </p>
                {guideLinks.map((link) => {
                  const isCur = activeGuideId === link.id;
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => jumpToGuideSection(link.id)}
                      className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] transition border-l-2 ${
                        isCur
                          ? 'border-[#f06a6a] bg-[#f06a6a]/10 text-white font-semibold'
                          : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="truncate">{link.label}</span>
                      {'badge' in link && link.badge && (
                        <span className="text-[10px] font-mono text-zinc-500 shrink-0">{link.badge}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-2 mt-auto">
                <button
                  type="button"
                  onClick={() => switchTab('api')}
                  className="w-full px-3 py-2 rounded-lg dc-docs-card text-xs font-semibold text-white flex items-center justify-between hover:border-[#f06a6a]/50 transition"
                >
                  <span className="inline-flex items-center gap-2">
                    <Code2 className="w-3.5 h-3.5 text-[#2dd4bf]" />
                    <span>API Reference</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                </button>
                <button
                  type="button"
                  onClick={() => switchTab('roadmap')}
                  className="w-full px-3 py-2 rounded-lg dc-docs-card text-xs font-semibold text-white flex items-center justify-between hover:border-[#f06a6a]/50 transition"
                >
                  <span className="inline-flex items-center gap-2">
                    <MapIcon className="w-3.5 h-3.5 text-[#f06a6a]" />
                    <span>1-Year Roadmap</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                </button>
              </div>
            </aside>

            <main className="flex-1 min-w-0 max-w-4xl py-6 space-y-10">
              {/* Crisp Hero */}
              <div className="space-y-3 pb-7 border-b border-white/[0.08]">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-xs font-medium text-emerald-400">
                  <Shield className="w-3.5 h-3.5" />
                  <span>All hostnames, credentials &amp; private slugs are redacted automatically</span>
                </div>
                <h1 className="dc-docs-heading text-3xl sm:text-4xl font-bold text-white tracking-tight">
                  Lumio Documentation
                </h1>
                <p className="text-[15px] text-zinc-400 leading-relaxed max-w-2xl">
                  Visual overview of Lumio&apos;s streaming pipeline, authentication model, and configuration across
                  Web, Android, and Docker.
                </p>

                {/* Quick Jump Visual Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                  {[
                    {
                      icon: Rocket,
                      color: 'text-[#f06a6a]',
                      title: '3-Step Quick Start',
                      desc: 'Authenticate & stream in 60 seconds',
                      onClick: () => jumpToGuideSection('quickstart'),
                    },
                    {
                      icon: Code2,
                      color: 'text-[#2dd4bf]',
                      title: `${totalEndpoints} API Routes`,
                      desc: 'Syntax-highlighted cURL & JSON',
                      onClick: () => switchTab('api'),
                    },
                    {
                      icon: MapIcon,
                      color: 'text-amber-400',
                      title: '1-Year Roadmap',
                      desc: 'List, Board & Timeline workspace',
                      onClick: () => switchTab('roadmap'),
                    },
                  ].map((card) => (
                    <button
                      key={card.title}
                      type="button"
                      onClick={card.onClick}
                      className="dc-docs-card p-4 rounded-xl text-left hover:border-[#f06a6a]/45 transition group space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <card.icon className={`w-4 h-4 ${card.color}`} />
                        <ArrowRight className="w-3.5 h-3.5 text-zinc-500 group-hover:translate-x-0.5 transition" />
                      </div>
                      <p className="dc-docs-heading text-sm font-bold text-white">{card.title}</p>
                      <p className="text-xs text-zinc-400">{card.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* 3-Step Quick Start */}
              <section id="quickstart" className="space-y-4 scroll-mt-20">
                <div className="flex items-center gap-2.5">
                  <Rocket className="w-4 h-4 text-[#f06a6a]" />
                  <h2 className="dc-docs-heading text-xl font-bold text-white">Quick Start in 3 Steps</h2>
                </div>

                <div className="space-y-4">
                  {QUICK_START_STEPS.map((st) => (
                    <div key={st.step} className="dc-docs-card rounded-xl p-5 space-y-3.5">
                      <div className="flex items-start gap-3">
                        <span className="w-7 h-7 rounded-lg bg-[#f06a6a]/15 text-[#f06a6a] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                          {st.step}
                        </span>
                        <div>
                          <h3 className="dc-docs-heading text-[15px] font-bold text-white">{st.title}</h3>
                          <p className="text-sm text-zinc-400 leading-relaxed mt-0.5">{st.summary}</p>
                        </div>
                      </div>
                      <CodeBlock code={st.snippet} language="bash" label="Redacted cURL" />
                    </div>
                  ))}
                </div>
              </section>

              {/* Interactive Visual Architecture Pipeline */}
              <section id="architecture" className="space-y-4 scroll-mt-20">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Layers className="w-4 h-4 text-[#2dd4bf]" />
                    <h2 className="dc-docs-heading text-xl font-bold text-white">Interactive Architecture</h2>
                  </div>
                  <span className="text-xs text-zinc-400 hidden sm:inline">Click any tier to inspect</span>
                </div>

                <div className="dc-docs-card rounded-xl p-5 space-y-5">
                  {/* Visual Pipeline Flow */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {ARCHITECTURE_NODES.map((node, idx) => {
                      const Icon = ARCH_ICONS[idx % ARCH_ICONS.length];
                      const active = selectedArchIdx === idx;
                      return (
                        <button
                          key={node.name}
                          type="button"
                          onClick={() => setSelectedArchIdx(idx)}
                          className={`p-3 rounded-xl border text-left transition space-y-2 ${
                            active
                              ? 'border-[#f06a6a] bg-[#f06a6a]/10'
                              : 'dc-docs-panel hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <Icon className={`w-4 h-4 ${active ? 'text-[#f06a6a]' : 'text-[#2dd4bf]'}`} />
                            <span className="text-[10px] font-mono text-zinc-500">0{idx + 1}</span>
                          </div>
                          <div>
                            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                              {node.tier}
                            </p>
                            <p className="dc-docs-heading text-xs font-bold text-white leading-snug mt-0.5">
                              {node.name}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Node Inspector */}
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={selectedArchNode.name}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      className="dc-docs-panel rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-[#f06a6a]/15 text-[#f06a6a] text-[10.5px] font-mono font-bold uppercase">
                            {selectedArchNode.tier}
                          </span>
                          <h3 className="dc-docs-heading text-base font-bold text-white">
                            {selectedArchNode.name}
                          </h3>
                          <span className="text-xs font-mono text-zinc-400 hidden sm:inline">
                            · {selectedArchNode.role}
                          </span>
                        </div>
                        <p className="text-sm text-zinc-400 leading-relaxed">{selectedArchNode.detail}</p>
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </section>

              {/* Auth Modes & HTTP Status Matrix */}
              <section id="auth-modes" className="space-y-5 scroll-mt-20">
                <div className="flex items-center gap-2.5">
                  <Shield className="w-4 h-4 text-[#f06a6a]" />
                  <h2 className="dc-docs-heading text-xl font-bold text-white">
                    Authentication &amp; Error Codes
                  </h2>
                </div>

                <div className="dc-docs-card rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dc-docs-subpanel">
                          <th className="py-3 px-4">Mode</th>
                          <th className="py-3 px-4">Client</th>
                          <th className="py-3 px-4">Header / Query</th>
                          <th className="py-3 px-4">Lifecycle</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.07]">
                        {AUTH_MODES_TABLE.map((row) => (
                          <tr key={row.mode}>
                            <td className="py-3 px-4 font-semibold text-white whitespace-nowrap">{row.mode}</td>
                            <td className="py-3 px-4 text-zinc-400 whitespace-nowrap">{row.client}</td>
                            <td className="py-3 px-4 font-mono text-xs text-[#2dd4bf]">{row.headers}</td>
                            <td className="py-3 px-4 text-zinc-400 leading-relaxed">{row.refreshFlow}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    <span>HTTP Status Reference</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {HTTP_ERROR_CODES.map((ec) => (
                      <div key={ec.code} className="dc-docs-card p-3.5 rounded-xl space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded dc-method-delete border font-mono text-[11px] font-bold">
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

              {/* Feature Deep-Dives */}
              {GUIDE_SECTIONS.map((sec) => (
                <section key={sec.id} id={sec.id} className="dc-docs-card rounded-xl p-5 sm:p-6 space-y-4 scroll-mt-20">
                  <div className="space-y-1 pb-3.5 border-b border-white/[0.08]">
                    <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-[#f06a6a]">
                      {sec.badge}
                    </span>
                    <h2 className="dc-docs-heading text-xl font-bold text-white">{sec.title}</h2>
                    <p className="text-sm text-zinc-400 leading-relaxed">{sec.summary}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {sec.bullets.map((b) => (
                      <div key={b.label} className="dc-docs-panel p-3.5 rounded-xl space-y-1">
                        <p className="dc-docs-heading text-sm font-bold text-white">{b.label}</p>
                        <p className="text-[13px] text-zinc-400 leading-relaxed">{b.detail}</p>
                      </div>
                    ))}
                  </div>

                  {sec.code && <CodeBlock code={sec.code.content} language="bash" label={sec.code.label} />}
                </section>
              ))}

              {/* Environment Variables */}
              <section id="env-vars" className="dc-docs-card rounded-xl overflow-hidden scroll-mt-20">
                <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08]">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-4 h-4 text-amber-400 shrink-0" />
                    <div>
                      <h2 className="dc-docs-heading text-lg font-bold text-white">Environment Variables (.env)</h2>
                      <p className="text-xs text-zinc-400">Private secrets stay strictly on your server</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'Core & DB', 'Auth & Security', 'Streaming & Limits', 'VPN & Cloud'] as const).map(
                      (grp) => (
                        <button
                          key={grp}
                          type="button"
                          onClick={() => setEnvFilter(grp)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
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
                  <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dc-docs-subpanel">
                        <th className="py-2.5 px-5">Variable</th>
                        <th className="py-2.5 px-4">Placeholder</th>
                        <th className="py-2.5 px-5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {filteredEnv.map((v) => (
                        <tr key={v.name}>
                          <td className="py-3 px-5 font-mono font-semibold text-[#2dd4bf] whitespace-nowrap">
                            {v.name}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-amber-400 whitespace-nowrap">
                            {v.placeholder}
                          </td>
                          <td className="py-3 px-5 text-zinc-400 leading-relaxed">{v.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </main>
          </div>
        )}

        {/* ─── TAB 2: INTERACTIVE API REFERENCE (PINNED LEFT RAIL) ─── */}
        {activeView === 'api' && (
          <div className="flex flex-col lg:flex-row gap-7 items-start">
            {/* Pinned Independent-Scroll Left API Rail */}
            <aside className="w-full lg:w-64 shrink-0 lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto dc-docs-sidebar py-5 lg:pr-4 lg:border-r lg:border-white/[0.07] space-y-4">
              <div className="space-y-0.5">
                <p className="px-3 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                  API Domains
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedGroup('all')}
                  className={`w-full px-3 py-2 rounded-lg flex items-center justify-between text-[13px] font-medium transition border-l-2 ${
                    selectedGroup === 'all'
                      ? 'border-[#f06a6a] bg-[#f06a6a]/10 text-white font-semibold'
                      : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span>All Endpoints</span>
                  <span className="font-mono text-[11px] text-zinc-400">{totalEndpoints}</span>
                </button>
                {API_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroup(g.id)}
                    className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] font-medium transition border-l-2 ${
                      selectedGroup === g.id
                        ? 'border-[#f06a6a] bg-[#f06a6a]/10 text-white font-semibold'
                        : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="truncate">{g.title}</span>
                    <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                      {g.endpoints.length}
                    </span>
                  </button>
                ))}
              </div>

              <div className="dc-docs-card rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                    Base URL
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText('base-url', REDACTED_BASE_URL)}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#f06a6a] hover:underline"
                  >
                    {copiedId === 'base-url' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <span>Copy</span>
                    )}
                  </button>
                </div>
                <code className="block text-[11.5px] font-mono text-[#2dd4bf] break-all">
                  {REDACTED_BASE_URL}
                </code>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  Real IPs, tokens &amp; vault slugs stay redacted in every snippet.
                </p>
              </div>
            </aside>

            {/* Main API Reference List */}
            <main className="flex-1 min-w-0 w-full py-5 space-y-5">
              <div className="dc-docs-card rounded-xl p-3.5 flex flex-col xl:flex-row xl:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter endpoints by path, param, or keyword…"
                    className="dc-docs-input w-full pl-9 pr-3 py-2 rounded-lg text-[13px]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex items-center p-0.5 rounded-lg dc-docs-panel">
                    {(['ALL', 'GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethodFilter(m)}
                        className={`px-2.5 py-1 rounded-md text-[11.5px] font-mono font-semibold transition ${
                          methodFilter === m
                            ? 'dc-docs-tab-active'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  <select
                    value={accessFilter}
                    onChange={(e) => setAccessFilter(e.target.value as AccessLevel | 'ALL')}
                    aria-label="Filter by access level"
                    className="dc-docs-input px-2.5 py-1.5 rounded-lg text-xs font-medium"
                  >
                    <option value="ALL">All Access</option>
                    <option value="Public">Public</option>
                    <option value="User">User</option>
                    <option value="Signed URL">Signed URL</option>
                    <option value="Admin">Admin</option>
                    <option value="Internal">Internal</option>
                  </select>

                  <span className="text-xs font-mono text-zinc-400 px-1.5">
                    {filteredEndpointCount}/{totalEndpoints}
                  </span>
                </div>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="dc-docs-card rounded-xl p-12 text-center space-y-2">
                  <p className="dc-docs-heading text-base font-bold text-white">No endpoints found</p>
                  <p className="text-sm text-zinc-400">Clear your search query or switch filters above.</p>
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <section key={group.id} className="dc-docs-card rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-baseline justify-between gap-2 dc-ws-section-hdr">
                      <div>
                        <h2 className="dc-docs-heading text-[16px] font-bold text-white">{group.title}</h2>
                        <p className="text-xs text-zinc-400 mt-0.5">{group.subtitle}</p>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {group.endpoints.length} {group.endpoints.length === 1 ? 'route' : 'routes'}
                      </span>
                    </div>

                    <div className="divide-y divide-white/[0.06]">
                      {group.endpoints.map((ep) => {
                        const rowKey = `${ep.method}:${ep.path}`;
                        const isOpen = expandedKey === rowKey;
                        const activeCodeTab = codeTabByKey[rowKey] || 'curl';
                        const curlSnippet = buildRedactedCurl(ep);
                        const responsePreview = buildRedactedResponsePreview(ep);
                        const codeContent = activeCodeTab === 'curl' ? curlSnippet : responsePreview;

                        return (
                          <div key={rowKey} className={isOpen ? 'dc-ws-row-selected' : ''}>
                            <button
                              type="button"
                              onClick={() => setExpandedKey(isOpen ? null : rowKey)}
                              className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <span
                                  className={`w-[58px] text-center py-0.5 rounded-md text-[10.5px] font-mono font-bold border shrink-0 ${METHOD_CLASS[ep.method]}`}
                                >
                                  {ep.method}
                                </span>
                                <code className="text-[13px] font-mono text-white truncate">
                                  {renderFormattedPath(ep.path)}
                                </code>
                                <span className="hidden xl:inline text-xs text-zinc-400 truncate pl-2">
                                  — {ep.summary}
                                </span>
                              </div>

                              <div className="flex items-center gap-2.5 shrink-0">
                                <span
                                  className={`inline-flex items-center gap-1 text-[11px] font-medium ${ACCESS_LABEL_STYLE[ep.access]}`}
                                >
                                  {ep.access !== 'Public' && <Lock className="w-3 h-3 opacity-80" />}
                                  <span>{ep.access}</span>
                                </span>
                                {isOpen ? (
                                  <ChevronDown className="w-4 h-4 text-[#f06a6a]" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-zinc-500" />
                                )}
                              </div>
                            </button>

                            <AnimatePresence initial={false}>
                              {isOpen && (
                                <motion.div
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.18 }}
                                  className="overflow-hidden"
                                >
                                  <div className="dc-docs-subpanel px-5 py-5 border-t border-white/[0.08] grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                                    {/* Left Spec Column */}
                                    <div className="xl:col-span-6 space-y-4">
                                      <div className="space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                                          <span className="text-zinc-400">Access:</span>
                                          <span className={`font-semibold ${ACCESS_LABEL_STYLE[ep.access]}`}>
                                            {ep.access}
                                          </span>
                                          {ep.permission && (
                                            <span className="px-2 py-0.5 rounded dc-docs-panel text-zinc-300">
                                              perm:{ep.permission}
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-[14px] text-zinc-300 leading-relaxed">{ep.summary}</p>
                                      </div>

                                      {ep.query && ep.query.length > 0 && (
                                        <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                                          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                                            Query Parameters
                                          </p>
                                          <div className="flex flex-wrap gap-1.5">
                                            {ep.query.map((q) => (
                                              <code
                                                key={q}
                                                className="px-2 py-0.5 rounded-md dc-docs-panel text-[#2dd4bf] font-mono text-xs"
                                              >
                                                {q}
                                              </code>
                                            ))}
                                          </div>
                                        </div>
                                      )}

                                      {ep.body && (
                                        <div className="space-y-1.5 pt-2 border-t border-white/[0.08]">
                                          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                                            Request Body
                                          </p>
                                          <code className="block p-2.5 rounded-lg dc-docs-panel text-xs font-mono text-amber-400 break-words leading-relaxed">
                                            {ep.body}
                                          </code>
                                        </div>
                                      )}
                                    </div>

                                    {/* Right Syntax-Highlighted Tabbed Console */}
                                    <div className="xl:col-span-6">
                                      <CodeBlock
                                        code={codeContent}
                                        language={activeCodeTab === 'curl' ? 'bash' : 'json'}
                                        maxHeightClass="max-h-[300px]"
                                        headerLeft={
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setCodeTabByKey((prev) => ({ ...prev, [rowKey]: 'curl' }))
                                              }
                                              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition ${
                                                activeCodeTab === 'curl'
                                                  ? 'dc-code-tab-active'
                                                  : 'text-zinc-400 hover:text-zinc-200'
                                              }`}
                                            >
                                              cURL
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setCodeTabByKey((prev) => ({ ...prev, [rowKey]: 'response' }))
                                              }
                                              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition ${
                                                activeCodeTab === 'response'
                                                  ? 'dc-code-tab-active'
                                                  : 'text-zinc-400 hover:text-zinc-200'
                                              }`}
                                            >
                                              200 OK
                                            </button>
                                          </div>
                                        }
                                      />
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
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

        {/* ─── TAB 3: INTERACTIVE 1-YEAR ROADMAP WORKSPACE ─── */}
        {activeView === 'roadmap' && (
          <RoadmapView
            currentUsername={currentUsername}
            isAdmin={isAdmin}
            focusItemId={externalRoadmapFocusId}
            onClearFocusItem={() => setExternalRoadmapFocusId(null)}
            onNotify={onNotify}
          />
        )}
      </div>

      {/* ⌘K / Ctrl+K Global Command Palette */}
      <DocsCommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        onJumpGuide={jumpToGuideSection}
        onJumpEndpoint={(groupId, key) => {
          setActiveView('api');
          setSelectedGroup(groupId);
          setExpandedKey(key);
          if (onChangeRoute) onChangeRoute('/docs');
        }}
        onJumpRoadmap={(itemId) => {
          setActiveView('roadmap');
          setExternalRoadmapFocusId(itemId);
          if (onChangeRoute) onChangeRoute('/roadmap');
        }}
      />
    </div>
  );
};
