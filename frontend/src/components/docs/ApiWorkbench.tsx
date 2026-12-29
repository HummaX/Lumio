import React, { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { motion } from 'framer-motion';
import {
  Check,
  Code2,
  Copy,
  KeyRound,
  Lock,
  Search,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AccessLevel,
  API_GROUPS,
  ApiEndpointDoc,
  buildRedactedCurl,
  buildRedactedPython,
  buildRedactedResponsePreview,
  buildRedactedTypeScript,
  extractPathParams,
  HttpMethod,
  REDACTED_BASE_URL,
} from './docsData';
import { CodeBlock } from './CodeBlock';

interface ApiWorkbenchProps {
  initialGroupId?: string;
  initialEndpointKey?: string | null;
  onClearInitialTarget?: () => void;
}

const METHOD_CLASS: Record<HttpMethod, string> = {
  GET: 'dc-method-get',
  POST: 'dc-method-post',
  PUT: 'dc-method-put',
  PATCH: 'dc-method-patch',
  DELETE: 'dc-method-delete',
};

const ACCESS_STYLE: Record<AccessLevel, string> = {
  Public: 'bg-emerald-500/12 text-emerald-400 border-emerald-400/30',
  User: 'bg-sky-500/12 text-sky-400 border-sky-400/30',
  'User (Strict)': 'bg-indigo-500/12 text-indigo-400 border-indigo-400/30',
  'Signed URL': 'bg-teal-500/12 text-teal-400 border-teal-400/30',
  Admin: 'bg-amber-500/12 text-amber-400 border-amber-400/30',
  Internal: 'bg-rose-500/12 text-rose-400 border-rose-400/30',
};

function renderFormattedPath(path: string) {
  const parts = path.split(/(\{[^}]+\})/g);
  return parts.map((part, idx) =>
    part.startsWith('{') && part.endsWith('}') ? (
      <span
        key={idx}
        className="mx-0.5 px-1.5 py-0.5 rounded bg-[#f06a6a]/15 text-[#f06a6a] font-semibold"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

/**
 * 3-Pane Interactive API Workbench:
 * - Left sticky API Domains sidebar
 * - Center scannable endpoint card stream
 * - Right sticky Live Inspector with interactive path-param inputs & Radix Tabs (cURL / TS / Python / JSON)
 */
export const ApiWorkbench: React.FC<ApiWorkbenchProps> = ({
  initialGroupId,
  initialEndpointKey,
  onClearInitialTarget,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<string>(initialGroupId || 'all');
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<HttpMethod | 'ALL'>('ALL');
  const [accessFilter, setAccessFilter] = useState<AccessLevel | 'ALL'>('ALL');
  const [selectedKey, setSelectedKey] = useState<string>('POST:/api/auth/token');
  const [codeTab, setCodeTab] = useState<'curl' | 'ts' | 'py' | 'response'>('curl');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [copiedBase, setCopiedBase] = useState(false);

  const totalEndpoints = useMemo(
    () => API_GROUPS.reduce((acc, g) => acc + g.endpoints.length, 0),
    []
  );

  // React to Command Palette or Guide subsystem jumps
  useEffect(() => {
    if (initialGroupId) {
      setSelectedGroup(initialGroupId);
      setSearch('');
      setMethodFilter('ALL');
      setAccessFilter('ALL');
      const grp = API_GROUPS.find((g) => g.id === initialGroupId);
      if (grp && grp.endpoints[0] && !initialEndpointKey) {
        setSelectedKey(`${grp.endpoints[0].method}:${grp.endpoints[0].path}`);
      }
    }
    if (initialEndpointKey) {
      setSelectedKey(initialEndpointKey);
    }
    if (initialGroupId || initialEndpointKey) {
      onClearInitialTarget?.();
    }
  }, [initialGroupId, initialEndpointKey, onClearInitialTarget]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return API_GROUPS.filter((g) => selectedGroup === 'all' || g.id === selectedGroup)
      .map((g) => ({
        ...g,
        endpoints: g.endpoints.filter((ep) => {
          if (methodFilter !== 'ALL' && ep.method !== methodFilter) return false;
          if (accessFilter !== 'ALL' && ep.access !== accessFilter) return false;
          if (!q) return true;
          return (
            ep.path.toLowerCase().includes(q) ||
            ep.summary.toLowerCase().includes(q) ||
            ep.method.toLowerCase().includes(q) ||
            (ep.permission || '').toLowerCase().includes(q) ||
            (ep.query || []).some((qp) => qp.toLowerCase().includes(q)) ||
            (ep.body || '').toLowerCase().includes(q)
          );
        }),
      }))
      .filter((g) => g.endpoints.length > 0);
  }, [selectedGroup, search, methodFilter, accessFilter]);

  const filteredEndpointCount = useMemo(
    () => filteredGroups.reduce((acc, g) => acc + g.endpoints.length, 0),
    [filteredGroups]
  );

  const selectedEntry = useMemo<{ ep: ApiEndpointDoc; groupTitle: string } | null>(() => {
    for (const g of API_GROUPS) {
      for (const ep of g.endpoints) {
        if (`${ep.method}:${ep.path}` === selectedKey) {
          return { ep, groupTitle: g.title };
        }
      }
    }
    const firstGroup = filteredGroups[0];
    if (firstGroup && firstGroup.endpoints[0]) {
      return { ep: firstGroup.endpoints[0], groupTitle: firstGroup.title };
    }
    return null;
  }, [selectedKey, filteredGroups]);

  const activeParams = useMemo(
    () => (selectedEntry ? extractPathParams(selectedEntry.ep.path) : []),
    [selectedEntry]
  );

  const handleCopyBaseUrl = () => {
    navigator.clipboard?.writeText(REDACTED_BASE_URL).catch(() => {});
    setCopiedBase(true);
    toast.success('Copied redacted base URL');
    window.setTimeout(() => setCopiedBase(false), 1500);
  };

  const renderInspectorPanel = (ep: ApiEndpointDoc, groupTitle: string) => {
    const params = extractPathParams(ep.path);
    const curlCode = buildRedactedCurl(ep, paramValues);
    const tsCode = buildRedactedTypeScript(ep, paramValues);
    const pyCode = buildRedactedPython(ep, paramValues);
    const respCode = buildRedactedResponsePreview(ep);

    return (
      <motion.div
        key={`${ep.method}:${ep.path}`}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="dc-docs-card rounded-2xl overflow-hidden flex flex-col"
      >
        {/* Inspector Header */}
        <div className="p-4 sm:p-5 border-b border-white/[0.08] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-zinc-400">
              {groupTitle}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${ACCESS_STYLE[ep.access]}`}
            >
              {ep.access === 'Admin' || ep.access === 'Internal' ? (
                <Lock className="w-2.5 h-2.5" />
              ) : (
                <KeyRound className="w-2.5 h-2.5" />
              )}
              <span>{ep.access}</span>
            </span>
          </div>

          <div className="flex items-start gap-2.5">
            <span
              className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold border shrink-0 ${METHOD_CLASS[ep.method]}`}
            >
              {ep.method}
            </span>
            <code className="text-[13.5px] font-mono font-semibold text-white break-all leading-snug pt-0.5">
              {renderFormattedPath(ep.path)}
            </code>
          </div>

          <p className="text-[13px] text-zinc-400 leading-relaxed">{ep.summary}</p>

          {(ep.permission || (ep.query && ep.query.length > 0) || ep.body) && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ep.permission && (
                <span className="px-2 py-0.5 rounded-md dc-docs-panel text-[10.5px] font-mono text-indigo-300">
                  perm: {ep.permission}
                </span>
              )}
              {ep.query && ep.query.length > 0 && (
                <span className="px-2 py-0.5 rounded-md dc-docs-panel text-[10.5px] font-mono text-[#2dd4bf]">
                  query: {ep.query.join(', ')}
                </span>
              )}
              {ep.body && (
                <span className="px-2 py-0.5 rounded-md dc-docs-panel text-[10.5px] font-mono text-amber-300 truncate max-w-full">
                  body: {ep.body}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Interactive Path Parameters Playground */}
        {params.length > 0 && (
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] dc-docs-subpanel space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
                <Sparkles className="w-3 h-3 text-[#f06a6a]" />
                <span>Try Path Parameters (Live Update)</span>
              </span>
              {params.some((p) => paramValues[p]) && (
                <button
                  type="button"
                  onClick={() => setParamValues({})}
                  className="text-[10.5px] font-mono text-[#f06a6a] hover:underline"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {params.map((param) => (
                <label key={param} className="block space-y-1">
                  <span className="text-[10.5px] font-mono text-[#f06a6a]">{`{${param}}`}</span>
                  <input
                    type="text"
                    value={paramValues[param] || ''}
                    onChange={(e) =>
                      setParamValues((prev) => ({ ...prev, [param]: e.target.value }))
                    }
                    placeholder={`<${param}>`}
                    className="dc-docs-input w-full px-2.5 py-1.5 rounded-lg text-xs font-mono"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Radix UI Tabs: Multi-Language Code Console + Response JSON */}
        <div className="p-4 sm:p-5 space-y-3">
          <Tabs.Root
            value={codeTab}
            onValueChange={(v) => setCodeTab(v as 'curl' | 'ts' | 'py' | 'response')}
          >
            <Tabs.List
              aria-label="Code example language"
              className="flex items-center gap-1 p-1 rounded-xl dc-docs-panel mb-3"
            >
              {(
                [
                  { id: 'curl', label: 'cURL' },
                  { id: 'ts', label: 'TypeScript' },
                  { id: 'py', label: 'Python' },
                  { id: 'response', label: 'Response' },
                ] as const
              ).map((t) => (
                <Tabs.Trigger
                  key={t.id}
                  value={t.id}
                  className="flex-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-mono font-semibold text-zinc-400 hover:text-white data-[state=active]:bg-[#f06a6a] data-[state=active]:text-white transition"
                >
                  {t.label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>

            <Tabs.Content value="curl" className="focus:outline-none">
              <CodeBlock
                code={curlCode}
                language="bash"
                label="cURL · Redacted"
                maxHeightClass="max-h-[360px]"
                onCopied={() => toast.success('Copied cURL command')}
              />
            </Tabs.Content>
            <Tabs.Content value="ts" className="focus:outline-none">
              <CodeBlock
                code={tsCode}
                language="typescript"
                label="TypeScript · fetch()"
                maxHeightClass="max-h-[360px]"
                onCopied={() => toast.success('Copied TypeScript snippet')}
              />
            </Tabs.Content>
            <Tabs.Content value="py" className="focus:outline-none">
              <CodeBlock
                code={pyCode}
                language="python"
                label="Python · httpx (HTTP/2)"
                maxHeightClass="max-h-[360px]"
                onCopied={() => toast.success('Copied Python snippet')}
              />
            </Tabs.Content>
            <Tabs.Content value="response" className="focus:outline-none">
              <CodeBlock
                code={respCode}
                language={respCode.startsWith('{') ? 'json' : 'bash'}
                label="Sample Response · Redacted"
                maxHeightClass="max-h-[360px]"
                onCopied={() => toast.success('Copied response payload')}
              />
            </Tabs.Content>
          </Tabs.Root>

          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3 h-3 text-[#2dd4bf]" />
              <span>Secrets &amp; live IPs redacted</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Zap className="w-3 h-3 text-amber-400" />
              <span>{activeParams.length > 0 ? `${activeParams.length} dynamic param` : 'Static route'}</span>
            </span>
          </div>
        </div>
      </motion.div>
    );
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* PANE 1: PINNED STICKY LEFT API DOMAINS RAIL */}
      <aside className="w-full lg:w-60 shrink-0 lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto dc-docs-sidebar py-5 lg:pr-4 lg:border-r lg:border-white/[0.07] space-y-4">
        <div className="space-y-0.5">
          <p className="px-3 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            API Domains
          </p>
          <button
            type="button"
            onClick={() => setSelectedGroup('all')}
            className={`w-full px-3 py-2 rounded-lg flex items-center justify-between text-[13px] font-medium transition border-l-2 ${
              selectedGroup === 'all'
                ? 'border-[#f06a6a] bg-[#f06a6a]/10 text-white font-semibold'
                : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <span>All Endpoints</span>
            <span className="font-mono text-[11px] text-zinc-400">{totalEndpoints}</span>
          </button>
          {API_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setSelectedGroup(g.id)}
              className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] font-medium transition border-l-2 ${
                selectedGroup === g.id
                  ? 'border-[#f06a6a] bg-[#f06a6a]/10 text-white font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <span className="truncate">{g.title}</span>
              <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                {g.endpoints.length}
              </span>
            </button>
          ))}
        </div>

        <div className="dc-docs-card rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
              Base URL
            </span>
            <button
              type="button"
              onClick={handleCopyBaseUrl}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-[#f06a6a] hover:underline"
            >
              {copiedBase ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedBase ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <code className="block text-[11.5px] font-mono text-[#2dd4bf] break-all">
            {REDACTED_BASE_URL}
          </code>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            Real IPs, tokens &amp; vault slugs stay redacted in every snippet.
          </p>
        </div>
      </aside>

      {/* PANE 2 & 3: CENTER ENDPOINT CARDS + RIGHT STICKY LIVE INSPECTOR */}
      <div className="flex-1 min-w-0 w-full py-5 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_440px] gap-6 items-start">
        {/* Center Stream */}
        <div className="min-w-0 space-y-4">
          {/* Filter Bar */}
          <div className="dc-docs-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search routes, parameters, or actions…"
                  className="dc-docs-input w-full pl-9 pr-3 py-2 rounded-xl text-[13px]"
                />
              </div>

              <select
                value={accessFilter}
                onChange={(e) => setAccessFilter(e.target.value as AccessLevel | 'ALL')}
                aria-label="Filter by access level"
                className="dc-docs-input px-3 py-2 rounded-xl text-xs font-medium"
              >
                <option value="ALL">All Access</option>
                <option value="Public">Public</option>
                <option value="User">User</option>
                <option value="Signed URL">Signed URL</option>
                <option value="Admin">Admin</option>
                <option value="Internal">Internal</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg dc-docs-panel">
                {(['ALL', 'GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethodFilter(m)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition ${
                      methodFilter === m ? 'dc-docs-tab-active' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono text-zinc-400">
                {filteredEndpointCount} of {totalEndpoints} endpoints · click to inspect
              </span>
            </div>
          </div>

          {/* Endpoint Cards by Group */}
          {filteredGroups.length === 0 ? (
            <div className="dc-docs-card rounded-2xl p-12 text-center space-y-2">
              <Code2 className="w-7 h-7 text-zinc-500 mx-auto" />
              <p className="dc-docs-heading text-base font-bold text-white">No endpoints found</p>
              <p className="text-xs text-zinc-400">Try clearing your search or method filter.</p>
            </div>
          ) : (
            filteredGroups.map((group) => (
              <section key={group.id} className="space-y-2">
                <div className="px-1 flex items-baseline justify-between gap-2">
                  <div>
                    <h2 className="dc-docs-heading text-[15px] font-bold text-white">
                      {group.title}
                    </h2>
                    <p className="text-xs text-zinc-400">{group.subtitle}</p>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                    {group.endpoints.length}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {group.endpoints.map((ep, idx) => {
                    const rowKey = `${ep.method}:${ep.path}`;
                    const isSelected =
                      selectedEntry &&
                      `${selectedEntry.ep.method}:${selectedEntry.ep.path}` === rowKey;

                    return (
                      <div key={rowKey} className="space-y-2">
                        <button
                          type="button"
                          onClick={() => setSelectedKey(rowKey)}
                          className={`w-full p-3.5 rounded-xl border text-left transition ${
                            isSelected
                              ? 'border-[#f06a6a] bg-[#f06a6a]/[0.07] shadow-[0_0_24px_-14px_rgba(240,106,106,0.65)]'
                              : 'dc-docs-card hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                className={`w-[54px] text-center py-0.5 rounded-md text-[10.5px] font-mono font-bold border shrink-0 ${METHOD_CLASS[ep.method]}`}
                              >
                                {ep.method}
                              </span>
                              <code className="text-[12.5px] font-mono text-white truncate">
                                {renderFormattedPath(ep.path)}
                              </code>
                            </div>
                            <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2 pl-[64px]">
                            <p className="text-xs text-zinc-400 truncate">{ep.summary}</p>
                            <span
                              className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[9.5px] font-mono border shrink-0 ${ACCESS_STYLE[ep.access]}`}
                            >
                              {ep.access}
                            </span>
                          </div>
                        </button>

                        {/* Inline Inspector for Mobile/Tablet (< xl) */}
                        {isSelected && (
                          <div className="xl:hidden">{renderInspectorPanel(ep, group.title)}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>

        {/* PANE 3: RIGHT PINNED STICKY LIVE API INSPECTOR (Desktop xl+) */}
        <aside className="hidden xl:block sticky top-[4.5rem] max-h-[calc(100vh-5.5rem)] overflow-y-auto dc-docs-sidebar">
          {selectedEntry ? (
            renderInspectorPanel(selectedEntry.ep, selectedEntry.groupTitle)
          ) : (
            <div className="dc-docs-card rounded-2xl p-8 text-center text-xs text-zinc-500">
              Select an endpoint to inspect live snippets &amp; response schemas.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
