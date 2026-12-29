import React, { useMemo, useState } from 'react';
import {
  ColumnDef,
  PaginationState,
  SortingState,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  Captions,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Lock,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../../api/client';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle } from '../../utils/format';

interface AdminMediaSectionProps {
  media: VideoItem[];
  mediaTotal: number;
  onRefreshMedia: () => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

/** Sortable, filterable & paginated Media Catalog table powered by @tanstack/react-table. */
export const AdminMediaSection: React.FC<AdminMediaSectionProps> = ({
  media,
  mediaTotal,
  onRefreshMedia,
  onRefreshAll,
  onNotify,
  onRequestConfirm,
}) => {
  const [mediaSearch, setMediaSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 12 });

  const distinctOwners = useMemo(
    () =>
      Array.from(new Set(media.map((m) => (m.owner_username || 'system').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [media]
  );

  const filteredMedia = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    const ownerQ = ownerFilter.trim().toLowerCase();
    return media.filter((item) => {
      const owner = (item.owner_username || 'system').trim();
      if (ownerQ && owner.toLowerCase() !== ownerQ) return false;
      if (!q) return true;
      return (
        String(item.title || '').toLowerCase().includes(q) ||
        owner.toLowerCase().includes(q) ||
        String(item.source || '').toLowerCase().includes(q)
      );
    });
  }, [media, mediaSearch, ownerFilter]);

  const columns = useMemo<ColumnDef<VideoItem>[]>(
    () => [
      {
        accessorKey: 'title',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Title</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="min-w-0 max-w-[340px]">
              <p className="font-semibold text-white truncate" title={m.title}>
                {formatDisplayTitle(m.title)}
              </p>
              <div className="flex items-center gap-1.5 mt-1">
                {m.is_hidden && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-400/30 text-[10px] font-mono text-purple-300 font-semibold">
                    <Lock className="w-2.5 h-2.5" />
                    VAULT
                  </span>
                )}
                {m.resolution_tag && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-400/30 text-[10px] font-mono text-amber-300 font-semibold">
                    {m.resolution_tag}
                  </span>
                )}
                {m.has_subtitles && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-[10px] font-mono text-violet-300 font-semibold">
                    <Captions className="w-2.5 h-2.5" />
                    CC
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        accessorFn: (row) => (row.owner_username || 'system').trim(),
        id: 'owner',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Owner</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ getValue }) => (
          <span className="px-2 py-0.5 rounded-md bg-sky-500/12 border border-sky-400/30 text-[11px] font-mono text-sky-300 font-semibold">
            @{String(getValue())}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Storage</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ row }) => {
          const m = row.original;
          const isCloud = m.status === 'REMOTE_ONLY';
          const isLocal = m.status === 'LOCAL_READY' || m.status === 'READY';
          const isFailed = m.status === 'FAILED';
          const label = isCloud ? 'CLOUD' : isLocal ? 'LOCAL' : m.status || 'MEDIA';
          const cls = isLocal
            ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-400'
            : isCloud
            ? 'bg-sky-500/12 border-sky-400/30 text-sky-400'
            : isFailed
            ? 'bg-rose-500/12 border-rose-400/30 text-rose-400'
            : 'bg-cyan-500/12 border-cyan-400/30 text-cyan-300';
          return (
            <span className={`px-2 py-0.5 rounded-md border text-[10.5px] font-mono font-semibold ${cls}`}>
              {label}
            </span>
          );
        },
      },
      {
        accessorKey: 'file_size_bytes',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Size</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="font-mono text-zinc-300 whitespace-nowrap">
            {formatBytes(row.original.file_size_bytes)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="block text-right">Actions</span>,
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  let url = api.getDeviceDownloadUrl(m.video_id);
                  try {
                    const signed = await api.getSignedMediaUrls(m.video_id);
                    if (signed.download_url) url = signed.download_url;
                  } catch {
                    // fallback to direct url
                  }
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = '';
                  a.rel = 'noopener';
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-mono bg-sky-500/12 hover:bg-sky-500/20 text-sky-300 border border-sky-400/30 transition"
              >
                <Download className="w-3 h-3" />
                <span className="hidden sm:inline">Download</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await onRequestConfirm({
                    title: 'Delete Media',
                    message: `Remove "${formatDisplayTitle(m.title)}" from the server library?`,
                    confirmLabel: 'Delete',
                  });
                  if (!ok) return;
                  try {
                    await api.deleteMedia(m.video_id);
                    onNotify('Media deleted', 'success');
                    await onRefreshAll();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-mono bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 transition"
                title="Delete Media"
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            </div>
          );
        },
      },
    ],
    [onNotify, onRefreshAll, onRequestConfirm]
  );

  const table = useReactTable({
    data: filteredMedia,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const pageCount = Math.max(1, table.getPageCount());
  const curPage = table.getState().pagination.pageIndex + 1;

  return (
    <section className="dc-docs-card rounded-2xl overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-[#f06a6a]/12 border border-[#f06a6a]/30 flex items-center justify-center shrink-0">
            <Film className="w-4 h-4 text-[#f06a6a]" />
          </span>
          <div className="min-w-0">
            <h2 className="dc-docs-heading text-sm font-bold text-white truncate">
              All Media Library (All Users)
            </h2>
            <p className="text-[11px] font-mono text-zinc-400">
              {mediaSearch || ownerFilter ? filteredMedia.length : mediaTotal || media.length} items · click headers to sort
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={mediaSearch}
              onChange={(e) => {
                setMediaSearch(e.target.value);
                table.setPageIndex(0);
              }}
              placeholder="Filter movies or users..."
              className="dc-docs-input w-full pl-8 pr-3 py-1.5 rounded-lg text-xs"
            />
          </div>
          <select
            aria-label="Filter library by user"
            value={ownerFilter}
            onChange={(e) => {
              setOwnerFilter(e.target.value);
              table.setPageIndex(0);
            }}
            className="dc-docs-input py-1.5 px-2.5 rounded-lg text-xs"
          >
            <option value="">All Users ({mediaTotal || media.length})</option>
            {distinctOwners.map((owner) => (
              <option key={owner} value={owner}>
                @{owner}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onRefreshMedia}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg dc-docs-panel text-[11px] font-mono text-zinc-200 hover:border-white/25 transition"
          >
            <RefreshCw className="w-3 h-3 text-[#2dd4bf]" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr
                key={hg.id}
                className="border-b border-white/[0.08] text-[10.5px] font-mono uppercase tracking-wider text-zinc-400 dc-docs-subpanel"
              >
                {hg.headers.map((header) => (
                  <th key={header.id} className="py-2.5 px-4 first:pl-5 last:pr-5">
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="py-10 text-center text-zinc-500 font-mono">
                  No matching user media found.
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="dc-ws-row">
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="py-3 px-4 first:pl-5 last:pr-5 align-middle">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="px-5 py-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[11px] font-mono text-zinc-400">
          {filteredMedia.length === 0
            ? '0 items'
            : `Showing ${(curPage - 1) * pagination.pageSize + 1}–${Math.min(
                curPage * pagination.pageSize,
                filteredMedia.length
              )} of ${filteredMedia.length} items`}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg dc-docs-panel text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>
          <span className="px-2.5 py-1.5 rounded-lg dc-docs-subpanel text-[11px] font-mono text-zinc-300">
            Page {curPage} / {pageCount}
          </span>
          <button
            type="button"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg dc-docs-panel text-zinc-200 font-semibold transition disabled:opacity-40 disabled:pointer-events-none"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
};
