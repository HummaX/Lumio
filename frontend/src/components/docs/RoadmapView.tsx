import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Clock,
  GitBranch,
  Layers,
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
  onNotify?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const STATUS_META: Record<RoadmapStatus, { label: string; cls: string }> = {
  shipped: { label: 'Shipped', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35' },
  in_progress: { label: 'In Progress', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/35' },
  planned: { label: 'Planned', cls: 'bg-violet-500/15 text-violet-300 border-violet-400/35' },
  under_review: { label: 'Under Review', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35' },
  deferred: { label: 'Deferred', cls: 'bg-zinc-500/15 text-zinc-300 border-white/15' },
};

const TYPE_META: Record<RoadmapType, { label: string; cls: string }> = {
  feature: { label: 'Feature', cls: 'bg-sky-500/12 text-sky-300 border-sky-400/30' },
  upgrade: { label: 'Upgrade', cls: 'bg-indigo-500/12 text-indigo-300 border-indigo-400/30' },
  migration: { label: 'Migration', cls: 'bg-amber-500/12 text-amber-300 border-amber-400/30' },
};

const PRIORITY_META: Record<RoadmapPriority, string> = {
  P0: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  P1: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  P2: 'bg-sky-500/12 text-sky-300 border-sky-400/30',
  Research: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/35',
};

const COMMENT_TAG_META: Record<RoadmapCommentTag, { label: string; cls: string }> = {
  note: { label: 'Note', cls: 'bg-zinc-500/15 text-zinc-300 border-white/15' },
  idea: { label: 'Idea', cls: 'bg-violet-500/15 text-violet-300 border-violet-400/35' },
  priority: { label: 'Priority', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35' },
  question: { label: 'Question', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/35' },
  blocker: { label: 'Blocker', cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35' },
};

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
  const [viewMode, setViewMode] = useState<'timeline' | 'track' | 'status'>('timeline');
  const [search, setSearch] = useState('');
  const [quarterFilter, setQuarterFilter] = useState<'ALL' | RoadmapQuarter>('ALL');
  const [trackFilter, setTrackFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | RoadmapType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | RoadmapStatus>('ALL');
  const [sortBy, setSortBy] = useState<'timeline' | 'votes' | 'comments'>('timeline');
  const [expandedId, setExpandedId] = useState<string | null>('rm-q1-m1-02');

  // Comment draft state keyed by item id
  const [draftBody, setDraftBody] = useState<Record<string, string>>({});
  const [draftTag, setDraftTag] = useState<Record<string, RoadmapCommentTag>>({});
  const [postingId, setPostingId] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  // Admin "+ Add Feature / Migration" modal state
  const [addOpen, setAddOpen] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newQuarter, setNewQuarter] = useState<RoadmapQuarter>('Q1');
  const [newMonth, setNewMonth] = useState<number>(2);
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
      // keep seeded roadmap visible even if offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const mergedItems = useMemo<RoadmapItem[]>(() => {
    const overriddenSeed = SEEDED_ROADMAP_ITEMS.map((item) => {
      const ov = serverState.overrides[item.id];
      return ov ? { ...item, ...ov } : item;
    });
    return [...(serverState.custom_items || []), ...overriddenSeed];
  }, [serverState.custom_items, serverState.overrides]);

  const stats = useMemo(() => {
    let deliverables = 0;
    let shipped = 0;
    let inProgress = 0;
    let migrations = 0;
    for (const it of mergedItems) {
      deliverables += (it.deliverables || []).length;
      if (it.status === 'shipped') shipped += 1;
      else if (it.status === 'in_progress') inProgress += 1;
      if (it.type === 'migration') migrations += 1;
    }
    return {
      total: mergedItems.length,
      deliverables,
      shipped,
      inProgress,
      migrations,
      comments: serverState.total_comments,
    };
  }, [mergedItems, serverState.total_comments]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = mergedItems.filter((it) => {
      if (quarterFilter !== 'ALL' && it.quarter !== quarterFilter) return false;
      if (trackFilter !== 'ALL' && it.track !== trackFilter) return false;
      if (typeFilter !== 'ALL' && it.type !== typeFilter) return false;
      if (statusFilter !== 'ALL' && it.status !== statusFilter) return false;
      if (!q) return true;
      const itemComments = serverState.comments_by_item[it.id] || [];
      return (
        it.title.toLowerCase().includes(q) ||
        it.summary.toLowerCase().includes(q) ||
        it.track.toLowerCase().includes(q) ||
        it.type.toLowerCase().includes(q) ||
        (it.admin_note || '').toLowerCase().includes(q) ||
        (it.deliverables || []).some((d) => d.toLowerCase().includes(q)) ||
        itemComments.some((c) => c.body.toLowerCase().includes(q))
      );
    });

    if (sortBy === 'votes') {
      return [...list].sort(
        (a, b) => (serverState.votes[b.id]?.count || 0) - (serverState.votes[a.id]?.count || 0) || a.month - b.month
      );
    }
    if (sortBy === 'comments') {
      return [...list].sort(
        (a, b) =>
          (serverState.comments_by_item[b.id]?.length || 0) - (serverState.comments_by_item[a.id]?.length || 0) ||
          a.month - b.month
      );
    }
    return [...list].sort((a, b) => a.month - b.month);
  }, [
    mergedItems,
    search,
    quarterFilter,
    trackFilter,
    typeFilter,
    statusFilter,
    sortBy,
    serverState.votes,
    serverState.comments_by_item,
  ]);

  const groupedSections = useMemo(() => {
    const map = new Map<string, { key: string; title: string; subtitle: string; items: RoadmapItem[] }>();
    if (viewMode === 'timeline') {
      for (const it of filteredItems) {
        const key = `m-${it.month}`;
        const existing = map.get(key);
        if (existing) {
          existing.items.push(it);
        } else {
          map.set(key, {
            key,
            title: `${it.quarter} · ${MONTH_LABELS[it.month] || `Month ${it.month}`}`,
            subtitle: `${it.quarter} Milestone`,
            items: [it],
          });
        }
      }
      return Array.from(map.values()).sort((a, b) => Number(a.key.slice(2)) - Number(b.key.slice(2)));
    }
    if (viewMode === 'track') {
      for (const it of filteredItems) {
        const key = it.track;
        const existing = map.get(key);
        if (existing) {
          existing.items.push(it);
        } else {
          map.set(key, {
            key,
            title: it.track,
            subtitle: 'Engineering Track',
            items: [it],
          });
        }
      }
      return Array.from(map.values());
    }
    const statusOrder: RoadmapStatus[] = ['in_progress', 'planned', 'under_review', 'shipped', 'deferred'];
    for (const st of statusOrder) {
      const items = filteredItems.filter((i) => i.status === st);
      if (items.length > 0) {
        map.set(st, {
          key: st,
          title: STATUS_META[st].label,
          subtitle: `${items.length} initiative${items.length === 1 ? '' : 's'}`,
          items,
        });
      }
    }
    return Array.from(map.values());
  }, [filteredItems, viewMode]);

  const handleToggleVote = async (itemId: string) => {
    if (votingId) return;
    setVotingId(itemId);
    try {
      const res = await api.toggleRoadmapVote(itemId);
      setServerState((prev) => ({
        ...prev,
        votes: {
          ...prev.votes,
          [itemId]: { count: res.count, voted: res.voted },
        },
      }));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not update vote', 'error');
    } finally {
      setVotingId(null);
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
      onNotify?.('Comment posted to roadmap', 'success');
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

  const handleStatusChange = async (itemId: string, nextStatus: RoadmapStatus) => {
    if (!isAdmin || updatingStatusId) return;
    setUpdatingStatusId(itemId);
    try {
      await api.updateRoadmapItem(itemId, { status: nextStatus });
      await loadState();
      onNotify?.(`Status updated to ${STATUS_META[nextStatus].label}`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Status update failed', 'error');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleDeleteCustomItem = async (itemId: string) => {
    if (!isAdmin) return;
    try {
      await api.deleteRoadmapItem(itemId);
      await loadState();
      onNotify?.('Custom roadmap item deleted', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to delete item', 'error');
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
      if (createdId) setExpandedId(createdId);
      onNotify?.('Added new item to 1-Year Roadmap', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to create roadmap item', 'error');
    } finally {
      setCreatingItem(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">12-Month Plan</p>
          <p className="dc-docs-heading text-2xl font-bold text-white mt-1">{stats.total}</p>
          <p className="text-xs text-zinc-400">Major initiatives</p>
        </div>
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Deliverables</p>
          <p className="dc-docs-heading text-2xl font-bold text-sky-300 mt-1">{stats.deliverables}+</p>
          <p className="text-xs text-zinc-400">Concrete specs</p>
        </div>
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Shipped</p>
          <p className="dc-docs-heading text-2xl font-bold text-emerald-300 mt-1">{stats.shipped}</p>
          <p className="text-xs text-zinc-400">Live in production</p>
        </div>
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">In Progress</p>
          <p className="dc-docs-heading text-2xl font-bold text-cyan-300 mt-1">{stats.inProgress}</p>
          <p className="text-xs text-zinc-400">Active sprint</p>
        </div>
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Migrations</p>
          <p className="dc-docs-heading text-2xl font-bold text-amber-300 mt-1">{stats.migrations}</p>
          <p className="text-xs text-zinc-400">Platform upgrades</p>
        </div>
        <div className="dc-docs-card rounded-2xl p-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Comments</p>
          <p className="dc-docs-heading text-2xl font-bold text-violet-300 mt-1">{stats.comments}</p>
          <p className="text-xs text-zinc-400">Saved in MongoDB</p>
        </div>
      </div>

      {/* Control & Filter Toolbar */}
      <div className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search 120+ planned features, migrations, deliverables, or comments (e.g. Passkeys, Chromecast, S3, TV)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0d0f12] border border-white/10 focus:border-sky-400/50 focus:outline-none text-sm text-white placeholder:text-zinc-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl dc-docs-panel">
              {([
                { id: 'timeline', label: 'Timeline', Icon: Calendar },
                { id: 'track', label: 'By Track', Icon: Layers },
                { id: 'status', label: 'Status', Icon: GitBranch },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    viewMode === m.id ? 'dc-docs-tab-active' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <m.Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              ))}
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="btn-cinema inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Feature / Note</span>
              </button>
            )}
          </div>
        </div>

        {/* Multi-Facet Filter Pills */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
          <div className="flex items-center gap-1">
            {(['ALL', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuarterFilter(q)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border transition ${
                  quarterFilter === q
                    ? 'dc-docs-tab-active'
                    : 'dc-docs-panel text-zinc-400 hover:text-white'
                }`}
              >
                {q === 'ALL' ? 'Full Year' : q}
              </button>
            ))}
          </div>

          <select
            value={trackFilter}
            onChange={(e) => setTrackFilter(e.target.value)}
            aria-label="Filter by engineering track"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0d0f12] border border-white/10 text-zinc-200"
          >
            <option value="ALL">All 8 Tracks</option>
            {ROADMAP_TRACKS.map((tr) => (
              <option key={tr} value={tr}>
                {tr}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | RoadmapType)}
            aria-label="Filter by type"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0d0f12] border border-white/10 text-zinc-200"
          >
            <option value="ALL">All Types</option>
            <option value="feature">Features</option>
            <option value="upgrade">Upgrades</option>
            <option value="migration">Migrations</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | RoadmapStatus)}
            aria-label="Filter by status"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0d0f12] border border-white/10 text-zinc-200"
          >
            <option value="ALL">All Statuses</option>
            <option value="in_progress">In Progress</option>
            <option value="planned">Planned</option>
            <option value="shipped">Shipped</option>
            <option value="under_review">Under Review</option>
            <option value="deferred">Deferred</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'timeline' | 'votes' | 'comments')}
            aria-label="Sort roadmap items"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0d0f12] border border-white/10 text-zinc-200 ml-auto"
          >
            <option value="timeline">Sort: Timeline (M1 → M12)</option>
            <option value="votes">Sort: Most Upvoted</option>
            <option value="comments">Sort: Most Commented</option>
          </select>
        </div>

        <p className="text-xs font-mono text-zinc-400">
          Showing <span className="text-white font-semibold">{filteredItems.length}</span> of {mergedItems.length}{' '}
          initiatives · Click any card to inspect full deliverables &amp; post comments or ideas
          {loading ? ' · Syncing saved comments...' : ''}
        </p>
      </div>

      {/* Grouped Roadmap Cards */}
      {groupedSections.length === 0 ? (
        <div className="dc-docs-card rounded-2xl p-10 text-center space-y-2">
          <p className="text-base font-semibold text-white">No roadmap items match these filters</p>
          <p className="text-sm text-zinc-400">Clear your search query or switch back to Full Year / All Tracks.</p>
        </div>
      ) : (
        groupedSections.map((group) => (
          <section key={group.key} className="dc-docs-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-white/10">
              <div>
                <h2 className="dc-docs-heading text-lg font-bold text-white">{group.title}</h2>
                <p className="text-xs text-zinc-400">{group.subtitle}</p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full dc-docs-panel text-xs font-mono text-zinc-300">
                {group.items.length} item{group.items.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="space-y-2.5">
              {group.items.map((item) => {
                const isOpen = expandedId === item.id;
                const itemComments = serverState.comments_by_item[item.id] || [];
                const voteInfo = serverState.votes[item.id] || { count: 0, voted: false };
                const stMeta = STATUS_META[item.status] || STATUS_META.planned;
                const tyMeta = TYPE_META[item.type] || TYPE_META.feature;
                const curTag = draftTag[item.id] || 'note';

                return (
                  <div key={item.id} className="dc-docs-panel rounded-xl overflow-hidden transition">
                    <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : item.id)}
                        className="flex-1 min-w-0 text-left space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold border ${tyMeta.cls}`}>
                            {tyMeta.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold border ${PRIORITY_META[item.priority]}`}>
                            {item.priority}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold border ${stMeta.cls}`}>
                            {stMeta.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10.5px] font-mono text-zinc-300">
                            {item.quarter} · M{item.month}
                          </span>
                          <span className="text-[11px] font-medium text-zinc-400">{item.track}</span>
                          {item.is_custom && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-mono text-fuchsia-300">
                              <Sparkles className="w-2.5 h-2.5" />
                              Custom
                            </span>
                          )}
                        </div>
                        <div className="flex items-start gap-2">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <h3 className="dc-docs-heading text-sm sm:text-base font-bold text-white leading-snug">
                              {item.title}
                            </h3>
                            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mt-0.5">
                              {item.summary}
                            </p>
                          </div>
                        </div>
                      </button>

                      {/* Quick Action Pills: Vote & Comments */}
                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          disabled={votingId === item.id}
                          onClick={() => handleToggleVote(item.id)}
                          title="Upvote priority"
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition ${
                            voteInfo.voted
                              ? 'bg-sky-500/20 text-sky-200 border-sky-400/45'
                              : 'bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 border-white/10'
                          }`}
                        >
                          <ThumbsUp className="w-3.5 h-3.5" />
                          <span>{voteInfo.count}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : item.id)}
                          title="View deliverables & comments"
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition ${
                            itemComments.length > 0
                              ? 'bg-violet-500/15 text-violet-200 border-violet-400/35'
                              : 'bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 border-white/10'
                          }`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{itemComments.length}</span>
                        </button>
                      </div>
                    </div>

                    {/* Expanded Deliverables + Admin Controls + Comment Thread */}
                    {isOpen && (
                      <div className="dc-docs-subpanel px-4 py-4 border-t border-white/10 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                            Planned Deliverables ({(item.deliverables || []).length})
                          </p>
                          {isAdmin && (
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="text-[11px] font-mono text-zinc-400">Status:</label>
                              <select
                                value={item.status}
                                disabled={updatingStatusId === item.id}
                                onChange={(e) => handleStatusChange(item.id, e.target.value as RoadmapStatus)}
                                className="px-2.5 py-1 rounded-lg text-xs font-mono bg-[#0d0f12] border border-white/15 text-white"
                              >
                                <option value="planned">Planned</option>
                                <option value="in_progress">In Progress</option>
                                <option value="under_review">Under Review</option>
                                <option value="shipped">Shipped</option>
                                <option value="deferred">Deferred</option>
                              </select>
                              {item.is_custom && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomItem(item.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-400/30 transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {item.deliverables && item.deliverables.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {item.deliverables.map((deliv, i) => (
                              <div
                                key={`${item.id}-d-${i}`}
                                className="dc-docs-panel px-3 py-2.5 rounded-lg flex items-start gap-2 text-xs sm:text-sm text-zinc-200"
                              >
                                {item.status === 'shipped' ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                                ) : item.status === 'in_progress' ? (
                                  <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                                ) : (
                                  <CircleDashed className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                                )}
                                <span className="leading-snug">{deliv}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Live Comments & Notes Section */}
                        <div className="pt-3 border-t border-white/10 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                              Comments, Ideas &amp; Notes ({itemComments.length})
                            </p>
                            <span className="text-[11px] text-zinc-500">Persisted in MongoDB</span>
                          </div>

                          {itemComments.length > 0 && (
                            <div className="space-y-2">
                              {itemComments.map((c) => {
                                const canDelete =
                                  isAdmin ||
                                  c.author_username.toLowerCase() === currentUsername.toLowerCase();
                                const tagMeta = COMMENT_TAG_META[c.tag] || COMMENT_TAG_META.note;
                                return (
                                  <div
                                    key={c.comment_id}
                                    className="dc-docs-panel p-3 rounded-xl flex items-start justify-between gap-3"
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                      <UserAvatar
                                        avatar={c.author_avatar}
                                        seed={c.author_username}
                                        size="sm"
                                        rounded="full"
                                      />
                                      <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                          <span className="font-semibold text-white">
                                            {c.author_display_name || c.author_username}
                                          </span>
                                          {c.author_role === 'admin' && (
                                            <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-400/30 text-[9.5px] font-mono font-bold uppercase">
                                              Admin
                                            </span>
                                          )}
                                          <span
                                            className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-semibold border ${tagMeta.cls}`}
                                          >
                                            {tagMeta.label}
                                          </span>
                                          <span className="text-[11px] font-mono text-zinc-500">
                                            {formatShortDate(c.created_at)}
                                          </span>
                                        </div>
                                        <p className="text-xs sm:text-sm text-zinc-200 whitespace-pre-wrap leading-relaxed">
                                          {c.body}
                                        </p>
                                      </div>
                                    </div>
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteComment(item.id, c.comment_id)}
                                        title="Delete comment"
                                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 transition shrink-0"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Add Comment Composer */}
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-mono text-zinc-400 mr-1">Tag:</span>
                              {(['note', 'idea', 'priority', 'question', 'blocker'] as RoadmapCommentTag[]).map(
                                (tg) => (
                                  <button
                                    key={tg}
                                    type="button"
                                    onClick={() => setDraftTag((prev) => ({ ...prev, [item.id]: tg }))}
                                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono border transition ${
                                      curTag === tg
                                        ? COMMENT_TAG_META[tg].cls
                                        : 'bg-white/[0.03] text-zinc-400 border-white/10 hover:text-white'
                                    }`}
                                  >
                                    {COMMENT_TAG_META[tg].label}
                                  </button>
                                )
                              )}
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <textarea
                                rows={2}
                                value={draftBody[item.id] || ''}
                                onChange={(e) =>
                                  setDraftBody((prev) => ({ ...prev, [item.id]: e.target.value }))
                                }
                                placeholder="Add a comment, implementation note, priority request, or idea for this item..."
                                className="flex-1 px-3.5 py-2 rounded-xl bg-[#0d0f12] border border-white/15 focus:border-sky-400/50 focus:outline-none text-xs sm:text-sm text-white placeholder:text-zinc-500 resize-y"
                              />
                              <button
                                type="button"
                                disabled={postingId === item.id || !(draftBody[item.id] || '').trim()}
                                onClick={() => handlePostComment(item.id)}
                                className="btn-cinema self-end sm:self-stretch px-4 py-2 rounded-xl inline-flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-45 shrink-0"
                              >
                                {postingId === item.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Send className="w-3.5 h-3.5" />
                                )}
                                <span>Post</span>
                              </button>
                            </div>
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

      {/* Admin "+ Add Roadmap Item" Modal */}
      {addOpen && isAdmin && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add custom roadmap item"
          className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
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
                <h3 className="dc-docs-heading text-lg font-bold text-white">Add Planned Feature / Migration</h3>
                <p className="text-xs text-zinc-400">Saved live in MongoDB and visible across all devices</p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Dolby Vision Profile 8 Fallback or S3 Glacier Archiver"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-sm text-white"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Quarter</label>
                  <select
                    value={newQuarter}
                    onChange={(e) => {
                      const q = e.target.value as RoadmapQuarter;
                      setNewQuarter(q);
                      const base = q === 'Q1' ? 1 : q === 'Q2' ? 4 : q === 'Q3' ? 7 : 10;
                      setNewMonth(base);
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  >
                    <option value="Q1">Q1</option>
                    <option value="Q2">Q2</option>
                    <option value="Q3">Q3</option>
                    <option value="Q4">Q4</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Month (1–12)</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newMonth}
                    onChange={(e) => setNewMonth(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Type</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as RoadmapType)}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  >
                    <option value="feature">Feature</option>
                    <option value="upgrade">Upgrade</option>
                    <option value="migration">Migration</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Track</label>
                  <select
                    value={newTrack}
                    onChange={(e) => setNewTrack(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  >
                    {ROADMAP_TRACKS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Priority</label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as RoadmapPriority)}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  >
                    <option value="P0">P0 Critical</option>
                    <option value="P1">P1 High</option>
                    <option value="P2">P2 Planned</option>
                    <option value="Research">Research</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Status</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as RoadmapStatus)}
                    className="w-full px-3 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs text-white"
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In Progress</option>
                    <option value="under_review">Under Review</option>
                    <option value="shipped">Shipped</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">Summary</label>
                <textarea
                  rows={2}
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Plain-English explanation of what this unlocks and why it matters..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-sm text-white"
                />
              </div>

              <div>
                <label className="block font-mono uppercase text-[10.5px] text-zinc-400 mb-1">
                  Deliverables (one per line)
                </label>
                <textarea
                  rows={3}
                  value={newDeliverables}
                  onChange={(e) => setNewDeliverables(e.target.value)}
                  placeholder={'Add backend endpoint\nAdd UI toggle in Settings\nAdd regression test'}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0d0f12] border border-white/15 text-xs font-mono text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingItem || !newTitle.trim()}
                className="btn-cinema px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {creatingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Save to Roadmap</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
