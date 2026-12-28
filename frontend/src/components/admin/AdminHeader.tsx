import React, { useState } from 'react';
import { ArrowLeft, BookOpen, Moon, RefreshCw, Sun } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { Theme } from '../../hooks/useTheme';

interface AdminHeaderProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNavigateDocs?: () => void;
  onRefresh: () => void;
}

export const AdminHeader: React.FC<AdminHeaderProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onNavigateDocs,
  onRefresh,
}) => {
  const [syncSpin, setSyncSpin] = useState(false);

  const handleSync = () => {
    setSyncSpin(true);
    onRefresh();
    window.setTimeout(() => setSyncSpin(false), 700);
  };

  return (
  <header className="sticky top-0 z-40 dc-topbar">
    <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-16 flex flex-nowrap items-center justify-between gap-2">
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onBackToCinema();
        }}
        className="group flex items-center gap-3 focus:outline-none min-w-0"
      >
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/25 via-sky-500/20 to-amber-500/15 border border-white/25 shadow-[0_0_18px_-6px_rgba(139,92,246,0.55)] flex items-center justify-center shrink-0">
          <BrandLogo className="w-5 h-5 dc-icon-pop" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              Lumio
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-gradient-to-r from-violet-500/20 via-sky-500/20 to-amber-500/15 text-sky-300 border border-sky-400/30 font-mono shrink-0">
              <span>⚡</span>
              <span>Admin</span>
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 hidden sm:block">System Control, Access &amp; Live Telemetry</p>
        </div>
      </a>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackToCinema();
          }}
          aria-label="Back to App"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/10 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Back to App</span>
        </a>
        {onNavigateDocs && (
          <a
            href="/docs"
            onClick={(e) => {
              e.preventDefault();
              onNavigateDocs();
            }}
            aria-label="Open Docs and API Reference"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/30 transition"
          >
            <BookOpen className="w-3.5 h-3.5 text-violet-300" />
            <span className="hidden sm:inline">Docs &amp; API</span>
          </a>
        )}
        <button
          type="button"
          onClick={handleSync}
          aria-label="Sync telemetry"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-100 border border-sky-400/30 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-sky-300 ${syncSpin ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Sync</span>
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 transition"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-500" />}
          <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </div>
  </header>
  );
};
