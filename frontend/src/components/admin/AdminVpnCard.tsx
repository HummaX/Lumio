import React, { useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, RefreshCw, Shield, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { VpnStatus, WireguardStatus } from '../../types';
import { formatBytes, formatUptime } from '../../utils/format';
import { formatBps } from './adminFormat';

interface AdminVpnCardProps {
  vpn: VpnStatus | null;
  wireguard: WireguardStatus | null;
  onRefreshVpn: (force?: boolean) => Promise<void>;
  onRefreshWireguard: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminVpnCard: React.FC<AdminVpnCardProps> = ({
  vpn,
  wireguard,
  onRefreshVpn,
  onRefreshWireguard,
  onNotify,
}) => {
  const [uploadingWg, setUploadingWg] = useState(false);
  const wgInputRef = useRef<HTMLInputElement>(null);

  return (
    <section id="vpn" className="dc-docs-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="dc-docs-heading text-sm font-bold text-white truncate">
                  WireGuard VPN Tunnel
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border shrink-0 ${
                    vpn?.connected
                      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-400'
                      : 'dc-docs-panel text-zinc-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      vpn?.connected ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                  <span>{vpn?.connected ? 'Connected' : 'Inactive'}</span>
                </span>
              </div>
              <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                {vpn?.connected
                  ? `Protected · ${formatUptime(vpn.connected_seconds)}`
                  : 'Upload a .conf profile to enable torrent killswitch'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onRefreshVpn(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Check</span>
          </button>
        </div>

        {/* 4-Cell Tunnel Telemetry Grid */}
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="p-3 rounded-xl dc-docs-panel">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Provider</p>
            <p className="font-mono font-semibold text-white truncate mt-0.5">{vpn?.vpn_name || '--'}</p>
          </div>
          <div className="p-3 rounded-xl dc-docs-panel">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Region</p>
            <p className="font-mono font-semibold text-white truncate mt-0.5">
              {[vpn?.city, vpn?.country].filter(Boolean).join(', ') || '--'}
            </p>
          </div>
          <div className="p-3 rounded-xl dc-docs-panel">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Egress IP</p>
            <p className="font-mono font-semibold text-[#2dd4bf] truncate mt-0.5">{vpn?.ip || '--'}</p>
          </div>
          <div className="p-3 rounded-xl dc-docs-panel">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Download Engine</p>
            <p
              className={`font-mono font-semibold mt-0.5 ${
                vpn?.engines?.torrent_engine ? 'text-emerald-400' : 'text-zinc-500'
              }`}
            >
              {vpn?.engines?.torrent_engine ? 'Online' : 'Offline'}
            </p>
          </div>
        </div>

        {/* VPN Traffic Meter */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono uppercase text-zinc-500">
            <span>VPN Data Used</span>
            <span className="truncate">
              {vpn?.traffic?.interface ? `${vpn.traffic.interface} · ` : ''}
              {vpn?.traffic?.session_total_bytes &&
              vpn.traffic.session_total_bytes !== vpn.traffic.total_bytes
                ? `Session ${formatBytes(vpn.traffic.session_total_bytes)}`
                : vpn?.traffic?.source === 'stored'
                ? 'Saved Total'
                : 'Lifetime'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 rounded-xl dc-docs-panel">
              <p className="text-[10px] font-mono uppercase text-zinc-500">Total</p>
              <p className="font-mono font-bold text-white truncate mt-0.5">
                {formatBytes(vpn?.traffic?.total_bytes)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/30">
              <p className="text-[10px] font-mono uppercase text-emerald-400 inline-flex items-center gap-0.5">
                <ArrowDownLeft className="w-3 h-3" />
                <span>Inbound</span>
              </p>
              <p className="font-mono font-bold text-emerald-400 truncate mt-0.5">
                {formatBytes(vpn?.traffic?.rx_bytes)}
              </p>
              {Number(vpn?.traffic?.rx_rate_bps || 0) > 0 && (
                <p className="text-[10px] font-mono text-emerald-400 truncate">
                  {formatBps(vpn?.traffic?.rx_rate_bps)}
                </p>
              )}
            </div>
            <div className="p-2.5 rounded-xl dc-docs-panel">
              <p className="text-[10px] font-mono uppercase text-zinc-400 inline-flex items-center gap-0.5">
                <ArrowUpRight className="w-3 h-3" />
                <span>Outbound</span>
              </p>
              <p className="font-mono font-bold text-white truncate mt-0.5">
                {formatBytes(vpn?.traffic?.tx_bytes)}
              </p>
              {Number(vpn?.traffic?.tx_rate_bps || 0) > 0 && (
                <p className="text-[10px] font-mono text-zinc-400 truncate">
                  {formatBps(vpn?.traffic?.tx_rate_bps)}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* WireGuard Profile Upload Box */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl dc-docs-panel">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-white">WireGuard Profile (wg0.conf)</p>
          <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
            {wireguard?.configured
              ? `Active (${wireguard.original_endpoint || wireguard.endpoint || wireguard.vpn_name || 'ready'})`
              : wireguard?.message || 'No profile uploaded yet'}
          </p>
        </div>
        <input
          ref={wgInputRef}
          type="file"
          accept=".conf,.wireguard,.txt"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setUploadingWg(true);
            try {
              const res = await api.uploadWireguardConfig(file);
              onNotify(res.message || 'WireGuard profile updated', 'success');
              await Promise.all([onRefreshWireguard(), onRefreshVpn(true)]);
            } catch (err: unknown) {
              onNotify(err instanceof Error ? err.message : 'WireGuard upload failed', 'error');
            } finally {
              setUploadingWg(false);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          disabled={uploadingWg}
          onClick={() => wgInputRef.current?.click()}
          className="dc-docs-cta inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition disabled:opacity-60 shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{uploadingWg ? 'Uploading...' : 'Upload .conf'}</span>
        </button>
      </div>
    </section>
  );
};
