import React from 'react';
import {
  Clock,
  FolderKanban,
  FolderPlus,
  HardDrive,
  Layers,
  Loader2,
  PieChart,
  Star,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { formatBytes } from '../../utils/format';
import { DriveAccountSummary, DriveQuota, DriveViewMode } from './driveTypes';

interface DriveSidebarProps {
  accounts: DriveAccountSummary[];
  accountId: string;
  activeView: DriveViewMode;
  uploading: boolean;
  combinedQuota: DriveQuota | null;
  onSelectView: (view: DriveViewMode) => void;
  onSelectAccount: (acctId: string) => void;
  onTriggerUpload: () => void;
  onTriggerNewFolder: () => void;
  onOpenSettings: () => void;
}

const NAV_ITEMS: Array<{
  id: DriveViewMode;
  label: string;
  emoji: string;
  Icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  activeClass: string;
}> = [
  { id: 'my_drive', label: 'My Drive', emoji: '☁️', Icon: HardDrive, iconColor: 'text-sky-400', activeClass: 'bg-sky-500/12 border-sky-400/35 text-white shadow-[0_0_20px_-10px_rgba(56,189,248,0.65)]' },
  { id: 'recent', label: 'Recent', emoji: '🕒', Icon: Clock, iconColor: 'text-cyan-400', activeClass: 'bg-cyan-500/12 border-cyan-400/35 text-white shadow-[0_0_20px_-10px_rgba(34,211,238,0.6)]' },
  { id: 'starred', label: 'Starred', emoji: '⭐', Icon: Star, iconColor: 'text-amber-400', activeClass: 'bg-amber-500/12 border-amber-400/35 text-white shadow-[0_0_20px_-10px_rgba(251,191,36,0.55)]' },
  { id: 'shared_with_me', label: 'Shared with Me', emoji: '👥', Icon: Users, iconColor: 'text-indigo-400', activeClass: 'bg-indigo-500/12 border-indigo-400/35 text-white shadow-[0_0_20px_-10px_rgba(129,140,248,0.6)]' },
  { id: 'shared_drives', label: 'Shared Drives', emoji: '🗂️', Icon: FolderKanban, iconColor: 'text-blue-400', activeClass: 'bg-blue-500/12 border-blue-400/35 text-white shadow-[0_0_20px_-10px_rgba(96,165,250,0.6)]' },
  { id: 'trash', label: 'Trash', emoji: '🗑️', Icon: Trash2, iconColor: 'text-rose-400', activeClass: 'bg-rose-500/12 border-rose-400/35 text-white shadow-[0_0_20px_-10px_rgba(251,113,133,0.6)]' },
  { id: 'insights', label: 'Storage Insights', emoji: '📊', Icon: PieChart, iconColor: 'text-violet-400', activeClass: 'bg-violet-500/12 border-violet-400/35 text-white shadow-[0_0_20px_-10px_rgba(167,139,250,0.6)]' },
];

export const DriveSidebar: React.FC<DriveSidebarProps> = ({
  accounts,
  accountId,
  activeView,
  uploading,
  combinedQuota,
  onSelectView,
  onSelectAccount,
  onTriggerUpload,
  onTriggerNewFolder,
  onOpenSettings,
}) => {
  const isUnified = accountId === 'all';
  const activeAcct = accounts.find((a) => a.account_id === accountId);
  const displayQuota = isUnified ? combinedQuota : activeAcct?.quota || combinedQuota;
  const pct = Math.min(100, Math.max(0, Number(displayQuota?.percent_used || 0)));

  return (
    <aside className="hidden lg:flex lg:col-span-3 xl:col-span-2 dc-bento-card rounded-3xl p-3.5 flex-col gap-3.5 sticky top-20">
      {/* Primary Creation Actions */}
      <div className="space-y-2">
        <button
          type="button"
          disabled={uploading || isUnified || activeView === 'trash'}
          onClick={onTriggerUpload}
          title={isUnified ? 'Pick a specific account to upload' : 'Upload files to current folder'}
          className="btn-cinema w-full h-10 px-3.5 rounded-2xl inline-flex items-center justify-center gap-2 text-xs font-bold disabled:opacity-45"
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          <span>{uploading ? 'Uploading...' : 'Upload Files'}</span>
        </button>
        <button
          type="button"
          disabled={isUnified || activeView === 'trash'}
          onClick={onTriggerNewFolder}
          title={isUnified ? 'Pick a specific account to create a folder' : 'Create new folder (N)'}
          className="w-full h-9 px-3.5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 inline-flex items-center justify-center gap-2 text-xs font-semibold text-zinc-100 transition disabled:opacity-45"
        >
          <FolderPlus className="w-3.5 h-3.5 text-amber-400 dc-icon-pop" />
          <span>New Folder</span>
        </button>
      </div>

      {/* Core Google Drive Views */}
      <nav aria-label="Drive sections" className="pt-2 border-t border-white/[0.08] space-y-1">
        {NAV_ITEMS.map(({ id, label, emoji, Icon, iconColor, activeClass }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectView(id)}
              className={`group w-full px-3 py-2 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 border transition ${
                active
                  ? activeClass
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 dc-icon-pop ${iconColor}`} />
              <span className="truncate flex-1">{label}</span>
              <span className="text-[11px] opacity-85">{emoji}</span>
            </button>
          );
        })}
      </nav>

      {/* Multi-Account Switcher (with Unified All Accounts Superpower) */}
      <div className="pt-2 border-t border-white/[0.08] space-y-1">
        <div className="px-2 pb-1 flex items-center justify-between">
          <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">Google Accounts</p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-[10px] font-mono text-sky-400 hover:underline"
          >
            + Add Account
          </button>
        </div>

        {accounts.length > 1 && (
          <button
            type="button"
            onClick={() => onSelectAccount('all')}
            className={`group w-full px-3 py-2 rounded-xl text-left text-xs flex items-center gap-2 border transition ${
              isUnified
                ? 'bg-white/12 border-white/25 text-white font-bold'
                : 'border-transparent text-zinc-300 hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-violet-400 dc-icon-pop shrink-0" />
            <span className="truncate">✨ All Accounts ({accounts.length})</span>
          </button>
        )}

        {accounts.map((a) => {
          const active = accountId === a.account_id;
          return (
            <button
              key={a.account_id}
              type="button"
              onClick={() => onSelectAccount(a.account_id)}
              className={`w-full px-3 py-2 rounded-xl text-left text-xs border transition space-y-1 ${
                active
                  ? 'bg-white/[0.08] border-white/25 text-white font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <p className="truncate">{a.email || a.display_name}</p>
              {a.quota && a.quota.limit_bytes > 0 && (
                <div className="flex items-center gap-1.5">
                  <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        a.quota.percent_used >= 90 ? 'bg-rose-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${Math.min(100, a.quota.percent_used)}%` }}
                    />
                  </div>
                  <span className="text-[9px] font-mono text-zinc-500">{a.quota.percent_used}%</span>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Live Storage Quota Widget */}
      {displayQuota && displayQuota.limit_bytes > 0 && (
        <button
          type="button"
          onClick={() => onSelectView('insights')}
          className="mt-auto p-3 rounded-2xl bg-[#0d0f11]/90 border border-white/10 hover:border-white/25 text-left space-y-2 transition"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-zinc-200">
              💾 {isUnified ? 'Combined Storage' : 'Storage'}
            </span>
            <span className={`font-mono font-bold ${pct >= 90 ? 'text-rose-300' : 'text-sky-400'}`}>{pct.toFixed(0)}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full dc-progress-flow transition-all duration-500 ${
                pct >= 90
                  ? 'bg-gradient-to-r from-rose-500 via-orange-400 to-rose-500'
                  : 'bg-gradient-to-r from-sky-400 via-violet-400 to-cyan-400'
              }`}
              style={{ width: `${Math.max(3, pct)}%` }}
            />
          </div>
          <p className="text-[10px] font-mono text-zinc-400">
            {formatBytes(displayQuota.usage_bytes)} of {formatBytes(displayQuota.limit_bytes)} used
          </p>
        </button>
      )}
    </aside>
  );
};
