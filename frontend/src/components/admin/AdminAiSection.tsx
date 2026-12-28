import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import { useTransfersState } from '../../contexts/TransfersContext';
import { formatDisplayTitle, formatDuration } from '../../utils/format';

interface AiAccountItem {
  account_id: string;
  email: string;
  label: string;
  plan?: string;
  is_active: boolean;
  token_status: string;
  cached_compute_units: number | null;
  ineligible_gpus: string[];
  last_checked_at?: string;
}

interface AdminAiSectionProps {
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

const GPU_CHOICES: Array<{ id: string; label: string; desc: string }> = [
  { id: 'auto_best', label: '✨ Auto: Best Available (Recommended)', desc: 'A100 / L4 · max 1-step fallback to T4' },
  { id: 'H100', label: '🔥 H100', desc: '80 GB HBM3 · bf16 · fallback once to T4' },
  { id: 'G4', label: '⚡ G4', desc: 'RTX PRO 6000 · bf16 · fallback once to T4' },
  { id: 'A100', label: '🚀 A100', desc: '40 GB HBM2 · bf16 · fallback once to T4' },
  { id: 'L4', label: '💨 L4', desc: '24 GB · bf16 · fallback once to T4' },
  { id: 'T4', label: '💎 T4', desc: '16 GB · fp16 · no fallback' },
];

export const AdminAiSection: React.FC<AdminAiSectionProps> = ({ onNotify, onRequestConfirm }) => {
  const [cliStatus, setCliStatus] = useState<{
    colab_installed: boolean;
    colab_version: string;
    ffmpeg_installed: boolean;
    keyring_alt_installed: boolean;
    ready: boolean;
    circuit_breaker?: { open: boolean; remaining_seconds: number; reason: string };
  } | null>(null);
  const [accounts, setAccounts] = useState<AiAccountItem[]>([]);
  const [usage, setUsage] = useState<{
    total_jobs: number;
    done_jobs: number;
    failed_jobs: number;
    total_runtime_seconds: number;
    total_cu_estimated: number;
    status_filter: 'all' | 'done' | 'failed';
    page: number;
    limit: number;
    filtered_total: number;
    total_pages: number;
    by_gpu: Array<{ gpu_tier: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    recent_runs: Array<{
      job_id: string;
      timestamp: string;
      video_title: string;
      source_type: string;
      owner_username?: string;
      account_email: string;
      gpu_tier: string;
      engine: string;
      video_duration_seconds: number;
      runtime_seconds: number;
      cu_estimated: number;
      cue_count: number;
      status: string;
      error?: string;
    }>;
  } | null>(null);
  const [usageFilter, setUsageFilter] = useState<'all' | 'done' | 'failed'>('all');
  const [usagePage, setUsagePage] = useState<number>(1);
  const usageLimit = 10;
  const [livePage, setLivePage] = useState<number>(1);
  const [usageLoading, setUsageLoading] = useState<boolean>(false);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [retryingAllFailed, setRetryingAllFailed] = useState<boolean>(false);
  const [interruptedBatch, setInterruptedBatch] = useState<{
    count: number;
    items: Array<{ job_id: string; source_type: string; source_id: string; title: string }>;
  }>({ count: 0, items: [] });
  const [interruptedBusy, setInterruptedBusy] = useState<boolean>(false);
  const { colabTransfers, isLive: sseLive, notificationsVersion } = useTransfersState();

  const liveColabJobs = useMemo(
    () =>
      colabTransfers.filter((t) =>
        ['QUEUED', 'DOWNLOADING', 'PROCESSING', 'UPLOADING'].includes(String(t.status || '').toUpperCase())
      ),
    [colabTransfers]
  );
  const liveTotalPages = Math.max(1, Math.ceil(liveColabJobs.length / 10));
  const safeLivePage = Math.min(livePage, liveTotalPages);
  const pagedLiveColabJobs = useMemo(
    () => liveColabJobs.slice((safeLivePage - 1) * 10, safeLivePage * 10),
    [liveColabJobs, safeLivePage]
  );
  const prevLiveCountRef = useRef<number>(liveColabJobs.length);

  useEffect(() => {
    if (livePage > liveTotalPages) setLivePage(liveTotalPages);
  }, [livePage, liveTotalPages]);

  const [gpuPref, setGpuPref] = useState<string>('auto_best');
  const [autoFallback, setAutoFallback] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  // Guided 3-step OAuth modal state
  const [oauthOpen, setOauthOpen] = useState(false);
  const [oauthStep, setOauthStep] = useState<1 | 2 | 3>(1);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthSessionId, setOauthSessionId] = useState('');
  const [oauthUrl, setOauthUrl] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [oauthLabel, setOauthLabel] = useState('');
  const [oauthVerified, setOauthVerified] = useState<AiAccountItem | null>(null);

  const loadUsage = useCallback(
    async (filter = usageFilter, page = usagePage, limit = usageLimit, silent = false) => {
      if (!silent) setUsageLoading(true);
      try {
        const usageRes = await api.getAdminAiUsage({ status: filter, page, limit });
        setUsage(usageRes);
        if (usageRes.page !== page) {
          setUsagePage(usageRes.page);
        }
      } catch {
        // ignore transient refresh failure
      } finally {
        if (!silent) setUsageLoading(false);
      }
    },
    [usageFilter, usagePage, usageLimit]
  );

  const loadAccountsAndStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [st, data, interrupted] = await Promise.all([
        api.getAdminAiStatus().catch(() => null),
        api.getAdminAiAccounts(),
        api.getAdminInterruptedBatch().catch(() => ({ count: 0, items: [] })),
      ]);
      setCliStatus(st);
      setAccounts(data.accounts || []);
      setInterruptedBatch(interrupted || { count: 0, items: [] });
      setGpuPref(data.gpu_preference || 'auto_best');
      setAutoFallback(Boolean(data.auto_fallback));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load AI compute settings', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  const loadAll = useCallback(async () => {
    await Promise.all([
      loadAccountsAndStatus(),
      loadUsage(usageFilter, usagePage, usageLimit),
    ]);
  }, [loadAccountsAndStatus, loadUsage, usageFilter, usagePage, usageLimit]);

  useEffect(() => {
    loadAccountsAndStatus();
  }, [loadAccountsAndStatus]);

  // Re-fetch paginated usage whenever filter, page, or page size changes
  useEffect(() => {
    loadUsage(usageFilter, usagePage, usageLimit);
  }, [usageFilter, usagePage, usageLimit, loadUsage]);

  const prevNotifVersionRef = useRef<number>(notificationsVersion);

  // Real-time refresh when a Colab job returns to the server (only when notification increments or live count drops)
  useEffect(() => {
    const prevCount = prevLiveCountRef.current;
    prevLiveCountRef.current = liveColabJobs.length;
    const notifChanged = notificationsVersion !== prevNotifVersionRef.current;
    prevNotifVersionRef.current = notificationsVersion;
    if (notifChanged || liveColabJobs.length < prevCount) {
      loadUsage(usageFilter, usagePage, usageLimit, true);
    }
  }, [notificationsVersion, liveColabJobs.length, usageFilter, usagePage, usageLimit, loadUsage]);

  const handleCancelColabJob = async (jobId: string) => {
    if (!jobId) return;
    setCancellingJobId(jobId);
    try {
      await api.cancelSubtitleJob(jobId);
      onNotify('Colab subtitle job cancelled', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to cancel job', 'error');
    } finally {
      setCancellingJobId(null);
    }
  };

  const handleRetrySingleJob = async (jobId: string) => {
    if (!jobId) return;
    setRetryingJobId(jobId);
    try {
      const res = await api.retryAdminAiJob(jobId);
      if (res.status === 'already_queued') {
        onNotify('This video is already queued on Colab', 'info');
      } else {
        onNotify('Re-queued job on Colab GPU', 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Retry failed', 'error');
    } finally {
      setRetryingJobId(null);
    }
  };

  const handleRetryAllFailed = async () => {
    setRetryingAllFailed(true);
    try {
      const res = await api.retryAllFailedAiJobs();
      if (res.queued > 0) {
        onNotify(
          `Re-queued ${res.queued} failed job(s)${res.skipped_done > 0 ? ` (${res.skipped_done} already done)` : ''}`,
          'success'
        );
      } else if (res.skipped_done > 0) {
        onNotify(`All ${res.skipped_done} previously failed video(s) already have subtitles`, 'info');
      } else {
        onNotify('No retryable failed jobs found', 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Retry failed jobs error', 'error');
    } finally {
      setRetryingAllFailed(false);
    }
  };

  const handleResumeInterrupted = async () => {
    setInterruptedBusy(true);
    try {
      const res = await api.resumeAdminInterruptedBatch();
      setInterruptedBatch({ count: 0, items: [] });
      onNotify(
        res.resumed > 0
          ? `Resumed ${res.resumed} interrupted Colab job(s)${res.skipped_done > 0 ? ` (${res.skipped_done} already done)` : ''}`
          : 'Interrupted batch had no remaining videos to transcribe',
        res.resumed > 0 ? 'success' : 'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resume interrupted batch', 'error');
    } finally {
      setInterruptedBusy(false);
    }
  };

  const handleDiscardInterrupted = async () => {
    setInterruptedBusy(true);
    try {
      const res = await api.discardAdminInterruptedBatch();
      setInterruptedBatch({ count: 0, items: [] });
      onNotify(`Discarded ${res.discarded} interrupted queued job(s)`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to discard interrupted batch', 'error');
    } finally {
      setInterruptedBusy(false);
    }
  };

  const handleUpdateSettings = async (patch: {
    gpu_preference?: string;
    active_account_id?: string;
    auto_fallback?: boolean;
  }) => {
    setSavingSettings(true);
    try {
      const updated = await api.updateAdminAiSettings(patch);
      setAccounts(updated.accounts || []);
      setGpuPref(updated.gpu_preference || 'auto_best');
      setAutoFallback(Boolean(updated.auto_fallback));
      onNotify('AI compute settings updated', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRefreshAccount = async (accountId: string) => {
    setRefreshingId(accountId);
    try {
      await api.refreshAdminAiAccount(accountId);
      await loadAll();
      onNotify('Account balance & token verified', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Refresh failed', 'error');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDeleteAccount = async (acct: AiAccountItem) => {
    const ok = await onRequestConfirm({
      title: `Disconnect ${acct.email || acct.label}?`,
      message: 'This logs out the headless google-colab-cli profile and wipes its encrypted credentials from MongoDB.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    try {
      await api.deleteAdminAiAccount(acct.account_id);
      onNotify('Google AI account disconnected', 'success');
      loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to disconnect account', 'error');
    }
  };

  const handleStartOauth = async () => {
    setOauthBusy(true);
    try {
      const res = await api.startAdminAiOauth();
      setOauthSessionId(res.session_id);
      setOauthUrl(res.auth_url);
      setOauthStep(2);
      window.open(res.auth_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not start Google Colab OAuth', 'error');
    } finally {
      setOauthBusy(false);
    }
  };

  const handleCompleteOauth = async () => {
    if (!oauthCode.trim() || !oauthSessionId) return;
    setOauthBusy(true);
    try {
      const res = await api.completeAdminAiOauth({
        session_id: oauthSessionId,
        auth_code: oauthCode.trim(),
        label: oauthLabel.trim(),
      });
      setOauthVerified(res.account);
      setOauthStep(3);
      loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Authorization failed', 'error');
    } finally {
      setOauthBusy(false);
    }
  };

  const openConnectModal = () => {
    setOauthStep(1);
    setOauthSessionId('');
    setOauthUrl('');
    setOauthCode('');
    setOauthLabel('');
    setOauthVerified(null);
    setOauthOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* VPS Runtime Readiness Banner */}
      <div className="dc-bento-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
              cliStatus === null && loading
                ? 'bg-white/[0.06] border-white/15 text-violet-300'
                : cliStatus?.ready
                ? 'bg-violet-400/15 border-violet-400/35 text-violet-300'
                : 'bg-amber-400/15 border-amber-300/35 text-amber-300'
            }`}
          >
            {cliStatus === null && loading ? (
              <div className="dc-loader-orbital scale-75" />
            ) : cliStatus?.ready ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">
              {cliStatus === null && loading
                ? 'Checking Colab GPU Engine...'
                : cliStatus?.ready
                ? 'Headless Colab GPU Engine Ready'
                : 'Server Dependencies Needed'}
            </h2>
            <p className="text-xs font-mono text-zinc-400 mt-0.5 truncate">
              {cliStatus === null && loading
                ? 'Verifying colab CLI, ffmpeg & keyring runtime...'
                : `colab CLI: ${cliStatus?.colab_installed ? cliStatus.colab_version || 'OK' : 'Missing'} · ffmpeg: ${
                    cliStatus?.ffmpeg_installed ? 'OK' : 'Missing'
                  } · keyring: ${cliStatus?.keyring_alt_installed ? 'keyrings.alt' : 'Install keyrings.alt'}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openConnectModal}
          className="btn-cinema inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Connect Google AI Account</span>
        </button>
      </div>

      {/* Interrupted Colab Batch Recovery Banner */}
      {interruptedBatch.count > 0 && (
        <div className="rounded-2xl bg-violet-500/12 border border-violet-400/40 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-bold text-violet-100">
              Interrupted Colab Batch Detected ({interruptedBatch.count}{' '}
              {interruptedBatch.count === 1 ? 'video' : 'videos'})
            </p>
            <p className="text-[11px] font-mono text-zinc-300 truncate">
              Saved before last server restart:{' '}
              {interruptedBatch.items
                .slice(0, 3)
                .map((it) => formatDisplayTitle(it.title))
                .join(' · ')}
              {interruptedBatch.count > 3 ? ` +${interruptedBatch.count - 3} more` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={interruptedBusy}
              onClick={handleResumeInterrupted}
              className="btn-cinema inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold disabled:opacity-50"
            >
              {interruptedBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
              <span>Resume Batch</span>
            </button>
            <button
              type="button"
              disabled={interruptedBusy}
              onClick={handleDiscardInterrupted}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-zinc-300 transition disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Anti-Ban Circuit Breaker Cooldown Notice */}
      {cliStatus?.circuit_breaker?.open && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-100">
            <span className="font-bold">Anti-Ban Cooldown Active:</span> Provisioning paused for{' '}
            <span className="font-mono font-bold">
              {Math.ceil(cliStatus.circuit_breaker.remaining_seconds / 60)}m
            </span>{' '}
            after a Colab 503/403 response ({cliStatus.circuit_breaker.reason}).
          </div>
          <button
            type="button"
            onClick={async () => {
              await api.resetAdminAiCircuitBreaker().catch(() => {});
              loadAll();
              onNotify('Circuit breaker reset', 'info');
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 text-xs font-bold text-amber-100 shrink-0"
          >
            Reset Cooldown
          </button>
        </div>
      )}

      {/* Live Colab GPU Queue (strictly isolated in AI Compute; moves to Server Notifications on completion) */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500/25 via-fuchsia-500/20 to-sky-500/20 border border-violet-400/35 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4 text-violet-300" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <span className={liveColabJobs.length > 0 ? 'dc-flame' : ''}>🔥</span>
                  <span>Live Colab GPU Jobs</span>
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    liveColabJobs.length > 0
                      ? 'bg-gradient-to-r from-orange-500/25 to-violet-500/25 border-orange-400/45 text-orange-100 shadow-[0_0_16px_-6px_rgba(251,146,60,0.8)]'
                      : 'bg-white/[0.06] border-white/10 text-zinc-400'
                  }`}
                >
                  {liveColabJobs.length} active
                </span>
                {sseLive && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[9.5px] font-mono font-bold text-emerald-300">
                    <span className="dc-sonar-wrap w-2 h-2">
                      <span className="dc-sonar-ring bg-emerald-400/80" />
                      <span className="relative w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    </span>
                    <span>LIVE</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Jobs stay exclusively here while running on Colab and move to{' '}
                <span className="inline-flex items-center gap-1 text-zinc-200 font-medium">
                  <Bell className="w-3 h-3 text-violet-300 inline" />
                  Server Notifications
                </span>{' '}
                the moment they return to the server.
              </p>
            </div>
          </div>
          {liveColabJobs.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await api.clearStaleAiJobs();
                  if (res.cleared > 0) {
                    onNotify(`Cleared ${res.cleared} stale Colab job(s)`, 'success');
                  } else {
                    onNotify('All shown Colab jobs are actively running', 'info');
                  }
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to clear stale jobs', 'error');
                }
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-zinc-300 transition shrink-0"
              title="Remove stuck Colab jobs left over from a previous server restart"
            >
              Clear Stuck
            </button>
          )}
        </div>

        {liveColabJobs.length === 0 ? (
          <div className="rounded-xl bg-[#0d0f12]/70 border border-white/[0.07] px-4 py-3 text-xs font-mono text-zinc-400 flex items-center justify-between gap-2">
            <span>No active Colab GPU jobs right now.</span>
            <span className="text-[10px] text-zinc-500">Auto-updates in real time</span>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pagedLiveColabJobs.map((job) => {
                const jid = job.job_id || job.video_id || job.id || '';
                const pct = Math.min(100, Math.max(0, Number(job.percentage || 0)));
                const cleanTitle = formatDisplayTitle((job.title || jid).replace(/^Subtitles:\s*/i, ''));
                return (
                  <div
                    key={jid}
                    className="p-3.5 rounded-xl bg-violet-500/[0.07] border border-violet-400/30 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Loader2 className="w-3.5 h-3.5 text-violet-300 animate-spin shrink-0" />
                          <p className="text-xs font-bold text-white truncate">{cleanTitle}</p>
                          {job.is_hidden && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-mono font-bold text-violet-200 shrink-0">
                              <Lock className="w-2.5 h-2.5" />
                              <span>VAULT</span>
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-zinc-300 truncate mt-1">
                          {job.stage || job.status}
                        </p>
                      </div>
                      <span className="text-xs font-mono font-bold text-violet-200 shrink-0">
                        {pct.toFixed(0)}%
                      </span>
                    </div>

                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-400 via-fuchsia-400 to-sky-400 dc-progress-flow transition-all duration-300"
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {job.gpu_tier && (
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/35 text-violet-200 font-bold">
                            {job.gpu_tier}
                          </span>
                        )}
                        {job.source_type && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-sky-200 uppercase">
                            {job.source_type}
                          </span>
                        )}
                        {job.owner_username && <span>@{job.owner_username}</span>}
                      </div>
                      <button
                        type="button"
                        disabled={cancellingJobId === jid}
                        onClick={() => handleCancelColabJob(jid)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 font-semibold transition disabled:opacity-50"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>{cancellingJobId === jid ? 'Stopping...' : 'Cancel'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {liveColabJobs.length > 10 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
                <span className="text-[11px] font-mono text-zinc-400">
                  Showing {(safeLivePage - 1) * 10 + 1}–{Math.min(safeLivePage * 10, liveColabJobs.length)} of{' '}
                  {liveColabJobs.length} live jobs
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeLivePage <= 1}
                    onClick={() => setLivePage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="px-2 py-1 rounded-lg bg-[#0d0f12] border border-white/10 text-[11px] font-mono text-zinc-200">
                    Page {safeLivePage} / {liveTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeLivePage >= liveTotalPages}
                    onClick={() => setLivePage((p) => Math.min(liveTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* GPU Selector & Auto-Fallback Control Card */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-violet-300" />
              <span>Colab GPU Tier &amp; Fallback Ladder</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Anti-ban guarded: strictly 1 active session at a time, zero silent CLI retries, max 1-step fallback to T4, and 10-min cooldown on 503/403 blocks.
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#090a0b] border border-white/10 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoFallback}
              disabled={savingSettings}
              onChange={(e) => handleUpdateSettings({ auto_fallback: e.target.checked })}
              className="accent-green-400 w-4 h-4"
            />
            <span className="text-xs font-semibold text-zinc-200">Account Auto-Fallback</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {GPU_CHOICES.map((g) => {
            const active = gpuPref === g.id;
            return (
              <button
                key={g.id}
                type="button"
                disabled={savingSettings}
                onClick={() => handleUpdateSettings({ gpu_preference: g.id })}
                className={`p-3.5 rounded-xl border text-left transition ${
                  active
                    ? 'bg-violet-400/15 border-violet-400/45 text-white'
                    : 'bg-[#090a0b]/70 border-white/10 text-zinc-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    {g.id === 'auto_best' ? (
                      <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                    ) : (
                      <Zap className="w-3.5 h-3.5 text-violet-300" />
                    )}
                    <span>{g.label}</span>
                  </span>
                  {active && <Check className="w-4 h-4 text-violet-300 shrink-0" />}
                </div>
                <p className="text-[11px] font-mono text-zinc-400 mt-1">{g.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Connected Google AI Accounts */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Connected Google AI Accounts</h3>
            <p className="text-xs text-zinc-400">
              Isolated from Google Drive storage accounts. Encrypted keyrings persist in MongoDB across server rebuilds.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300"
            title="Reload accounts"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-violet-300' : ''}`} />
          </button>
        </div>

        {loading && accounts.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-violet-300" />
            <span>Loading connected accounts...</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center space-y-3">
            <KeyRound className="w-7 h-7 mx-auto text-violet-300" />
            <p className="text-sm font-semibold text-white">No Google AI Accounts Linked</p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Link a Google Colab account once from this browser—no SSH required—to unlock GPU-accelerated OpenAI Whisper Large V3 subtitles.
            </p>
            <button type="button" onClick={openConnectModal} className="btn-cinema px-5 py-2 rounded-xl text-xs font-bold">
              Connect Google AI Account
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {accounts.map((acct) => {
              const healthy = acct.token_status !== 'reauth_required';
              return (
                <div
                  key={acct.account_id}
                  className={`rounded-2xl p-4 border space-y-3 transition ${
                    acct.is_active
                      ? 'bg-violet-300/[0.07] border-violet-400/40'
                      : 'bg-[#090a0b]/80 border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-bold text-white truncate">{acct.email || acct.label}</p>
                        {acct.is_active && (
                          <span className="px-2 py-0.5 rounded-full bg-violet-400/20 border border-violet-400/40 text-[10px] font-bold text-violet-200">
                            Active for AI Generation
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        {acct.label}
                        {acct.plan ? ` · ${acct.plan}` : ''}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 border ${
                        healthy
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                      }`}
                    >
                      {healthy ? 'Connected' : 'Re-auth Required'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/40 border border-white/[0.07] text-xs">
                    <span className="text-zinc-400">Compute Units</span>
                    <span className="font-mono font-bold text-violet-200">
                      {acct.cached_compute_units !== null && acct.cached_compute_units !== undefined
                        ? `${acct.cached_compute_units} CU`
                        : 'Click Refresh'}
                    </span>
                  </div>

                  {acct.ineligible_gpus && acct.ineligible_gpus.length > 0 && (
                    <p className="text-[10px] font-mono text-zinc-500">
                      Auto-skipped tiers: {acct.ineligible_gpus.join(', ')}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!acct.is_active && (
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => handleUpdateSettings({ active_account_id: acct.account_id })}
                        className="px-3 py-1.5 rounded-xl bg-violet-400/15 hover:bg-violet-300/25 border border-violet-400/35 text-xs font-bold text-violet-200 transition"
                      >
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={refreshingId === acct.account_id}
                      onClick={() => handleRefreshAccount(acct.account_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 transition"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === acct.account_id ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAccount(acct)}
                      className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-xs font-semibold text-rose-300 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Compute Unit Usage Breakdown & Paginated Job History */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500/25 via-sky-500/20 to-cyan-500/20 border border-violet-400/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-violet-300" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">Compute Unit Usage &amp; Colab History</h3>
              <p className="text-[11px] text-zinc-400">
                Tracks where your Colab GPU time &amp; estimated compute units went across done and failed jobs.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-violet-500/15 border border-violet-400/35 text-[11px] font-mono font-bold text-violet-200">
              {usage ? `${usage.total_cu_estimated.toFixed(3)} CU est.` : '0.000 CU'}
            </span>
            <button
              type="button"
              onClick={() => loadUsage(usageFilter, usagePage, usageLimit)}
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300"
              title="Refresh usage history"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${usageLoading ? 'animate-spin text-violet-300' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Total Jobs</p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="font-display text-xl font-bold text-white">{usage?.total_jobs ?? 0}</p>
              <span className="text-[10px] font-mono text-emerald-300">{usage?.done_jobs ?? 0} done</span>
              <span className="text-[10px] font-mono text-rose-300">{usage?.failed_jobs ?? 0} failed</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Active GPU Time</p>
            <p className="font-display text-xl font-bold text-sky-300 mt-1">
              {formatDuration(usage?.total_runtime_seconds || 0) || '0:00'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Est. Compute Units</p>
            <p className="font-display text-xl font-bold text-violet-300 mt-1">
              {(usage?.total_cu_estimated ?? 0).toFixed(3)} CU
            </p>
          </div>
        </div>

        {usage && usage.by_gpu.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {usage.by_gpu.map((g) => (
              <span
                key={g.gpu_tier}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/15 text-[11px] font-mono text-zinc-200"
              >
                <Zap className="w-3 h-3 text-amber-400" />
                <span className="font-bold text-white">{g.gpu_tier}</span>
                <span>· {g.jobs} {g.jobs === 1 ? 'job' : 'jobs'}</span>
                <span>· {formatDuration(g.runtime_seconds) || '0:00'}</span>
                <span className="text-violet-300 font-bold">· {g.cu_estimated.toFixed(3)} CU</span>
              </span>
            ))}
          </div>
        )}

        {/* Filter Bar (All / Success / Failed) — strictly max 10 per page */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-[#0d0f12] border border-white/10">
            {(
              [
                { id: 'all', label: 'All', count: usage?.total_jobs ?? 0, activeCls: 'bg-white/15 text-white border-white/25' },
                { id: 'done', label: 'Success', count: usage?.done_jobs ?? 0, activeCls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' },
                { id: 'failed', label: 'Failed', count: usage?.failed_jobs ?? 0, activeCls: 'bg-rose-500/20 text-rose-200 border-rose-400/40' },
              ] as const
            ).map((opt) => {
              const active = usageFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setUsageFilter(opt.id);
                    setUsagePage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    active ? opt.activeCls : 'border-transparent text-zinc-400 hover:text-white'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="px-1.5 py-0.2 rounded-md bg-black/30 text-[10px] font-mono">
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {(usage?.failed_jobs ?? 0) > 0 && (
              <button
                type="button"
                disabled={retryingAllFailed}
                onClick={handleRetryAllFailed}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-semibold text-rose-200 transition disabled:opacity-50"
              >
                {retryingAllFailed ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCw className="w-3.5 h-3.5" />
                )}
                <span>{retryingAllFailed ? 'Re-queuing...' : 'Retry All Failed'}</span>
              </button>
            )}
            <span className="text-[11px] font-mono text-zinc-500">10 jobs per page</span>
          </div>
        </div>

        {usageLoading && !usage ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-violet-300" />
            <span>Loading Colab job history...</span>
          </div>
        ) : !usage || usage.recent_runs.length === 0 ? (
          <p className="text-xs font-mono text-zinc-400 py-3">
            {usageFilter === 'done'
              ? 'No completed Colab jobs match this filter yet.'
              : usageFilter === 'failed'
              ? 'No failed or cancelled Colab jobs found.'
              : 'No GPU subtitle runs logged yet. New runs will automatically record GPU tier, duration, and CU cost here.'}
          </p>
        ) : (
          <div className="space-y-2">
            {usage.recent_runs.map((r) => (
              <div
                key={`${r.job_id}-${r.timestamp}`}
                className="p-3 rounded-xl bg-[#0d0f12]/90 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white truncate">{formatDisplayTitle(r.video_title)}</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-violet-200 font-bold">
                      {r.gpu_tier}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-400/30 text-sky-200 uppercase">
                      {r.source_type}
                    </span>
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      <Clock className="w-2.5 h-2.5 text-cyan-400" />
                      {Math.round(r.runtime_seconds)}s GPU
                    </span>
                    {r.cue_count > 0 && <span className="text-zinc-400">· {r.cue_count} cues</span>}
                    {r.account_email && <span className="text-zinc-500 truncate">· {r.account_email}</span>}
                  </div>
                  {r.error && r.status !== 'COMPLETED' && (
                    <p className="mt-1.5 text-[11px] text-rose-300/90 bg-rose-500/10 border border-rose-400/20 rounded-lg px-2.5 py-1 break-words">
                      {r.error}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                  <span className="font-bold text-violet-300">{Number(r.cu_estimated || 0).toFixed(3)} CU</span>
                  {r.status !== 'COMPLETED' && (
                    <button
                      type="button"
                      disabled={retryingJobId === r.job_id}
                      onClick={() => handleRetrySingleJob(r.job_id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-[10px] font-bold text-violet-200 transition disabled:opacity-50"
                      title="Re-queue this video on Colab GPU"
                    >
                      {retryingJobId === r.job_id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCw className="w-3 h-3" />
                      )}
                      <span>Retry</span>
                    </button>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                      r.status === 'COMPLETED'
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : r.status === 'CANCELLED'
                        ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                        : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                    }`}
                  >
                    {r.status === 'COMPLETED' ? 'DONE' : r.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination Controls */}
        {usage && usage.filtered_total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10 text-xs">
            <span className="text-[11px] font-mono text-zinc-400">
              Showing {(usage.page - 1) * usage.limit + 1}–
              {Math.min(usage.page * usage.limit, usage.filtered_total)} of {usage.filtered_total}{' '}
              {usageFilter === 'all' ? 'jobs' : `${usageFilter} jobs`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={usage.page <= 1 || usageLoading}
                onClick={() => setUsagePage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="px-2.5 py-1.5 rounded-lg bg-[#0d0f12] border border-white/10 text-[11px] font-mono text-zinc-200">
                Page {usage.page} / {usage.total_pages}
              </span>
              <button
                type="button"
                disabled={usage.page >= usage.total_pages || usageLoading}
                onClick={() => setUsagePage((p) => Math.min(usage.total_pages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Guided 3-Step Headless OAuth Modal */}
      {oauthOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !oauthBusy) setOauthOpen(false);
          }}
        >
          <div className="dc-modal-panel w-full max-w-md rounded-3xl bg-[#121416] border border-violet-400/30 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-violet-300">
                  Step {oauthStep} of 3
                </p>
                <h3 className="text-base font-bold text-white mt-0.5">Connect Google AI Account</h3>
              </div>
              <button
                type="button"
                onClick={() => setOauthOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {oauthStep === 1 && (
              <div className="space-y-4">
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Lumio will launch an isolated headless <code className="text-violet-300">google-colab-cli</code> OAuth session. Sign in with the Google account that holds your Colab Pro / Pro+ compute units.
                </p>
                <button
                  type="button"
                  disabled={oauthBusy}
                  onClick={handleStartOauth}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {oauthBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
                  <span>{oauthBusy ? 'Generating Google Sign-In URL...' : 'Generate & Open Google Sign-In URL'}</span>
                </button>
              </div>
            )}

            {oauthStep === 2 && (
              <div className="space-y-3.5">
                <div className="p-3 rounded-xl bg-[#090a0b] border border-white/10 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-zinc-400 truncate">{oauthUrl}</span>
                  <a
                    href={oauthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-400/15 text-violet-200 text-[11px] font-bold shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open</span>
                  </a>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-200">Authorization Code</label>
                  <input
                    autoFocus
                    type="text"
                    value={oauthCode}
                    onChange={(e) => setOauthCode(e.target.value)}
                    placeholder="Paste code from Google sign-in page..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0b] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-violet-400/60"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-200">Account Label (Optional)</label>
                  <input
                    type="text"
                    value={oauthLabel}
                    onChange={(e) => setOauthLabel(e.target.value)}
                    placeholder="e.g. Personal Pro+ Account"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0b] border border-white/15 text-xs text-white focus:outline-none focus:border-violet-400/60"
                  />
                </div>
                <button
                  type="button"
                  disabled={oauthBusy || !oauthCode.trim()}
                  onClick={handleCompleteOauth}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {oauthBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{oauthBusy ? 'Verifying & Encrypting Credentials...' : 'Verify & Save Account'}</span>
                </button>
              </div>
            )}

            {oauthStep === 3 && oauthVerified && (
              <div className="space-y-4 text-center">
                <CheckCircle2 className="w-10 h-10 mx-auto text-violet-300" />
                <div>
                  <p className="text-sm font-bold text-white">{oauthVerified.email || oauthVerified.label}</p>
                  <p className="text-xs font-mono text-violet-300 mt-1">
                    {oauthVerified.cached_compute_units != null
                      ? `${oauthVerified.cached_compute_units} Compute Units available`
                      : 'Verified & encrypted in MongoDB'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOauthOpen(false)}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
