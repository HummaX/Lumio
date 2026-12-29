import React, { useEffect } from 'react';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Code2, Map as MapIcon, Search, X } from 'lucide-react';
import { API_GROUPS, GUIDE_SECTIONS, HttpMethod } from './docsData';
import { SEEDED_ROADMAP_ITEMS } from './roadmapData';

interface DocsCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJumpGuide: (anchor: string) => void;
  onJumpEndpoint: (groupId: string, key: string) => void;
  onJumpRoadmap: (itemId: string) => void;
}

const METHOD_CLASS: Record<HttpMethod, string> = {
  GET: 'dc-method-get',
  POST: 'dc-method-post',
  PUT: 'dc-method-put',
  PATCH: 'dc-method-patch',
  DELETE: 'dc-method-delete',
};

/** Instant ⌘K / Ctrl+K command palette searching across Guide, API Reference, and Roadmap. */
export const DocsCommandPalette: React.FC<DocsCommandPaletteProps> = ({
  open,
  onOpenChange,
  onJumpGuide,
  onJumpEndpoint,
  onJumpRoadmap,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center pt-[12vh] px-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm"
            onClick={() => onOpenChange(false)}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="relative z-10 w-full max-w-2xl dc-docs-card rounded-2xl overflow-hidden shadow-2xl"
          >
            <Command label="Search Lumio Docs, API & Roadmap">
              <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-3">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <Command.Input
                  autoFocus
                  placeholder="Jump to any API endpoint, guide topic, or roadmap task..."
                  className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none border-0 !border-none !shadow-none !p-0"
                />
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="p-1 rounded-md text-zinc-400 hover:text-white"
                  aria-label="Close search"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <Command.List className="max-h-[58vh] overflow-y-auto p-2 space-y-1">
                <Command.Empty className="py-10 text-center text-xs text-zinc-400">
                  No matching guide sections, endpoints, or roadmap tasks.
                </Command.Empty>

                <Command.Group heading="Guide Sections">
                  {[
                    { id: 'quickstart', title: 'Quick Start in 3 Steps' },
                    { id: 'architecture', title: 'Interactive System Architecture' },
                    { id: 'auth-modes', title: 'Authentication & Error Codes' },
                    ...GUIDE_SECTIONS.map((s) => ({ id: s.id, title: s.title })),
                    { id: 'env-vars', title: 'Environment Variables (.env)' },
                  ].map((item) => (
                    <Command.Item
                      key={item.id}
                      value={`guide ${item.title}`}
                      onSelect={() => {
                        onJumpGuide(item.id);
                        onOpenChange(false);
                      }}
                      className="px-3 py-2 rounded-lg flex items-center gap-2.5 text-[13px] cursor-pointer text-zinc-300"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#2dd4bf] shrink-0" />
                      <span className="truncate">{item.title}</span>
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="API Reference">
                  {API_GROUPS.flatMap((g) =>
                    g.endpoints.map((ep) => {
                      const rowKey = `${ep.method}:${ep.path}`;
                      return (
                        <Command.Item
                          key={rowKey}
                          value={`api ${ep.method} ${ep.path} ${ep.summary} ${g.title}`}
                          onSelect={() => {
                            onJumpEndpoint(g.id, rowKey);
                            onOpenChange(false);
                          }}
                          className="px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-xs cursor-pointer text-zinc-300"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-12 text-center py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${METHOD_CLASS[ep.method]}`}
                            >
                              {ep.method}
                            </span>
                            <code className="font-mono text-white truncate">{ep.path}</code>
                          </div>
                          <span className="text-[11px] text-zinc-500 truncate max-w-[180px] hidden sm:inline">
                            {g.title}
                          </span>
                        </Command.Item>
                      );
                    })
                  )}
                </Command.Group>

                <Command.Group heading="1-Year Roadmap">
                  {SEEDED_ROADMAP_ITEMS.map((rm) => (
                    <Command.Item
                      key={rm.id}
                      value={`roadmap ${rm.title} ${rm.track} ${rm.quarter} ${rm.summary}`}
                      onSelect={() => {
                        onJumpRoadmap(rm.id);
                        onOpenChange(false);
                      }}
                      className="px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-[13px] cursor-pointer text-zinc-300"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <MapIcon className="w-3.5 h-3.5 text-[#f06a6a] shrink-0" />
                        <span className="truncate">{rm.title}</span>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                        {rm.quarter} · M{rm.month}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              </Command.List>

              <div className="px-4 py-2 border-t border-white/[0.08] flex items-center justify-between text-[11px] text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <Code2 className="w-3 h-3" />
                  <span>Select with ↑↓ and Enter</span>
                </span>
                <span>ESC to close</span>
              </div>
            </Command>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
