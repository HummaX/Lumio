import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Toaster, toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Cloud,
  Code2,
  Cpu,
  Database,
  Globe,
  HardDrive,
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
  Sparkles,
  Sun,
  Zap,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { Theme } from '../../hooks/useTheme';
import {
  API_GROUPS,
  ARCHITECTURE_NODES,
  AUTH_MODES_TABLE,
  GUIDE_SECTIONS,
  HTTP_ERROR_CODES,
  QUICK_START_STEPS,
} from './docsData';
import { ApiWorkbench } from './ApiWorkbench';
import { CodeBlock } from './CodeBlock';
import { DocsCommandPalette } from './DocsCommandPalette';
import { EnvVarsTable } from './EnvVarsTable';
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

const ARCH_ICONS = [Globe, Zap, Server, Cpu, Database, Cloud];
const GUIDE_ICONS = [Shield, Zap, Lock, Cloud, Sparkles, HardDrive];
const GUIDE_TO_API_GROUP: Record<string, string> = {
  'auth-security': 'auth',
  streaming: 'media',
  vault: 'media',
  drive: 'drive',
  subtitles: 'subtitles',
  'disk-guard': 'health',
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
  onNotify: _onNotify,
}) => {
  const [activeView, setActiveView] = useState<DocsTab>(initialTab);
  const [activeGuideId, setActiveGuideId] = useState<string>('architecture');
  const [selectedArchIdx, setSelectedArchIdx] = useState<number>(0);
  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(0);
  const [selectedSubsystemIdx, setSelectedSubsystemIdx] = useState<number>(0);
  const [selectedAuthIdx, setSelectedAuthIdx] = useState<number>(0);
  const [cmdOpen, setCmdOpen] = useState(false);

  // Deep-link jumps from Command Palette / Guide cards into API Workbench or Roadmap
  const [apiJumpGroup, setApiJumpGroup] = useState<string | undefined>(undefined);
  const [apiJumpEndpoint, setApiJumpEndpoint] = useState<string | null>(null);
  const [externalRoadmapFocusId, setExternalRoadmapFocusId] = useState<string | null>(null);

  useEffect(() => {
    setActiveView(initialTab);
  }, [initialTab]);

  const switchTab = (next: DocsTab) => {
    setActiveView(next);
    if (next === 'roadmap') onChangeRoute?.('/roadmap');
    else onChangeRoute?.('/docs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const totalEndpoints = useMemo(
    () => API_GROUPS.reduce((acc, g) => acc + g.endpoints.length, 0),
    []
  );

  const guideNavLinks = [
    { id: 'architecture', label: 'Interactive Architecture', badge: '06' },
    { id: 'quickstart', label: 'Quick Start Flow', badge: '03' },
    { id: 'subsystems', label: 'Core Subsystems', badge: String(GUIDE_SECTIONS.length).padStart(2, '0') },
    { id: 'auth-modes', label: 'Auth & Error Codes', badge: '03' },
    { id: 'env-vars', label: 'Environment (.env)' },
  ];

  const jumpToGuideSection = (id: string) => {
    setActiveView('guide');
    setActiveGuideId(id);
    const subIdx = GUIDE_SECTIONS.findIndex((s) => s.id === id);
    if (subIdx >= 0) {
      setSelectedSubsystemIdx(subIdx);
      window.setTimeout(() => {
        document.getElementById('subsystems')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      return;
    }
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const jumpToApiDomain = (groupId: string, endpointKey?: string) => {
    setApiJumpGroup(groupId);
    setApiJumpEndpoint(endpointKey || null);
    setActiveView('api');
    onChangeRoute?.('/docs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const selectedArchNode = ARCHITECTURE_NODES[selectedArchIdx] || ARCHITECTURE_NODES[0];
  const selectedQuickStep = QUICK_START_STEPS[selectedStepIdx] || QUICK_START_STEPS[0];
  const selectedSubsystem = GUIDE_SECTIONS[selectedSubsystemIdx] || GUIDE_SECTIONS[0];
  const selectedAuthMode = AUTH_MODES_TABLE[selectedAuthIdx] || AUTH_MODES_TABLE[0];

  const handleNotify = (msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    if (type === 'success') toast.success(msg);
    else if (type === 'error') toast.error(msg);
    else toast.info(msg);
  };

  return (
    <Tooltip.Provider delayDuration={180}>
      <div className="dc-docs-root min-h-screen flex flex-col">
        <Toaster
          position="bottom-right"
          theme={theme === 'dark' ? 'dark' : 'light'}
          richColors
          closeButton
        />

        {/* Unified Sticky Top Bar */}
        <header className="sticky top-0 z-40 dc-docs-topbar">
          <div className="max-w-[1560px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 lg:gap-5 min-w-0">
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
                  <span className="hidden xl:inline-block text-[11px] font-medium px-2 py-0.5 rounded-md dc-docs-panel text-zinc-400 whitespace-nowrap">
                    Docs &amp; Plan
                  </span>
                </div>
              </a>

              <nav className="hidden sm:flex items-center gap-0.5 lg:gap-1 h-14 shrink-0">
                {([
                  { id: 'guide', label: 'Guide', Icon: BookOpen },
                  { id: 'api', label: 'API Workbench', count: String(totalEndpoints), Icon: Code2 },
                  { id: 'roadmap', label: 'Roadmap', count: '12m', Icon: MapIcon },
                ] as const).map((tab) => {
                  const active = activeView === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => switchTab(tab.id)}
                      className={`relative h-14 px-2.5 lg:px-3.5 inline-flex items-center gap-1.5 text-[12.5px] lg:text-[13px] font-semibold whitespace-nowrap shrink-0 transition ${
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

        <div className="flex-1 max-w-[1560px] w-full mx-auto px-4 sm:px-6">
          {/* ─── TAB 1: INTERACTIVE VISUAL GUIDE ─── */}
          {activeView === 'guide' && (
            <div className="flex flex-col lg:flex-row gap-8 items-start">
              {/* Pinned Independent-Scroll Left Sidebar */}
              <aside className="hidden lg:flex flex-col w-60 shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto dc-docs-sidebar py-6 pr-4 border-r border-white/[0.07] space-y-5">
                <div className="space-y-0.5">
                  <p className="px-2.5 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                    On This Page
                  </p>
                  {guideNavLinks.map((link) => {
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
                          <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                            {link.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="pt-4 border-t border-white/[0.08] space-y-2 mt-auto">
                  <button
                    type="button"
                    onClick={() => switchTab('api')}
                    className="w-full px-3 py-2.5 rounded-xl dc-docs-card text-xs font-semibold text-white flex items-center justify-between hover:border-[#f06a6a]/50 transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Code2 className="w-3.5 h-3.5 text-[#2dd4bf]" />
                      <span>API Workbench</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => switchTab('roadmap')}
                    className="w-full px-3 py-2.5 rounded-xl dc-docs-card text-xs font-semibold text-white flex items-center justify-between hover:border-[#f06a6a]/50 transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <MapIcon className="w-3.5 h-3.5 text-[#f06a6a]" />
                      <span>1-Year Roadmap</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                </div>
              </aside>

              <main className="flex-1 min-w-0 max-w-5xl py-6 space-y-10">
                {/* Crisp Hero */}
                <div className="space-y-3 pb-6 border-b border-white/[0.08]">
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-xs font-medium text-emerald-400">
                    <Shield className="w-3.5 h-3.5" />
                    <span>Zero secrets leaked — every domain, token &amp; vault path is redacted</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                      <h1 className="dc-docs-heading text-3xl sm:text-4xl font-bold text-white tracking-tight">
                        Lumio Blueprint &amp; Docs
                      </h1>
                      <p className="text-[14.5px] text-zinc-400 leading-relaxed max-w-2xl mt-1.5">
                        Click any tier, flow, or subsystem card below to inspect live mechanics and jump directly into syntax-highlighted API routes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchTab('api')}
                      className="dc-docs-cta inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold shrink-0"
                    >
                      <Code2 className="w-4 h-4" />
                      <span>Open API Workbench ({totalEndpoints})</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 01 · INTERACTIVE ARCHITECTURE (THE SIGNATURE 6-CARD INSPECTOR) */}
                <section id="architecture" className="space-y-4 scroll-mt-20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#2dd4bf]" />
                      <h2 className="dc-docs-heading text-lg font-bold text-white">
                        Interactive Architecture
                      </h2>
                    </div>
                    <span className="text-xs text-zinc-400">Click any tier to inspect</span>
                  </div>

                  <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      {ARCHITECTURE_NODES.map((node, i) => {
                        const Icon = ARCH_ICONS[i] || Layers;
                        const active = selectedArchIdx === i;
                        return (
                          <button
                            key={node.name}
                            type="button"
                            onClick={() => setSelectedArchIdx(i)}
                            className={`p-3 rounded-xl border text-left transition ${
                              active
                                ? 'border-[#f06a6a] bg-[#f06a6a]/10 shadow-[0_0_24px_-14px_rgba(240,106,106,0.7)]'
                                : 'dc-docs-panel hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-2">
                              <Icon
                                className={`w-4 h-4 ${active ? 'text-[#f06a6a]' : 'text-[#2dd4bf]'}`}
                              />
                              <span className="text-[10px] font-mono text-zinc-500">0{i + 1}</span>
                            </div>
                            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 truncate">
                              {node.tier}
                            </p>
                            <p className="text-xs font-bold text-white leading-snug mt-0.5 line-clamp-2">
                              {node.name}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    <motion.div
                      key={selectedArchNode.name}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className="dc-docs-panel rounded-xl p-4 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#f06a6a]/15 text-[#f06a6a] text-[10.5px] font-mono font-bold uppercase">
                          {selectedArchNode.tier}
                        </span>
                        <h3 className="dc-docs-heading text-base font-bold text-white">
                          {selectedArchNode.name}
                        </h3>
                        <span className="text-xs font-mono text-zinc-400">
                          · {selectedArchNode.role}
                        </span>
                      </div>
                      <p className="text-[13.5px] text-zinc-300 leading-relaxed">
                        {selectedArchNode.detail}
                      </p>
                    </motion.div>
                  </div>
                </section>

                {/* 02 · INTERACTIVE 3-STEP QUICK START */}
                <section id="quickstart" className="space-y-4 scroll-mt-20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Rocket className="w-4 h-4 text-[#f06a6a]" />
                      <h2 className="dc-docs-heading text-lg font-bold text-white">
                        Quick Start Flow
                      </h2>
                    </div>
                    <span className="text-xs text-zinc-400">3 steps from auth to 206 streaming</span>
                  </div>

                  <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {QUICK_START_STEPS.map((st, idx) => {
                        const active = selectedStepIdx === idx;
                        return (
                          <button
                            key={st.step}
                            type="button"
                            onClick={() => setSelectedStepIdx(idx)}
                            className={`p-3.5 rounded-xl border text-left transition ${
                              active
                                ? 'border-[#f06a6a] bg-[#f06a6a]/10'
                                : 'dc-docs-panel hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1.5">
                              <span
                                className={`text-[11px] font-mono font-bold ${
                                  active ? 'text-[#f06a6a]' : 'text-[#2dd4bf]'
                                }`}
                              >
                                STEP {st.step}
                              </span>
                              <ArrowRight
                                className={`w-3.5 h-3.5 ${active ? 'text-[#f06a6a]' : 'text-zinc-500'}`}
                              />
                            </div>
                            <p className="text-xs font-bold text-white leading-snug">{st.title}</p>
                          </button>
                        );
                      })}
                    </div>

                    <motion.div
                      key={selectedQuickStep.step}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className="space-y-3"
                    >
                      <p className="text-[13.5px] text-zinc-300 leading-relaxed">
                        {selectedQuickStep.summary}
                      </p>
                      <CodeBlock
                        code={selectedQuickStep.snippet}
                        language="bash"
                        label={`Step ${selectedQuickStep.step} · Redacted cURL`}
                        onCopied={() => toast.success(`Copied Step ${selectedQuickStep.step} command`)}
                      />
                    </motion.div>
                  </div>
                </section>

                {/* 03 · INTERACTIVE CORE SUBSYSTEMS EXPLORER */}
                <section id="subsystems" className="space-y-4 scroll-mt-20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#2dd4bf]" />
                      <h2 className="dc-docs-heading text-lg font-bold text-white">
                        Core Subsystems
                      </h2>
                    </div>
                    <span className="text-xs text-zinc-400">Select a module to inspect mechanics</span>
                  </div>

                  <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      {GUIDE_SECTIONS.map((sec, idx) => {
                        const Icon = GUIDE_ICONS[idx % GUIDE_ICONS.length];
                        const active = selectedSubsystemIdx === idx;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            onClick={() => setSelectedSubsystemIdx(idx)}
                            className={`p-3 rounded-xl border text-left transition ${
                              active
                                ? 'border-[#f06a6a] bg-[#f06a6a]/10'
                                : 'dc-docs-panel hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-2">
                              <Icon
                                className={`w-4 h-4 ${active ? 'text-[#f06a6a]' : 'text-[#2dd4bf]'}`}
                              />
                              <span className="text-[10px] font-mono text-zinc-500">
                                0{idx + 1}
                              </span>
                            </div>
                            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 truncate">
                              {sec.badge}
                            </p>
                            <p className="text-xs font-bold text-white leading-snug mt-0.5 line-clamp-2">
                              {sec.title}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    <motion.div
                      key={selectedSubsystem.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className="dc-docs-panel rounded-xl p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 max-w-2xl">
                          <span className="inline-block px-2 py-0.5 rounded bg-[#f06a6a]/15 text-[#f06a6a] text-[10.5px] font-mono font-bold uppercase">
                            {selectedSubsystem.badge}
                          </span>
                          <h3 className="dc-docs-heading text-lg font-bold text-white">
                            {selectedSubsystem.title}
                          </h3>
                          <p className="text-[13.5px] text-zinc-300 leading-relaxed">
                            {selectedSubsystem.summary}
                          </p>
                        </div>

                        {GUIDE_TO_API_GROUP[selectedSubsystem.id] && (
                          <button
                            type="button"
                            onClick={() =>
                              jumpToApiDomain(GUIDE_TO_API_GROUP[selectedSubsystem.id])
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl dc-docs-card text-xs font-semibold text-[#2dd4bf] hover:border-[#2dd4bf]/50 transition shrink-0"
                          >
                            <Code2 className="w-3.5 h-3.5" />
                            <span>Explore API Routes</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {selectedSubsystem.bullets.map((b, idx) => (
                          <div
                            key={b.label}
                            className="dc-docs-card rounded-xl p-3.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-white">{b.label}</p>
                              <span className="text-[10px] font-mono text-zinc-500">
                                0{idx + 1}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 leading-relaxed">{b.detail}</p>
                          </div>
                        ))}
                      </div>

                      {selectedSubsystem.code && (
                        <CodeBlock
                          code={selectedSubsystem.code.content}
                          language="bash"
                          label={selectedSubsystem.code.label}
                          onCopied={() => toast.success('Copied example snippet')}
                        />
                      )}
                    </motion.div>
                  </div>
                </section>

                {/* 04 · INTERACTIVE AUTH MODES + HTTP ERROR CODES */}
                <section id="auth-modes" className="grid grid-cols-1 xl:grid-cols-2 gap-5 scroll-mt-20">
                  <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#f06a6a]" />
                      <h2 className="dc-docs-heading text-base font-bold text-white">
                        Authentication Modes
                      </h2>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {AUTH_MODES_TABLE.map((row, idx) => {
                        const active = selectedAuthIdx === idx;
                        return (
                          <button
                            key={row.mode}
                            type="button"
                            onClick={() => setSelectedAuthIdx(idx)}
                            className={`p-2.5 rounded-xl border text-left transition ${
                              active
                                ? 'border-[#f06a6a] bg-[#f06a6a]/10'
                                : 'dc-docs-panel hover:border-white/25'
                            }`}
                          >
                            <span className="block text-[10px] font-mono text-zinc-500 mb-1">
                              0{idx + 1}
                            </span>
                            <span className="text-[11.5px] font-bold text-white leading-tight block line-clamp-2">
                              {row.mode}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <motion.div
                      key={selectedAuthMode.mode}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16 }}
                      className="dc-docs-panel rounded-xl p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{selectedAuthMode.mode}</span>
                        <span className="text-[11px] text-zinc-400">{selectedAuthMode.client}</span>
                      </div>
                      <code className="block p-2 rounded-lg bg-[#090b10] border border-white/[0.08] font-mono text-[11px] text-[#2dd4bf] break-all">
                        {selectedAuthMode.headers}
                      </code>
                      <p className="text-zinc-400 leading-relaxed">
                        {selectedAuthMode.refreshFlow}
                      </p>
                    </motion.div>
                  </div>

                  <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <h2 className="dc-docs-heading text-base font-bold text-white">
                        HTTP Status Reference
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {HTTP_ERROR_CODES.map((e) => (
                        <div key={e.code} className="dc-docs-panel rounded-xl p-3 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-400/30 font-mono text-[10.5px] font-bold">
                              {e.code}
                            </span>
                            <span className="text-xs font-semibold text-white truncate">
                              {e.meaning}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-zinc-400 leading-snug">{e.fix}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>

                {/* 05 · TANSTACK TABLE ENVIRONMENT REFERENCE */}
                <EnvVarsTable />
              </main>
            </div>
          )}

          {/* ─── TAB 2: 3-PANE INTERACTIVE API WORKBENCH ─── */}
          {activeView === 'api' && (
            <ApiWorkbench
              initialGroupId={apiJumpGroup}
              initialEndpointKey={apiJumpEndpoint}
              onClearInitialTarget={() => {
                setApiJumpGroup(undefined);
                setApiJumpEndpoint(null);
              }}
            />
          )}

          {/* ─── TAB 3: 1-YEAR ROADMAP WORKSPACE ─── */}
          {activeView === 'roadmap' && (
            <div className="py-5">
              <RoadmapView
                currentUsername={currentUsername}
                isAdmin={isAdmin}
                focusItemId={externalRoadmapFocusId}
                onClearFocusItem={() => setExternalRoadmapFocusId(null)}
                onNotify={handleNotify}
              />
            </div>
          )}
        </div>

        {/* Global Command Palette (Ctrl+K / Cmd+K) */}
        <DocsCommandPalette
          open={cmdOpen}
          onOpenChange={setCmdOpen}
          onJumpGuide={(sectionId) => jumpToGuideSection(sectionId)}
          onJumpEndpoint={(groupId, endpointKey) => jumpToApiDomain(groupId, endpointKey)}
          onJumpRoadmap={(itemId) => {
            setExternalRoadmapFocusId(itemId);
            setActiveView('roadmap');
            onChangeRoute?.('/roadmap');
          }}
        />
      </div>
    </Tooltip.Provider>
  );
};
