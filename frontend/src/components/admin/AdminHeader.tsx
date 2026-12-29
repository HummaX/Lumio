import React, { useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { ArrowLeft, BookOpen, Moon, RefreshCw, Shield, Sun } from 'lucide-react';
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
    <header className="sticky top-0 z-40 dc-docs-topbar">
      <div className="max-w-[1520px] mx-auto px-3 sm:px-6 lg:px-8 h-14 flex flex-nowrap items-center justify-between gap-2">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackToCinema();
          }}
          className="group flex items-center gap-2.5 focus:outline-none min-w-0"
        >
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#f06a6a] to-[#d94862] flex items-center justify-center shadow-sm shrink-0">
            <BrandLogo className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="dc-docs-heading text-[15px] font-bold tracking-tight text-white truncate">
              Lumio
            </span>
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#f06a6a]/14 text-[#f06a6a] border border-[#f06a6a]/30 shrink-0">
              <Shield className="w-3 h-3" />
              <span>Admin</span>
            </span>
            <span className="hidden lg:inline text-xs text-zinc-500 pl-1">
              Control Plane &amp; Live Telemetry
            </span>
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
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold dc-docs-panel hover:opacity-90 text-zinc-200 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">App</span>
          </a>

          {onNavigateDocs && (
            <Tooltip.Root>
              <Tooltip.Trigger asChild>
                <a
                  href="/docs"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateDocs();
                  }}
                  aria-label="Open Docs and API Workbench"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold dc-docs-panel hover:border-[#2dd4bf]/45 text-zinc-200 transition"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[#2dd4bf]" />
                  <span className="hidden sm:inline">Docs &amp; API</span>
                </a>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content
                  sideOffset={6}
                  className="z-50 px-2.5 py-1.5 rounded-lg bg-[#181c24] border border-white/15 text-[11px] font-mono text-zinc-200 shadow-xl"
                >
                  Open Blueprint, API Workbench &amp; Roadmap
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          )}

          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button
                type="button"
                onClick={handleSync}
                aria-label="Sync telemetry"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-[#f06a6a]/14 hover:bg-[#f06a6a]/22 text-[#f06a6a] border border-[#f06a6a]/35 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncSpin ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Sync</span>
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                sideOffset={6}
                className="z-50 px-2.5 py-1.5 rounded-lg bg-[#181c24] border border-white/15 text-[11px] font-mono text-zinc-200 shadow-xl"
              >
                Refresh system health, VPN, storage &amp; analytics
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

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
    </header>
  );
};
