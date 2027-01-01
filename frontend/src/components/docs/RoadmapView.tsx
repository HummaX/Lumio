import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Flame,
  GitBranch,
  Kanban,
  Layers,
  List as ListIcon,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Send,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { UserAvatar } from '../UserAvatar';
import {
  MONTH_LABELS,
  ROADMAP_TRACKS,
  RoadmapComment,
  RoadmapCommentTag,
  RoadmapItem,
  RoadmapPriority,
  RoadmapQuarter,
  RoadmapServerState,
  RoadmapStatus,
  RoadmapType,
  SEEDED_ROADMAP_ITEMS,
} from './roadmapData';

interface RoadmapViewProps {
  currentUsername: string;
  isAdmin: boolean;
  focusItemId?: string | null;
  onClearFocusItem?: () => void;
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type WorkspaceViewMode = 'list' | 'board' | 'timeline';
type ListGroupBy = 'month' | 'quarter' | 'track';
type QuickScope = 'all' | 'in_progress' | 'shipped' | 'voted' | 'discussed';

const STATUS_META: Record<
  RoadmapStatus,
  { label: string; dot: string; pill: string; bar: string }
> = {
  planned: {
    label: 'Planned',
    dot: 'bg-indigo-400',
    pill: 'bg-indigo-500/12 text-indigo-400 border-indigo-400/25',
    bar: 'bg-indigo-500/18 border-indigo-400/40 text-indigo-200',
  },
  in_progress: {
    label: 'In Progress',
    dot: 'bg-sky-400',
    pill: 'bg-sky-500/12 text-sky-400 border-sky-400/30',
    bar: 'bg-sky-500/18 border-sky-400/45 text-sky-200',
  },
  under_review: {
    label: 'Under Review',
    dot: 'bg-amber-400',
    pill: 'bg-amber-500/12 text-amber-400 border-amber-400/30',
    bar: 'bg-amber-500/18 border-amber-400/45 text-amber-200',
  },
  shipped: {
    label: 'Completed',
    dot: 'bg-emerald-400',
    pill: 'bg-emerald-500/12 text-emerald-400 border-emerald-400/30',
    bar: 'bg-emerald-500/18 border-emerald-400/45 text-emerald-200',
  },
  deferred: {
    label: 'Backlog',
    dot: 'bg-zinc-400',
    pill: 'bg-zinc-500/12 text-zinc-400 border-zinc-400/25',
    bar: 'bg-zinc-500/18 border-zinc-400/35 text-zinc-300',
  },
};

const PRIORITY_META: Record<RoadmapPriority, { label: string; pill: string }> = {
  P0: { label: 'High · P0', pill: 'bg-[#f06a6a]/15 text-[#f06a6a] border-[#f06a6a]/30' },
  P1: { label: 'Med · P1', pill: 'bg-amber-500/12 text-amber-400 border-amber-400/30' },
  P2: { label: 'Low · P2', pill: 'bg-teal-500/12 text-teal-400 border-teal-400/30' },
  Research: { label: 'Research', pill: 'bg-purple-500/12 text-purple-400 border-purple-400/30' },
};

const TYPE_LABEL: Record<RoadmapType, string> = {
  feature: 'Feature',
  upgrade: 'Upgrade',
  migration: 'Migration',
};

const TRACK_DOT_COLOR: Record<string, string> = {
  'Streaming & Playback': '#38bdf8',
  'AI & Subtitles': '#a78bfa',
  'Google Drive Studio': '#34d399',
  'Android App & Browser': '#f06a6a',
  'Web Atelier & Discovery': '#fbbf24',
  'Security, Privacy & Vault': '#fb7185',
  'Infra & Migrations': '#2dd4bf',
  'Developer & Ecosystem': '#818cf8',
};

const COMMENT_TAG_META: Record<RoadmapCommentTag, { label: string; cls: string }> = {
  note: { label: 'Note', cls: 'bg-zinc-500/15 text-zinc-300 border-zinc-400/25' },
  idea: { label: 'Idea', cls: 'bg-purple-500/15 text-purple-300 border-purple-400/30' },
  priority: { label: 'Priority', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/30' },
  question: { label: 'Question', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/30' },
  blocker: { label: 'Blocker', cls: 'bg-rose-500/15 text-rose-300 border-rose-400/30' },
};

const BOARD_COLUMNS: RoadmapStatus[] = ['planned', 'in_progress', 'under_review', 'shipped', 'deferred'];

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export const RoadmapView: React.FC<RoadmapViewProps> = ({
  currentUsername,
  isAdmin,
  focusItemId,
  onClearFocusItem,
  onNotify,
}) => {
  const [serverState, setServerState] = useState<RoadmapServerState>({
    custom_items: [],
    overrides: {},
    votes: {},
    comments_by_item: {},
    total_comments: 0,
  });
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('list');
  const [groupBy, setGroupBy] = useState<ListGroupBy>('month');
  const [quickScope, setQuickScope] = useState<QuickScope>('all');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [quarterFilter, setQuarterFilter] = useState<'ALL' | RoadmapQuarter>('ALL');
  const [trackFilter, setTrackFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | RoadmapType>('ALL');
  const [sortBy, setSortBy] = useState<'timeline' | 'votes' | 'comments'>('timeline');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Comment composer state
  const [draftBody, setDraftBody] = useState<Record<string, string>>({});
  const [draftTag, setDraftTag] = useState<Record<string, RoadmapCommentTag>>({});
  const [postingId, setPostingId] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  // Admin "+ Add Task" modal state
  const [addOpen, setAddOpen] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newQuarter, setNewQuarter] = useState<RoadmapQuarter>('Q1');
  const [newMonth, setNewMonth] = useState<number>(1);
  const [newTrack, setNewTrack] = useState<string>(ROADMAP_TRACKS[0]);
  const [newType, setNewType] = useState<RoadmapType>('feature');
  const [newPriority, setNewPriority] = useState<RoadmapPriority>('P1');
  const [newStatus, setNewStatus] = useState<RoadmapStatus>('planned');
  const [newSummary, setNewSummary] = useState('');
  const [newDeliverables, setNewDeliverables] = useState('');

  const loadState = useCallback(async () => {
    try {
      const res = await api.getRoadmapState();
      setServerState({
        custom_items: (res.custom_items || []) as RoadmapItem[],
        overrides: (res.overrides || {}) as Record<string, Partial<RoadmapItem>>,
        votes: res.votes || {},
        comments_by_item: (res.comments_by_item || {}) as Record<string, RoadmapComment[]>,
        total_comments: Number(res.total_comments || 0),
      });
    } catch {
      // keep seeded roadmap visible offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Open task inspector when jumped from Command Palette (Ctrl+K / Cmd+K)
  useEffect(() => {
    if (!focusItemId) return;
    setSelectedId(focusItemId);
    onClearFocusItem?.();
  }, [focusItemId, onClearFocusItem]);

  // Close add modal first, then inspector drawer with Escape
  useEffect(() => {
    if (!addOpen && !selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (addOpen) setAddOpen(false);
        else if (selectedId) setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addOpen, selectedId]);

  const mergedItems = useMemo<RoadmapItem[]>(() => {
    const overriddenSeed = SEEDED_ROADMAP_ITEMS.map((item) => {
      const ov = serverState.overrides[item.id];
      return ov ? { ...item, ...ov } : item;
    });
    return [...(serverState.custom_items || []), ...overriddenSeed];
  }, [serverState.custom_items, serverState.overrides]);

  const selectedItem = useMemo(
    () => (selectedId ? mergedItems.find((i) => i.id === selectedId) || null : null),
    [mergedItems, selectedId]
  );

  const stats = useMemo(() => {
    let deliverables = 0;
    let shipped = 0;
    let inProgress = 0;
    let votedCount = 0;
    let discussedCount = 0;
    const byQuarter: Record<RoadmapQuarter, number> = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
    const byTrack: Record<string, number> = {};

    for (const it of mergedItems) {
      deliverables += (it.deliverables || []).length;
      if (it.status === 'shipped') shipped += 1;
      else if (it.status === 'in_progress') inProgress += 1;
      if ((serverState.votes[it.id]?.count || 0) > 0) votedCount += 1;
      if ((serverState.comments_by_item[it.id]?.length || 0) > 0) discussedCount += 1;
      byQuarter[it.quarter] = (byQuarter[it.quarter] || 0) + 1;
      byTrack[it.track] = (byTrack[it.track] || 0) + 1;
    }

    const pct = mergedItems.length > 0 ? Math.round((shipped / mergedItems.length) * 100) : 0;
    return {
      total: mergedItems.length,
      deliverables,
      shipped,
      inProgress,
      votedCount,
      discussedCount,
      byQuarter,
      byTrack,
      comments: serverState.total_comments,
      pct,
    };
  }, [mergedItems, serverState.votes, serverState.comments_by_item, serverState.total_comments]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = mergedItems.filter((it) => {
      if (quickScope === 'in_progress' && it.status !== 'in_progress') return false;
      if (quickScope === 'shipped' && it.status !== 'shipped') return false;
      if (quickScope === 'voted' && (serverState.votes[it.id]?.count || 0) === 0) return false;
      if (quickScope === 'discussed' && (serverState.comments_by_item[it.id]?.length || 0) === 0) return false;
      if (quarterFilter !== 'ALL' && it.quarter !== quarterFilter) return false;
      if (trackFilter !== 'ALL' && it.track !== trackFilter) return false;
      if (typeFilter !== 'ALL' && it.type !== typeFilter) return false;
      if (!q) return true;
      const itemComments = serverState.comments_by_item[it.id] || [];
      return (
        it.title.toLowerCase().includes(q) ||
        it.summary.toLowerCase().includes(q) ||
        it.track.toLowerCase().includes(q) ||
        it.type.toLowerCase().includes(q) ||
        (it.deliverables || []).some((d) => d.toLowerCase().includes(q)) ||
        itemComments.some((c) => c.body.toLowerCase().includes(q))
      );
    });

    if (sortBy === 'votes' || quickScope === 'voted') {
      return [...list].sort(
        (a, b) => (serverState.votes[b.id]?.count || 0) - (serverState.votes[a.id]?.count || 0) || a.month - b.month
      );
    }
    if (sortBy === 'comments' || quickScope === 'discussed') {
      return [...list].sort(
        (a, b) =>
          (serverState.comments_by_item[b.id]?.length || 0) - (serverState.comments_by_item[a.id]?.length || 0) ||
          a.month - b.month
      );
    }
    return [...list].sort((a, b) => a.month - b.month);
  }, [
    mergedItems,
    quickScope,
    search,
    quarterFilter,
    trackFilter,
    typeFilter,
    sortBy,
    serverState.votes,
    serverState.comments_by_item,
  ]);

  const listSections = useMemo(() => {
    const map = new Map<
      string,
      { key: string; title: string; quarter?: RoadmapQuarter; month?: number; track?: string; items: RoadmapItem[] }
    >();
    if (groupBy === 'month') {
      for (const it of filteredItems) {
        const key = `m-${it.month}`;
        const existing = map.get(key);
        if (existing) existing.items.push(it);
        else {
          map.set(key, {
            key,
            title: `${it.quarter} · ${MONTH_LABELS[it.month] || `Month ${it.month}`}`,
            quarter: it.quarter,
            month: it.month,
            items: [it],
          });
        }
      }
      return Array.from(map.values()).sort((a, b) => (a.month || 0) - (b.month || 0));
    }
    if (groupBy === 'quarter') {
      const order: RoadmapQuarter[] = ['Q1', 'Q2', 'Q3', 'Q4'];
      for (const q of order) {
        const items = filteredItems.filter((i) => i.quarter === q);
        if (items.length > 0) {
          map.set(q, {
            key: q,
            title:
              q === 'Q1'
                ? 'Q1 · Foundation & Core Polish (M1–M3)'
                : q === 'Q2'
                ? 'Q2 · AI Subtitles & Drive Power Tools (M4–M6)'
                : q === 'Q3'
                ? 'Q3 · Living Room, TV & Scale (M7–M9)'
                : 'Q4 · Ecosystem, Edge & Lumio v3 (M10–M12)',
            quarter: q,
            month: q === 'Q1' ? 1 : q === 'Q2' ? 4 : q === 'Q3' ? 7 : 10,
            items,
          });
        }
      }
      return Array.from(map.values());
    }
    for (const it of filteredItems) {
      const key = it.track;
      const existing = map.get(key);
      if (existing) existing.items.push(it);
      else map.set(key, { key, title: it.track, track: it.track, items: [it] });
    }
    return Array.from(map.values());
  }, [filteredItems, groupBy]);

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const openQuickAddForSection = (sec: { quarter?: RoadmapQuarter; month?: number; track?: string }) => {
    if (sec.quarter) setNewQuarter(sec.quarter);
    if (sec.month) setNewMonth(sec.month);
    if (sec.track) setNewTrack(sec.track);
    setAddOpen(true);
  };

  const resetAllFilters = () => {
    setQuickScope('all');
    setQuarterFilter('ALL');
    setTrackFilter('ALL');
    setTypeFilter('ALL');
    setSearch('');
  };

  const hasActiveFilter =
    quickScope !== 'all' ||
    quarterFilter !== 'ALL' ||
    trackFilter !== 'ALL' ||
    typeFilter !== 'ALL' ||
    search.trim().length > 0;

  const handleToggleVote = async (itemId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (votingId) return;
    setVotingId(itemId);
    try {
      const res = await api.toggleRoadmapVote(itemId);
      setServerState((prev) => ({
        ...prev,
        votes: { ...prev.votes, [itemId]: { count: res.count, voted: res.voted } },
      }));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not update vote', 'error');
    } finally {
      setVotingId(null);
    }
  };

  const handleStatusChange = async (itemId: string, nextStatus: RoadmapStatus, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!isAdmin || updatingStatusId) return;
    setUpdatingStatusId(itemId);
    try {
      await api.updateRoadmapItem(itemId, { status: nextStatus });
      await loadState();
      onNotify?.(`Moved to ${STATUS_META[nextStatus].label}`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Status update failed', 'error');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handlePostComment = async (itemId: string) => {
    const body = (draftBody[itemId] || '').trim();
    if (!body || postingId) return;
    setPostingId(itemId);
    try {
      const tag = draftTag[itemId] || 'note';
      const res = await api.addRoadmapComment(itemId, { body, tag });
      setServerState((prev) => ({
        ...prev,
        total_comments: prev.total_comments + 1,
        comments_by_item: {
          ...prev.comments_by_item,
          [itemId]: [...(prev.comments_by_item[itemId] || []), res.comment],
        },
      }));
      setDraftBody((prev) => ({ ...prev, [itemId]: '' }));
      onNotify?.('Comment posted', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to post comment', 'error');
    } finally {
      setPostingId(null);
    }
  };

  const handleDeleteComment = async (itemId: string, commentId: string) => {
    try {
      await api.deleteRoadmapComment(commentId);
      setServerState((prev) => ({
        ...prev,
        total_comments: Math.max(0, prev.total_comments - 1),
        comments_by_item: {
          ...prev.comments_by_item,
          [itemId]: (prev.comments_by_item[itemId] || []).filter((c) => c.comment_id !== commentId),
        },
      }));
      onNotify?.('Comment removed', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not delete comment', 'error');
    }
  };

  const handleDeleteCustomItem = async (itemId: string) => {
    if (!isAdmin) return;
    try {
      await api.deleteRoadmapItem(itemId);
      if (selectedId === itemId) setSelectedId(null);
      await loadState();
      onNotify?.('Task deleted', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to delete task', 'error');
    }
  };

  const handleCreateCustomItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || creatingItem) return;
    setCreatingItem(true);
    try {
      const deliverables = newDeliverables
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.createRoadmapItem({
        title: newTitle.trim(),
        quarter: newQuarter,
        month: newMonth,
        track: newTrack,
        type: newType,
        priority: newPriority,
        status: newStatus,
        summary: newSummary.trim(),
        deliverables,
      });
      setAddOpen(false);
      setNewTitle('');
      setNewSummary('');
      setNewDeliverables('');
      await loadState();
      const createdId = String((res.item as { id?: string })?.id || '');
      if (createdId) setSelectedId(createdId);
      onNotify?.('Task added to roadmap', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to create task', 'error');
    } finally {
      setCreatingItem(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-6 items-start">
      {/* ═══════════════════ PINNED LEFT WORKSPACE RAIL ═══════════════════ */}
      <aside className="lg:sticky lg:top-16 lg:h-[calc(100vh-4.5rem)] lg:overflow-y-auto dc-docs-sidebar pr-1 space-y-5">
        {/* Progress Snapshot Card */}
        <div className="dc-docs-card rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              12-Month Plan
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-[10.5px] font-semibold text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              {stats.pct}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#f06a6a] to-emerald-400 transition-all"
              style={{ width: `${Math.max(4, stats.pct)}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-center">
            <div className="dc-docs-panel rounded-lg py-1.5">
              <p className="text-xs font-mono font-bold text-white">{stats.total}</p>
              <p className="text-[9.5px] text-zinc-400">Tasks</p>
            </div>
            <div className="dc-docs-panel rounded-lg py-1.5">
              <p className="text-xs font-mono font-bold text-sky-400">{stats.inProgress}</p>
              <p className="text-[9.5px] text-zinc-400">Active</p>
            </div>
            <div className="dc-docs-panel rounded-lg py-1.5">
              <p className="text-xs font-mono font-bold text-emerald-400">{stats.shipped}</p>
              <p className="text-[9.5px] text-zinc-400">Done</p>
            </div>
          </div>
        </div>

        {/* Quick Views */}
        <div className="space-y-1">
          <div className="px-2.5 flex items-center justify-between">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500">
              Views
            </span>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-[10.5px] font-semibold text-[#f06a6a] hover:underline"
              >
                Reset
              </button>
            )}
          </div>
          {(
            [
              { id: 'all', label: 'All Tasks', count: stats.total, Icon: Layers, dot: '' },
              { id: 'in_progress', label: 'In Progress', count: stats.inProgress, Icon: Clock, dot: 'text-sky-400' },
              { id: 'shipped', label: 'Completed', count: stats.shipped, Icon: CheckCircle2, dot: 'text-emerald-400' },
              { id: 'voted', label: 'Most Voted', count: stats.votedCount, Icon: Flame, dot: 'text-[#f06a6a]' },
              { id: 'discussed', label: 'Discussed', count: stats.discussedCount, Icon: MessageSquare, dot: 'text-amber-400' },
            ] as const
          ).map((item) => {
            const active = quickScope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setQuickScope(item.id)}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition ${
                  active
                    ? 'bg-[#f06a6a]/14 text-white font-semibold border border-[#f06a6a]/30'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <item.Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#f06a6a]' : item.dot}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="text-[10.5px] font-mono text-zinc-500">{item.count}</span>
              </button>
            );
          })}
        </div>

        {/* Quarters */}
        <div className="space-y-1">
          <p className="px-2.5 text-[10.5px] font-bold uppercase tracking-wider text-zinc-500">
            Quarters
          </p>
          <div className="grid grid-cols-5 gap-1">
            {(['ALL', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((q) => {
              const active = quarterFilter === q;
              return (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuarterFilter(q)}
                  className={`py-1.5 rounded-lg text-[11px] font-mono font-bold border transition ${
                    active
                      ? 'bg-[#f06a6a] text-white border-[#f06a6a]'
                      : 'dc-docs-panel text-zinc-400 hover:text-white'
                  }`}
                >
                  {q === 'ALL' ? 'All' : q}
                </button>
              );
            })}
          </div>
        </div>

        {/* Engineering Tracks */}
        <div className="space-y-1 pb-4">
          <p className="px-2.5 text-[10.5px] font-bold uppercase tracking-wider text-zinc-500">
            Engineering Tracks
          </p>
          <button
            type="button"
            onClick={() => setTrackFilter('ALL')}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition ${
              trackFilter === 'ALL'
                ? 'bg-white/[0.08] text-white font-semibold'
                : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <span>All Tracks</span>
            <span className="text-[10.5px] font-mono text-zinc-500">{stats.total}</span>
          </button>
          {ROADMAP_TRACKS.map((tr) => {
            const active = trackFilter === tr;
            const color = TRACK_DOT_COLOR[tr] || '#9ca3af';
            return (
              <button
                key={tr}
                type="button"
                onClick={() => setTrackFilter(active ? 'ALL' : tr)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition ${
                  active
                    ? 'bg-white/[0.08] text-white font-semibold'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="truncate">{tr}</span>
                </span>
                <span className="text-[10.5px] font-mono text-zinc-500 shrink-0">
                  {stats.byTrack[tr] || 0}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* ═══════════════════ MAIN WORKSPACE COLUMN ═══════════════════ */}
      <div className="min-w-0 space-y-4">
        {/* Workspace Header Card */}
        <div className="dc-docs-card rounded-xl overflow-hidden">
          <div className="px-5 pt-4 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#f06a6a] via-[#e95d70] to-[#d94862] flex items-center justify-center shadow-sm shrink-0">
                <Layers className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="dc-docs-heading text-xl font-extrabold text-white tracking-tight">
                    Lumio 1-Year Roadmap
                  </h1>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-500/12 border border-teal-400/30 text-[11px] font-semibold text-teal-400">
                    {filteredItems.length} showing
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {stats.total} genuine initiatives · {stats.deliverables}+ deliverables ·{' '}
                  {stats.comments} comments {loading ? '· syncing…' : '· live MongoDB sync'}
                </p>
              </div>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="dc-docs-cta inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add task</span>
              </button>
            )}
          </div>

          {/* Animated View Switcher Bar + Inline Search & Grouping */}
          <div className="px-5 border-t border-white/[0.08] flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'list', label: 'List', Icon: ListIcon },
                  { id: 'board', label: 'Board', Icon: Kanban },
                  { id: 'timeline', label: 'Timeline', Icon: CalendarRange },
                ] as const
              ).map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewMode(tab.id)}
                    className={`relative py-3 px-3 inline-flex items-center gap-1.5 text-[13px] font-semibold transition ${
                      active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <tab.Icon className={`w-3.5 h-3.5 ${active ? 'text-[#f06a6a]' : ''}`} />
                    <span>{tab.label}</span>
                    {active && (
                      <motion.span
                        layoutId="lumio-rm-view-tab"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-[#f06a6a]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="py-2 flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter tasks, subtasks..."
                  className="dc-docs-input w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs"
                />
              </div>

              {viewMode === 'list' && (
                <select
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as ListGroupBy)}
                  aria-label="Group list sections by"
                  className="dc-docs-input px-2.5 py-1.5 rounded-lg text-xs font-medium"
                >
                  <option value="month">Group: Month</option>
                  <option value="quarter">Group: Quarter</option>
                  <option value="track">Group: Track</option>
                </select>
              )}

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'ALL' | RoadmapType)}
                aria-label="Filter category"
                className="dc-docs-input px-2.5 py-1.5 rounded-lg text-xs font-medium"
              >
                <option value="ALL">All Types</option>
                <option value="feature">Features</option>
                <option value="upgrade">Upgrades</option>
                <option value="migration">Migrations</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'timeline' | 'votes' | 'comments')}
                aria-label="Sort tasks"
                className="dc-docs-input px-2.5 py-1.5 rounded-lg text-xs font-medium"
              >
                <option value="timeline">Sort: Schedule</option>
                <option value="votes">Sort: Upvotes</option>
                <option value="comments">Sort: Comments</option>
              </select>
            </div>
          </div>
        </div>

        {/* ═══════════════════ VIEW 1: STRUCTURED LIST VIEW ═══════════════════ */}
        {viewMode === 'list' && (
          <div className="dc-docs-card rounded-xl overflow-hidden">
            <div className="hidden md:grid grid-cols-12 items-center px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 border-b border-white/[0.08] dc-docs-subpanel">
              <div className="col-span-5 pl-1">Task</div>
              <div className="col-span-2">Track</div>
              <div className="col-span-1">Priority</div>
              <div className="col-span-2">Status</div>
              <div className="col-span-1">Target</div>
              <div className="col-span-1 text-right pr-1">Activity</div>
            </div>

            {listSections.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <p className="dc-docs-heading text-sm font-bold text-white">
                  No tasks match these filters
                </p>
                <p className="text-xs text-zinc-400">
                  Clear your filters or pick another engineering track from the left rail.
                </p>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="mt-2 px-3 py-1.5 rounded-lg text-xs font-semibold dc-docs-panel text-[#f06a6a]"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              <div>
                {listSections.map((section) => {
                  const collapsed = Boolean(collapsedSections[section.key]);
                  const doneCount = section.items.filter((i) => i.status === 'shipped').length;
                  return (
                    <div key={section.key}>
                      <div className="dc-ws-section-hdr px-4 py-2.5 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => toggleSection(section.key)}
                          className="flex items-center gap-2 text-left min-w-0"
                        >
                          {collapsed ? (
                            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                          )}
                          <h2 className="dc-docs-heading text-[14px] font-bold text-white truncate">
                            {section.title}
                          </h2>
                          <span className="text-[11px] font-mono text-zinc-500">
                            {section.items.length}
                          </span>
                        </button>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="hidden sm:inline text-[11px] font-mono text-zinc-400">
                            {doneCount}/{section.items.length} done
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => openQuickAddForSection(section)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.06] transition"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Add</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {!collapsed &&
                        section.items.map((item) => {
                          const isSelected = selectedId === item.id;
                          const isShipped = item.status === 'shipped';
                          const stMeta = STATUS_META[item.status] || STATUS_META.planned;
                          const prMeta = PRIORITY_META[item.priority] || PRIORITY_META.P1;
                          const voteInfo = serverState.votes[item.id] || { count: 0, voted: false };
                          const commentCount = (serverState.comments_by_item[item.id] || []).length;
                          const trackColor = TRACK_DOT_COLOR[item.track] || '#9ca3af';

                          return (
                            <div
                              key={item.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedId(item.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedId(item.id);
                                }
                              }}
                              className={`dc-ws-row px-4 py-2.5 grid grid-cols-1 md:grid-cols-12 items-center gap-2 md:gap-3 cursor-pointer ${
                                isSelected ? 'dc-ws-row-selected' : ''
                              }`}
                            >
                              {/* Task Name + Check Circle */}
                              <div className="md:col-span-5 flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  disabled={!isAdmin || updatingStatusId === item.id}
                                  onClick={(e) =>
                                    handleStatusChange(item.id, isShipped ? 'planned' : 'shipped', e)
                                  }
                                  title={
                                    isAdmin
                                      ? isShipped
                                        ? 'Mark incomplete'
                                        : 'Mark complete'
                                      : stMeta.label
                                  }
                                  className={`shrink-0 transition ${
                                    isAdmin ? 'hover:scale-110 cursor-pointer' : 'cursor-default'
                                  }`}
                                >
                                  {isShipped ? (
                                    <CheckCircle2 className="w-[18px] h-[18px] text-emerald-400" />
                                  ) : item.status === 'in_progress' ? (
                                    <Clock className="w-[18px] h-[18px] text-sky-400" />
                                  ) : (
                                    <Circle className="w-[18px] h-[18px] text-zinc-500 hover:text-emerald-400" />
                                  )}
                                </button>
                                <div className="min-w-0 flex-1 flex items-center gap-2">
                                  <span
                                    className={`text-[13.5px] font-medium truncate ${
                                      isShipped ? 'line-through text-zinc-500' : 'text-white'
                                    }`}
                                  >
                                    {item.title}
                                  </span>
                                  {item.deliverables && item.deliverables.length > 0 && (
                                    <span
                                      title={`${item.deliverables.length} deliverables`}
                                      className="hidden sm:inline-flex items-center gap-0.5 text-[10.5px] font-mono text-zinc-500 shrink-0"
                                    >
                                      <GitBranch className="w-3 h-3" />
                                      {item.deliverables.length}
                                    </span>
                                  )}
                                  {item.is_custom && (
                                    <Sparkles className="w-3 h-3 text-[#f06a6a] shrink-0" />
                                  )}
                                </div>
                              </div>

                              {/* Track */}
                              <div className="md:col-span-2 flex items-center gap-1.5 min-w-0 pl-7 md:pl-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: trackColor }}
                                />
                                <span className="text-xs text-zinc-400 truncate">{item.track}</span>
                              </div>

                              {/* Priority */}
                              <div className="md:col-span-1 flex items-center pl-7 md:pl-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${prMeta.pill}`}
                                >
                                  {item.priority}
                                </span>
                              </div>

                              {/* Status */}
                              <div className="md:col-span-2 flex items-center pl-7 md:pl-0">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${stMeta.pill}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dot}`} />
                                  <span>{stMeta.label}</span>
                                </span>
                              </div>

                              {/* Target */}
                              <div className="hidden md:block md:col-span-1 text-xs font-mono text-zinc-400 whitespace-nowrap">
                                {item.quarter}·M{item.month}
                              </div>

                              {/* Activity: Upvotes & Comments */}
                              <div className="md:col-span-1 flex items-center justify-end gap-2.5 pl-7 md:pl-0">
                                <button
                                  type="button"
                                  onClick={(e) => handleToggleVote(item.id, e)}
                                  className={`inline-flex items-center gap-1 text-xs font-mono transition ${
                                    voteInfo.voted
                                      ? 'text-[#f06a6a] font-bold'
                                      : 'text-zinc-400 hover:text-white'
                                  }`}
                                  title="Upvote task"
                                >
                                  <ThumbsUp className="w-3.5 h-3.5" />
                                  <span>{voteInfo.count}</span>
                                </button>
                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-mono ${
                                    commentCount > 0 ? 'text-white font-semibold' : 'text-zinc-500'
                                  }`}
                                  title="Comments"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>{commentCount}</span>
                                </span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ═══════════════════ VIEW 2: KANBAN BOARD VIEW ═══════════════════ */}
        {viewMode === 'board' && (
          <div className="flex gap-4 overflow-x-auto pb-3 items-start">
            {BOARD_COLUMNS.map((colStatus) => {
              const colMeta = STATUS_META[colStatus];
              const colItems = filteredItems.filter((i) => i.status === colStatus);
              return (
                <div
                  key={colStatus}
                  className="w-[290px] sm:w-[310px] shrink-0 dc-docs-panel rounded-xl p-3 space-y-2.5"
                >
                  <div className="px-1 py-1 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${colMeta.dot}`} />
                      <h3 className="dc-docs-heading text-[13.5px] font-bold text-white">
                        {colMeta.label}
                      </h3>
                      <span className="text-xs font-mono text-zinc-500">{colItems.length}</span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewStatus(colStatus);
                          setAddOpen(true);
                        }}
                        title={`Add task to ${colMeta.label}`}
                        className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.06] transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-2 max-h-[68vh] overflow-y-auto dc-docs-sidebar pr-0.5">
                    {colItems.length === 0 ? (
                      <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-white/10 rounded-lg">
                        No tasks
                      </div>
                    ) : (
                      colItems.map((item) => {
                        const prMeta = PRIORITY_META[item.priority] || PRIORITY_META.P1;
                        const voteInfo = serverState.votes[item.id] || { count: 0, voted: false };
                        const commentCount = (serverState.comments_by_item[item.id] || []).length;
                        const trackColor = TRACK_DOT_COLOR[item.track] || '#9ca3af';
                        const isShipped = item.status === 'shipped';

                        return (
                          <div
                            key={item.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedId(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedId(item.id);
                              }
                            }}
                            className={`dc-docs-card rounded-xl p-3.5 space-y-2.5 hover:border-[#f06a6a]/45 transition cursor-pointer ${
                              selectedId === item.id ? 'border-[#f06a6a]' : ''
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {isShipped ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                              ) : (
                                <Circle className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                              )}
                              <p className="text-[13px] font-semibold text-white leading-snug">
                                {item.title}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${prMeta.pill}`}
                              >
                                {item.priority}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono dc-docs-panel text-zinc-400">
                                {item.quarter} · M{item.month}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] dc-docs-panel text-zinc-400">
                                {TYPE_LABEL[item.type]}
                              </span>
                            </div>

                            <div className="flex items-center justify-between pt-1.5 border-t border-white/[0.06] text-[11px] text-zinc-400">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: trackColor }}
                                />
                                <span className="truncate">{item.track}</span>
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0 font-mono">
                                <button
                                  type="button"
                                  onClick={(e) => handleToggleVote(item.id, e)}
                                  className={`inline-flex items-center gap-1 ${
                                    voteInfo.voted ? 'text-[#f06a6a] font-bold' : 'hover:text-white'
                                  }`}
                                >
                                  <ThumbsUp className="w-3 h-3" />
                                  <span>{voteInfo.count}</span>
                                </button>
                                <span className="inline-flex items-center gap-1">
                                  <MessageSquare className="w-3 h-3" />
                                  <span>{commentCount}</span>
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ═══════════════════ VIEW 3: 12-MONTH TIMELINE VIEW ═══════════════════ */}
        {viewMode === 'timeline' && (
          <div className="dc-docs-card rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <div className="min-w-[1140px]">
                <div className="grid grid-cols-[200px_repeat(12,minmax(78px,1fr))] border-b border-white/[0.08] dc-docs-subpanel">
                  <div className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 border-r border-white/[0.08]">
                    Engineering Track
                  </div>
                  {Array.from({ length: 12 }, (_, idx) => {
                    const m = idx + 1;
                    const q = m <= 3 ? 'Q1' : m <= 6 ? 'Q2' : m <= 9 ? 'Q3' : 'Q4';
                    return (
                      <div
                        key={m}
                        className="px-2 py-2 text-center border-r border-white/[0.06] last:border-r-0"
                      >
                        <span className="block text-[9.5px] font-mono text-zinc-500">{q}</span>
                        <span className="text-xs font-mono font-bold text-white">M{m}</span>
                      </div>
                    );
                  })}
                </div>

                <div className="divide-y divide-white/[0.07]">
                  {ROADMAP_TRACKS.map((track) => {
                    const trackItems = filteredItems.filter((i) => i.track === track);
                    if (trackFilter !== 'ALL' && trackFilter !== track) return null;
                    const trackColor = TRACK_DOT_COLOR[track] || '#9ca3af';
                    return (
                      <div
                        key={track}
                        className="grid grid-cols-[200px_repeat(12,minmax(78px,1fr))] items-stretch"
                      >
                        <div className="px-4 py-3 border-r border-white/[0.08] flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: trackColor }}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{track}</p>
                            <p className="text-[10.5px] font-mono text-zinc-500">
                              {trackItems.length} tasks
                            </p>
                          </div>
                        </div>

                        {Array.from({ length: 12 }, (_, idx) => {
                          const m = idx + 1;
                          const cellItems = trackItems.filter((i) => i.month === m);
                          return (
                            <div
                              key={m}
                              className="p-1.5 border-r border-white/[0.05] last:border-r-0 space-y-1.5 min-h-[64px]"
                            >
                              {cellItems.map((it) => {
                                const stMeta = STATUS_META[it.status] || STATUS_META.planned;
                                return (
                                  <button
                                    key={it.id}
                                    type="button"
                                    onClick={() => setSelectedId(it.id)}
                                    title={`${it.title} (${stMeta.label})`}
                                    className={`w-full text-left px-2 py-1.5 rounded-md border text-[11px] font-medium leading-tight line-clamp-2 hover:brightness-110 transition ${stMeta.bar}`}
                                  >
                                    {it.title}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ═══════════════════ SPRING SLIDE-OVER TASK INSPECTOR DRAWER ═══════════════════ */}
      <AnimatePresence>
        {selectedItem && (() => {
          const itemComments = serverState.comments_by_item[selectedItem.id] || [];
          const voteInfo = serverState.votes[selectedItem.id] || { count: 0, voted: false };
          const stMeta = STATUS_META[selectedItem.status] || STATUS_META.planned;
          const prMeta = PRIORITY_META[selectedItem.priority] || PRIORITY_META.P1;
          const curTag = draftTag[selectedItem.id] || 'note';
          const isShipped = selectedItem.status === 'shipped';
          const trackColor = TRACK_DOT_COLOR[selectedItem.track] || '#9ca3af';

          return (
            <div key="ws-drawer-root" className="fixed inset-0 z-[75] flex justify-end">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
                onClick={() => setSelectedId(null)}
              />
              <motion.aside
                role="dialog"
                aria-modal="true"
                aria-label={selectedItem.title}
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', stiffness: 360, damping: 34 }}
                className="dc-ws-drawer relative z-10 w-full max-w-[560px] h-full flex flex-col"
              >
                {/* Drawer Top Action Bar */}
                <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    {isAdmin ? (
                      <button
                        type="button"
                        disabled={updatingStatusId === selectedItem.id}
                        onClick={() =>
                          handleStatusChange(selectedItem.id, isShipped ? 'planned' : 'shipped')
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          isShipped
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-400/35'
                            : 'dc-docs-panel text-zinc-200 hover:border-emerald-400/50'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{isShipped ? 'Completed' : 'Mark complete'}</span>
                      </button>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${stMeta.pill}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dot}`} />
                        <span>{stMeta.label}</span>
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={votingId === selectedItem.id}
                      onClick={() => handleToggleVote(selectedItem.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition ${
                        voteInfo.voted
                          ? 'bg-[#f06a6a]/15 text-[#f06a6a] border-[#f06a6a]/35'
                          : 'dc-docs-panel text-zinc-300 hover:text-white'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>{voteInfo.count}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isAdmin && selectedItem.is_custom && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomItem(selectedItem.id)}
                        title="Delete custom task"
                        className="p-2 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      aria-label="Close task drawer"
                      className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Task Body */}
                <div className="flex-1 overflow-y-auto dc-docs-sidebar px-6 py-5 space-y-6">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                      <span>{selectedItem.quarter}</span>
                      <span>·</span>
                      <span>{MONTH_LABELS[selectedItem.month] || `Month ${selectedItem.month}`}</span>
                      {selectedItem.is_custom && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#f06a6a]/15 text-[#f06a6a]">
                          <Sparkles className="w-2.5 h-2.5" />
                          Custom
                        </span>
                      )}
                    </div>
                    <h2 className="dc-docs-heading text-xl font-extrabold text-white leading-snug">
                      {selectedItem.title}
                    </h2>
                  </div>

                  {/* Structured Property Grid */}
                  <div className="grid grid-cols-[110px_1fr] gap-y-3 items-center text-xs pb-5 border-b border-white/[0.08]">
                    <span className="text-zinc-400 font-medium">Status</span>
                    <div>
                      {isAdmin ? (
                        <select
                          value={selectedItem.status}
                          disabled={updatingStatusId === selectedItem.id}
                          onChange={(e) =>
                            handleStatusChange(selectedItem.id, e.target.value as RoadmapStatus)
                          }
                          className="dc-docs-input px-2.5 py-1 rounded-lg text-xs font-semibold"
                        >
                          <option value="planned">Planned</option>
                          <option value="in_progress">In Progress</option>
                          <option value="under_review">Under Review</option>
                          <option value="shipped">Completed</option>
                          <option value="deferred">Backlog</option>
                        </select>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-semibold border ${stMeta.pill}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dot}`} />
                          {stMeta.label}
                        </span>
                      )}
                    </div>

                    <span className="text-zinc-400 font-medium">Track</span>
                    <div className="inline-flex items-center gap-2 text-white font-medium">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: trackColor }}
                      />
                      <span>{selectedItem.track}</span>
                    </div>

                    <span className="text-zinc-400 font-medium">Priority</span>
                    <div>
                      <span className={`px-2.5 py-0.5 rounded-full font-semibold border ${prMeta.pill}`}>
                        {prMeta.label}
                      </span>
                    </div>

                    <span className="text-zinc-400 font-medium">Category</span>
                    <div className="text-white font-medium">{TYPE_LABEL[selectedItem.type]}</div>
                  </div>

                  {/* Description */}
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-zinc-400">Description</p>
                    <p className="text-[14px] text-zinc-300 leading-relaxed">{selectedItem.summary}</p>
                  </div>

                  {/* Deliverables */}
                  {selectedItem.deliverables && selectedItem.deliverables.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-zinc-400">
                        Deliverables ({selectedItem.deliverables.length})
                      </p>
                      <div className="dc-docs-panel rounded-xl divide-y divide-white/[0.06]">
                        {selectedItem.deliverables.map((deliv, i) => (
                          <div
                            key={`${selectedItem.id}-sub-${i}`}
                            className="px-3.5 py-2.5 flex items-start gap-2.5 text-[13px] text-zinc-200"
                          >
                            {isShipped ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                            ) : selectedItem.status === 'in_progress' ? (
                              <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                            ) : (
                              <Circle className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                            )}
                            <span className="leading-snug">{deliv}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Activity & Comments Feed */}
                  <div className="space-y-3 pt-4 border-t border-white/[0.08]">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-zinc-400">
                        Comments &amp; Notes ({itemComments.length})
                      </p>
                      <span className="text-[11px] text-zinc-500">Synced live in MongoDB</span>
                    </div>

                    {itemComments.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-2">
                        No comments yet — leave a note, idea, or priority tag below.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {itemComments.map((c) => {
                          const canDelete =
                            isAdmin ||
                            c.author_username.toLowerCase() === currentUsername.toLowerCase();
                          const tagMeta = COMMENT_TAG_META[c.tag] || COMMENT_TAG_META.note;
                          return (
                            <div key={c.comment_id} className="flex items-start gap-2.5 group">
                              <UserAvatar
                                avatar={c.author_avatar}
                                seed={c.author_username}
                                size="sm"
                                rounded="full"
                              />
                              <div className="flex-1 min-w-0 dc-docs-panel rounded-xl px-3.5 py-2.5 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span className="font-semibold text-white">
                                      {c.author_display_name || c.author_username}
                                    </span>
                                    {c.author_role === 'admin' && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#f06a6a]/15 text-[#f06a6a] text-[9.5px] font-mono font-bold uppercase">
                                        Admin
                                      </span>
                                    )}
                                    <span
                                      className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-mono font-semibold border ${tagMeta.cls}`}
                                    >
                                      {tagMeta.label}
                                    </span>
                                    <span className="text-[11px] text-zinc-500">
                                      {formatShortDate(c.created_at)}
                                    </span>
                                  </div>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteComment(selectedItem.id, c.comment_id)}
                                      title="Delete comment"
                                      className="p-1 rounded text-zinc-500 hover:text-rose-400 transition"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                                <p className="text-[13px] text-zinc-200 whitespace-pre-wrap leading-relaxed">
                                  {c.body}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Sticky Bottom Comment Composer */}
                <div className="px-5 py-3.5 border-t border-white/[0.08] dc-docs-subpanel space-y-2.5 shrink-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-zinc-400 mr-1">Tag:</span>
                    {(['note', 'idea', 'priority', 'question', 'blocker'] as RoadmapCommentTag[]).map(
                      (tg) => (
                        <button
                          key={tg}
                          type="button"
                          onClick={() => setDraftTag((prev) => ({ ...prev, [selectedItem.id]: tg }))}
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium border transition ${
                            curTag === tg
                              ? COMMENT_TAG_META[tg].cls
                              : 'dc-docs-panel text-zinc-400 hover:text-white'
                          }`}
                        >
                          {COMMENT_TAG_META[tg].label}
                        </button>
                      )
                    )}
                  </div>
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={draftBody[selectedItem.id] || ''}
                      onChange={(e) =>
                        setDraftBody((prev) => ({ ...prev, [selectedItem.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          handlePostComment(selectedItem.id);
                        }
                      }}
                      placeholder="Write a note, idea, or question... (Ctrl+Enter to send)"
                      className="dc-docs-input flex-1 px-3 py-2 rounded-lg text-[13px] resize-none"
                    />
                    <button
                      type="button"
                      disabled={postingId === selectedItem.id || !(draftBody[selectedItem.id] || '').trim()}
                      onClick={() => handlePostComment(selectedItem.id)}
                      className="dc-docs-cta h-10 px-4 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold disabled:opacity-45 shrink-0"
                    >
                      {postingId === selectedItem.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Comment</span>
                    </button>
                  </div>
                </div>
              </motion.aside>
            </div>
          );
        })()}
      </AnimatePresence>

      {/* Admin "+ Add Task" Modal */}
      {addOpen && isAdmin && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add roadmap task"
          className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddOpen(false);
          }}
        >
          <form
            onSubmit={handleCreateCustomItem}
            className="dc-docs-card dc-modal-panel w-full max-w-xl rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div>
                <h3 className="dc-docs-heading text-lg font-bold text-white">New Roadmap Task</h3>
                <p className="text-xs text-zinc-400">Saved live in MongoDB across all devices</p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-2 rounded-lg dc-docs-panel text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-zinc-400 mb-1">Task Name *</label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Dolby Vision Profile 8 Fallback or S3 Glacier Archiver"
                  className="dc-docs-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-zinc-400 mb-1">Quarter</label>
                  <select
                    value={newQuarter}
                    onChange={(e) => {
                      const q = e.target.value as RoadmapQuarter;
                      setNewQuarter(q);
                      setNewMonth(q === 'Q1' ? 1 : q === 'Q2' ? 4 : q === 'Q3' ? 7 : 10);
                    }}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  >
                    <option value="Q1">Q1</option>
                    <option value="Q2">Q2</option>
                    <option value="Q3">Q3</option>
                    <option value="Q4">Q4</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-400 mb-1">Month (1–12)</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newMonth}
                    onChange={(e) => setNewMonth(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block font-semibold text-zinc-400 mb-1">Category</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as RoadmapType)}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  >
                    <option value="feature">Feature</option>
                    <option value="upgrade">Upgrade</option>
                    <option value="migration">Migration</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-zinc-400 mb-1">Track</label>
                  <select
                    value={newTrack}
                    onChange={(e) => setNewTrack(e.target.value)}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  >
                    {ROADMAP_TRACKS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-400 mb-1">Priority</label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as RoadmapPriority)}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  >
                    <option value="P0">High · P0</option>
                    <option value="P1">Med · P1</option>
                    <option value="P2">Low · P2</option>
                    <option value="Research">Research</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-400 mb-1">Status</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as RoadmapStatus)}
                    className="dc-docs-input w-full px-2.5 py-2 rounded-lg text-xs"
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In Progress</option>
                    <option value="under_review">Under Review</option>
                    <option value="shipped">Completed</option>
                    <option value="deferred">Backlog</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-400 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="What does this unlock and why does it matter?"
                  className="dc-docs-input w-full px-3 py-2 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-400 mb-1">Deliverables (one per line)</label>
                <textarea
                  rows={3}
                  value={newDeliverables}
                  onChange={(e) => setNewDeliverables(e.target.value)}
                  placeholder={'Add backend endpoint\nAdd UI control\nAdd regression test'}
                  className="dc-docs-input w-full px-3 py-2 rounded-lg text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold dc-docs-panel text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingItem || !newTitle.trim()}
                className="dc-docs-cta px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {creatingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Create task</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
