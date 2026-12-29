import React, { useMemo, useState } from 'react';
import {
  ColumnDef,
  SortingState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { ArrowUpDown, Check, Copy, Search, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { ENV_REFERENCE, EnvVarDoc } from './docsData';

const GROUP_OPTIONS = ['ALL', 'Core & DB', 'Auth & Security', 'Streaming & Limits', 'VPN & Cloud'] as const;

const GROUP_PILL: Record<EnvVarDoc['group'], string> = {
  'Core & DB': 'bg-teal-500/12 text-teal-400 border-teal-400/30',
  'Auth & Security': 'bg-[#f06a6a]/12 text-[#f06a6a] border-[#f06a6a]/30',
  'Streaming & Limits': 'bg-sky-500/12 text-sky-400 border-sky-400/30',
  'VPN & Cloud': 'bg-amber-500/12 text-amber-400 border-amber-400/30',
};

/** Interactive sortable & filterable .env table powered by @tanstack/react-table. */
export const EnvVarsTable: React.FC = () => {
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [globalFilter, setGlobalFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const data = useMemo(
    () => (groupFilter === 'ALL' ? ENV_REFERENCE : ENV_REFERENCE.filter((v) => v.group === groupFilter)),
    [groupFilter]
  );

  const handleCopyEnv = (row: EnvVarDoc) => {
    const line = `${row.name}=${row.placeholder}`;
    navigator.clipboard?.writeText(line).catch(() => {});
    setCopiedKey(row.name);
    toast.success(`Copied ${row.name} placeholder`);
    window.setTimeout(() => setCopiedKey((prev) => (prev === row.name ? null : prev)), 1500);
  };

  const columns = useMemo<ColumnDef<EnvVarDoc>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Variable</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="font-mono font-semibold text-[#2dd4bf] whitespace-nowrap">
            {row.original.name}
          </span>
        ),
      },
      {
        accessorKey: 'group',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1.5 hover:text-white transition"
          >
            <span>Category</span>
            <ArrowUpDown className="w-3 h-3 opacity-70" />
          </button>
        ),
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${GROUP_PILL[row.original.group]}`}
          >
            {row.original.group}
          </span>
        ),
      },
      {
        accessorKey: 'placeholder',
        header: 'Redacted Example',
        cell: ({ row }) => (
          <code className="font-mono text-xs text-amber-400 whitespace-nowrap">
            {row.original.placeholder}
          </code>
        ),
      },
      {
        accessorKey: 'description',
        header: 'Purpose',
        cell: ({ row }) => (
          <span className="text-zinc-400 leading-relaxed">{row.original.description}</span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => {
          const isCopied = copiedKey === row.original.name;
          return (
            <button
              type="button"
              onClick={() => handleCopyEnv(row.original)}
              title="Copy redacted KEY=VALUE"
              className="p-1.5 rounded-lg dc-docs-panel text-zinc-400 hover:text-white transition"
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          );
        },
      },
    ],
    [copiedKey]
  );

  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  return (
    <section id="env-vars" className="dc-docs-card rounded-2xl overflow-hidden scroll-mt-20">
      <div className="px-5 py-4 border-b border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2dd4bf]/12 border border-[#2dd4bf]/30 flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4 text-[#2dd4bf]" />
          </div>
          <div>
            <h2 className="dc-docs-heading text-lg font-bold text-white">Environment Reference (.env)</h2>
            <p className="text-xs text-zinc-400">
              Sortable configuration reference · click any copy button for redacted syntax
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-48">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder="Search variables..."
              className="dc-docs-input w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {GROUP_OPTIONS.map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setGroupFilter(grp)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                  groupFilter === grp ? 'dc-docs-tab-active' : 'dc-docs-panel text-zinc-400 hover:text-white'
                }`}
              >
                {grp === 'ALL' ? 'All' : grp}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr
                key={hg.id}
                className="border-b border-white/[0.08] text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dc-docs-subpanel"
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
          <tbody className="divide-y divide-white/[0.07]">
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="py-8 text-center text-zinc-500">
                  No matching environment variables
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
    </section>
  );
};
