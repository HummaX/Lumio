import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Cloud,
  Code2,
  Cpu,
  Database,
  Globe,
  Layers,
  Map as MapIcon,
  MessageSquare,
  Search,
  Send,
  Server,
  Share2,
  Shield,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
  Zap,
} from 'lucide-react-native';
import { LumioModal } from './ui/LumioModal';
import { UserAvatar } from './ui/UserAvatar';
import { useAndroidSafeInsets } from '../utils/safeArea';
import { FONTS, TABULAR_NUMS } from '../theme/typography';
import { api } from '../services/api';
import {
  buildMobileCodeSnippet,
  MOBILE_API_DOCS,
  MOBILE_ARCHITECTURE_TIERS,
  MOBILE_ROADMAP_SEED,
  MOBILE_TRACK_COLORS,
  MobileCommentTag,
  MobileRoadmapComment,
  MobileRoadmapItem,
  MobileRoadmapQuarter,
  MobileRoadmapStatus,
  REDACTED_API_HOST,
} from '../data/mobileDocsRoadmap';

const ARCH_ICONS = [Globe, Zap, Server, Cpu, Database, Cloud];

interface DocsRoadmapModalProps {
  visible: boolean;
  currentUsername: string;
  isAdmin: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

type ModalTab = 'roadmap' | 'docs';
type ApiMethodFilter = 'ALL' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const STATUS_STYLE: Record<
  MobileRoadmapStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  planned: {
    label: 'Planned',
    color: '#818cf8',
    bg: 'rgba(99,102,241,0.14)',
    border: 'rgba(129,140,248,0.32)',
  },
  in_progress: {
    label: 'In Progress',
    color: '#38bdf8',
    bg: 'rgba(56,189,248,0.14)',
    border: 'rgba(56,189,248,0.35)',
  },
  under_review: {
    label: 'Review',
    color: '#fbbf24',
    bg: 'rgba(245,158,11,0.14)',
    border: 'rgba(251,191,36,0.34)',
  },
  shipped: {
    label: 'Completed',
    color: '#34d399',
    bg: 'rgba(16,185,129,0.14)',
    border: 'rgba(52,211,153,0.34)',
  },
  deferred: {
    label: 'Backlog',
    color: '#a1a1aa',
    bg: 'rgba(161,161,170,0.12)',
    border: 'rgba(161,161,170,0.28)',
  },
};

const METHOD_STYLE: Record<string, { color: string; bg: string; border: string }> = {
  GET: { color: '#2dd4bf', bg: 'rgba(45,212,191,0.14)', border: 'rgba(45,212,191,0.35)' },
  POST: { color: '#f06a6a', bg: 'rgba(240,106,106,0.14)', border: 'rgba(240,106,106,0.38)' },
  PUT: { color: '#fbbf24', bg: 'rgba(251,191,36,0.14)', border: 'rgba(251,191,36,0.35)' },
  PATCH: { color: '#c4b5fd', bg: 'rgba(167,139,250,0.14)', border: 'rgba(196,181,253,0.35)' },
  DELETE: { color: '#fb7185', bg: 'rgba(244,63,94,0.14)', border: 'rgba(251,113,133,0.35)' },
};

const TAG_STYLE: Record<MobileCommentTag, { label: string; color: string; bg: string }> = {
  note: { label: 'Note', color: '#cbd5e1', bg: 'rgba(148,163,184,0.16)' },
  idea: { label: 'Idea', color: '#d8b4fe', bg: 'rgba(168,85,247,0.18)' },
  priority: { label: 'Priority', color: '#fcd34d', bg: 'rgba(245,158,11,0.18)' },
  question: { label: 'Question', color: '#7dd3fc', bg: 'rgba(56,189,248,0.18)' },
  blocker: { label: 'Blocker', color: '#fda4af', bg: 'rgba(244,63,94,0.18)' },
};

function shortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const DocsRoadmapModal: React.FC<DocsRoadmapModalProps> = ({
  visible,
  currentUsername,
  isAdmin,
  onClose,
  onNotify,
}) => {
  const insets = useAndroidSafeInsets();
  const [activeTab, setActiveTab] = useState<ModalTab>('roadmap');
  const [loading, setLoading] = useState(false);

  // Roadmap state
  const [customItems, setCustomItems] = useState<MobileRoadmapItem[]>([]);
  const [overrides, setOverrides] = useState<Record<string, Partial<MobileRoadmapItem>>>({});
  const [votes, setVotes] = useState<Record<string, { count: number; voted: boolean }>>({});
  const [commentsByItem, setCommentsByItem] = useState<Record<string, MobileRoadmapComment[]>>({});
  const [quarterFilter, setQuarterFilter] = useState<'ALL' | MobileRoadmapQuarter>('ALL');
  const [roadmapSearch, setRoadmapSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentTag, setCommentTag] = useState<MobileCommentTag>('note');
  const [postingComment, setPostingComment] = useState(false);

  // Docs & API state
  const [selectedArchIdx, setSelectedArchIdx] = useState(0);
  const [apiSearch, setApiSearch] = useState('');
  const [apiMethod, setApiMethod] = useState<ApiMethodFilter>('ALL');
  const [expandedApiKey, setExpandedApiKey] = useState<string | null>('POST:/api/auth/token');
  const [codeLang, setCodeLang] = useState<'curl' | 'ts' | 'py'>('curl');

  const fetchRoadmap = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getRoadmapState();
      setCustomItems((res.custom_items || []) as MobileRoadmapItem[]);
      setOverrides((res.overrides || {}) as Record<string, Partial<MobileRoadmapItem>>);
      setVotes(res.votes || {});
      setCommentsByItem((res.comments_by_item || {}) as Record<string, MobileRoadmapComment[]>);
    } catch {
      // Keep local seed visible when offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setSelectedItemId(null);
      return;
    }
    fetchRoadmap();
  }, [visible, fetchRoadmap]);

  const mergedRoadmap = useMemo<MobileRoadmapItem[]>(() => {
    const seeded = MOBILE_ROADMAP_SEED.map((it) => {
      const ov = overrides[it.id];
      return ov ? { ...it, ...ov } : it;
    });
    return [...customItems, ...seeded];
  }, [customItems, overrides]);

  const selectedItem = useMemo(
    () => (selectedItemId ? mergedRoadmap.find((i) => i.id === selectedItemId) || null : null),
    [mergedRoadmap, selectedItemId]
  );

  const filteredRoadmap = useMemo(() => {
    const q = roadmapSearch.trim().toLowerCase();
    return mergedRoadmap.filter((it) => {
      if (quarterFilter !== 'ALL' && it.quarter !== quarterFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.summary.toLowerCase().includes(q) ||
        it.track.toLowerCase().includes(q)
      );
    });
  }, [mergedRoadmap, quarterFilter, roadmapSearch]);

  const filteredApis = useMemo(() => {
    const q = apiSearch.trim().toLowerCase();
    return MOBILE_API_DOCS.filter((ep) => {
      if (apiMethod !== 'ALL' && ep.method !== apiMethod) return false;
      if (!q) return true;
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.summary.toLowerCase().includes(q) ||
        ep.group.toLowerCase().includes(q)
      );
    });
  }, [apiSearch, apiMethod]);

  const completedCount = useMemo(
    () => mergedRoadmap.filter((i) => i.status === 'shipped').length,
    [mergedRoadmap]
  );

  const handleToggleVote = async (itemId: string) => {
    if (votingId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setVotingId(itemId);
    try {
      const res = await api.toggleRoadmapVote(itemId);
      setVotes((prev) => ({ ...prev, [itemId]: { count: res.count, voted: res.voted } }));
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Vote failed');
    } finally {
      setVotingId(null);
    }
  };

  const handleStatusChange = async (itemId: string, nextStatus: MobileRoadmapStatus) => {
    if (!isAdmin || updatingStatus) return;
    Haptics.selectionAsync().catch(() => {});
    setUpdatingStatus(true);
    try {
      await api.updateRoadmapItem(itemId, { status: nextStatus });
      setOverrides((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] || {}), status: nextStatus } }));
      onNotify?.(`Status updated to ${STATUS_STYLE[nextStatus].label}`);
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Could not update status');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handlePostComment = async () => {
    if (!selectedItem) return;
    const body = commentText.trim();
    if (!body || postingComment) return;
    setPostingComment(true);
    try {
      const res = await api.addRoadmapComment(selectedItem.id, { body, tag: commentTag });
      setCommentsByItem((prev) => ({
        ...prev,
        [selectedItem.id]: [...(prev[selectedItem.id] || []), res.comment],
      }));
      setCommentText('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onNotify?.('Comment posted');
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to post comment');
    } finally {
      setPostingComment(false);
    }
  };

  const handleDeleteComment = async (itemId: string, commentId: string) => {
    try {
      await api.deleteRoadmapComment(commentId);
      setCommentsByItem((prev) => ({
        ...prev,
        [itemId]: (prev[itemId] || []).filter((c) => c.comment_id !== commentId),
      }));
      onNotify?.('Comment deleted');
    } catch (err: unknown) {
      onNotify?.(err instanceof Error ? err.message : 'Could not delete comment');
    }
  };

  const handleShareSnippet = async (title: string, text: string) => {
    try {
      await Share.share({ title, message: text });
    } catch {
      // dismissed
    }
  };

  return (
    <LumioModal visible={visible} transparent={false} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 10),
          },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Top Bar */}
        <View style={styles.topBar}>
          {selectedItem ? (
            <TouchableOpacity
              onPress={() => setSelectedItemId(null)}
              style={styles.iconBtn}
              accessibilityLabel="Back to roadmap"
            >
              <ArrowLeft size={18} color="#f4f4f5" />
            </TouchableOpacity>
          ) : (
            <View style={styles.brandIcon}>
              <MapIcon size={16} color="#ffffff" />
            </View>
          )}

          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {selectedItem ? 'Task Details' : 'Roadmap & API Docs'}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {selectedItem
                ? `${selectedItem.quarter} · Month ${selectedItem.month} · ${selectedItem.track}`
                : loading
                ? 'Syncing live with MongoDB...'
                : `${mergedRoadmap.length} highlights · ${completedCount} completed`}
            </Text>
          </View>

          <TouchableOpacity onPress={onClose} style={styles.iconBtn} accessibilityLabel="Close">
            <X size={18} color="#a1a1aa" />
          </TouchableOpacity>
        </View>

        {/* Segmented Tab Switcher (hidden inside Task Detail) */}
        {!selectedItem && (
          <View style={styles.segmentWrap}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setActiveTab('roadmap');
              }}
              style={[styles.segmentBtn, activeTab === 'roadmap' && styles.segmentBtnActive]}
            >
              <MapIcon size={14} color={activeTab === 'roadmap' ? '#ffffff' : '#a1a1aa'} />
              <Text style={[styles.segmentText, activeTab === 'roadmap' && styles.segmentTextActive]}>
                1-Year Roadmap
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setActiveTab('docs');
              }}
              style={[styles.segmentBtn, activeTab === 'docs' && styles.segmentBtnActive]}
            >
              <Code2 size={14} color={activeTab === 'docs' ? '#ffffff' : '#a1a1aa'} />
              <Text style={[styles.segmentText, activeTab === 'docs' && styles.segmentTextActive]}>
                Guide &amp; API
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ═══════════════════ TASK INSPECTOR VIEW ═══════════════════ */}
        {selectedItem ? (
          <View style={{ flex: 1 }}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.detailScroll}
              showsVerticalScrollIndicator={false}
            >
              {(() => {
                const st = STATUS_STYLE[selectedItem.status] || STATUS_STYLE.planned;
                const voteInfo = votes[selectedItem.id] || { count: 0, voted: false };
                const comments = commentsByItem[selectedItem.id] || [];
                const trackColor = MOBILE_TRACK_COLORS[selectedItem.track] || '#94a3b8';

                return (
                  <>
                    {/* Title & Meta */}
                    <View style={styles.detailHeroCard}>
                      <View style={styles.metaRow}>
                        <View style={[styles.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                          <View style={[styles.dot, { backgroundColor: st.color }]} />
                          <Text style={[styles.pillText, { color: st.color }]}>{st.label}</Text>
                        </View>
                        <View style={styles.priorityPill}>
                          <Text style={styles.priorityPillText}>{selectedItem.priority}</Text>
                        </View>
                        <View style={styles.quarterPill}>
                          <Text style={styles.quarterPillText}>
                            {selectedItem.quarter} · M{selectedItem.month}
                          </Text>
                        </View>
                      </View>

                      <Text style={styles.detailTitle}>{selectedItem.title}</Text>
                      <Text style={styles.detailSummary}>{selectedItem.summary}</Text>

                      <View style={styles.detailFooterRow}>
                        <View style={styles.trackChip}>
                          <View style={[styles.dot, { backgroundColor: trackColor }]} />
                          <Text style={styles.trackChipText}>{selectedItem.track}</Text>
                        </View>

                        <TouchableOpacity
                          onPress={() => handleToggleVote(selectedItem.id)}
                          disabled={votingId === selectedItem.id}
                          style={[styles.voteBtn, voteInfo.voted && styles.voteBtnActive]}
                        >
                          <ThumbsUp size={13} color={voteInfo.voted ? '#f06a6a' : '#d4d4d8'} />
                          <Text
                            style={[
                              styles.voteBtnText,
                              TABULAR_NUMS,
                              voteInfo.voted && { color: '#f06a6a' },
                            ]}
                          >
                            {voteInfo.count}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* Admin Inline Status Switcher */}
                    {isAdmin && (
                      <View style={styles.sectionCard}>
                        <View style={styles.sectionHdrRow}>
                          <Shield size={14} color="#f06a6a" />
                          <Text style={styles.sectionCardTitle}>Admin Status Control</Text>
                          {updatingStatus && <ActivityIndicator size="small" color="#f06a6a" />}
                        </View>
                        <View style={styles.statusGrid}>
                          {(
                            ['planned', 'in_progress', 'under_review', 'shipped', 'deferred'] as MobileRoadmapStatus[]
                          ).map((stKey) => {
                            const active = selectedItem.status === stKey;
                            const meta = STATUS_STYLE[stKey];
                            return (
                              <TouchableOpacity
                                key={stKey}
                                disabled={updatingStatus}
                                onPress={() => handleStatusChange(selectedItem.id, stKey)}
                                style={[
                                  styles.statusChip,
                                  active && { backgroundColor: meta.bg, borderColor: meta.border },
                                ]}
                              >
                                <View style={[styles.dot, { backgroundColor: meta.color }]} />
                                <Text
                                  style={[
                                    styles.statusChipText,
                                    active && { color: meta.color, fontFamily: FONTS.bold },
                                  ]}
                                >
                                  {meta.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    )}

                    {/* Deliverables Checklist */}
                    {selectedItem.deliverables && selectedItem.deliverables.length > 0 && (
                      <View style={styles.sectionCard}>
                        <Text style={styles.sectionCardTitle}>
                          Deliverables ({selectedItem.deliverables.length})
                        </Text>
                        <View style={{ gap: 9 }}>
                          {selectedItem.deliverables.map((d, idx) => (
                            <View key={idx} style={styles.delivRow}>
                              {selectedItem.status === 'shipped' ? (
                                <CheckCircle2 size={15} color="#34d399" style={{ marginTop: 1 }} />
                              ) : selectedItem.status === 'in_progress' ? (
                                <Clock size={15} color="#38bdf8" style={{ marginTop: 1 }} />
                              ) : (
                                <Circle size={15} color="#71717a" style={{ marginTop: 1 }} />
                              )}
                              <Text style={styles.delivText}>{d}</Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}

                    {/* Live Comments Feed */}
                    <View style={styles.sectionCard}>
                      <View style={styles.sectionHdrRow}>
                        <MessageSquare size={14} color="#2dd4bf" />
                        <Text style={styles.sectionCardTitle}>Comments ({comments.length})</Text>
                      </View>

                      {comments.length === 0 ? (
                        <Text style={styles.emptyCommentText}>
                          No comments yet — share an idea, question, or priority note below.
                        </Text>
                      ) : (
                        <View style={{ gap: 10 }}>
                          {comments.map((c) => {
                            const tagMeta = TAG_STYLE[c.tag] || TAG_STYLE.note;
                            const canDelete =
                              isAdmin ||
                              c.author_username.toLowerCase() === currentUsername.toLowerCase();
                            return (
                              <View key={c.comment_id} style={styles.commentCard}>
                                <UserAvatar
                                  avatar={c.author_avatar}
                                  seed={c.author_username}
                                  size={28}
                                  radius={14}
                                />
                                <View style={{ flex: 1, gap: 4 }}>
                                  <View style={styles.commentTopRow}>
                                    <Text numberOfLines={1} style={styles.commentAuthor}>
                                      {c.author_display_name || c.author_username}
                                    </Text>
                                    <View style={[styles.commentTagPill, { backgroundColor: tagMeta.bg }]}>
                                      <Text style={[styles.commentTagText, { color: tagMeta.color }]}>
                                        {tagMeta.label}
                                      </Text>
                                    </View>
                                    <Text style={styles.commentDate}>{shortDate(c.created_at)}</Text>
                                    {canDelete && (
                                      <TouchableOpacity
                                        onPress={() => handleDeleteComment(selectedItem.id, c.comment_id)}
                                        style={{ marginLeft: 'auto', padding: 2 }}
                                      >
                                        <Trash2 size={13} color="#fb7185" />
                                      </TouchableOpacity>
                                    )}
                                  </View>
                                  <Text style={styles.commentBody}>{c.body}</Text>
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  </>
                );
              })()}
            </ScrollView>

            {/* Sticky Bottom Comment Composer */}
            <View style={styles.composerWrap}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.composerTagsRow}
              >
                {(['note', 'idea', 'priority', 'question', 'blocker'] as MobileCommentTag[]).map(
                  (tg) => {
                    const active = commentTag === tg;
                    const meta = TAG_STYLE[tg];
                    return (
                      <TouchableOpacity
                        key={tg}
                        onPress={() => setCommentTag(tg)}
                        style={[
                          styles.composerTagBtn,
                          active && { backgroundColor: meta.bg, borderColor: meta.color },
                        ]}
                      >
                        <Text
                          style={[
                            styles.composerTagText,
                            active && { color: meta.color, fontFamily: FONTS.bold },
                          ]}
                        >
                          {meta.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  }
                )}
              </ScrollView>

              <View style={styles.composerInputRow}>
                <TextInput
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder="Add a comment or idea..."
                  placeholderTextColor="#71717a"
                  style={styles.composerInput}
                  multiline
                  maxLength={1200}
                />
                <TouchableOpacity
                  onPress={handlePostComment}
                  disabled={postingComment || !commentText.trim()}
                  style={[
                    styles.sendBtn,
                    (postingComment || !commentText.trim()) && { opacity: 0.45 },
                  ]}
                >
                  {postingComment ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Send size={15} color="#ffffff" />
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : activeTab === 'roadmap' ? (
          /* ═══════════════════ ROADMAP LIST TAB ═══════════════════ */
          <View style={{ flex: 1 }}>
            <View style={styles.controlsWrap}>
              <View style={styles.searchBox}>
                <Search size={15} color="#71717a" />
                <TextInput
                  value={roadmapSearch}
                  onChangeText={setRoadmapSearch}
                  placeholder="Search roadmap tasks..."
                  placeholderTextColor="#71717a"
                  style={styles.searchInput}
                />
                {roadmapSearch.length > 0 && (
                  <TouchableOpacity onPress={() => setRoadmapSearch('')}>
                    <X size={14} color="#71717a" />
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterPillsRow}
              >
                {(['ALL', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((q) => {
                  const active = quarterFilter === q;
                  return (
                    <TouchableOpacity
                      key={q}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setQuarterFilter(q);
                      }}
                      style={[styles.filterPill, active && styles.filterPillActive]}
                    >
                      <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                        {q === 'ALL' ? 'All Year' : q}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
            >
              {filteredRoadmap.map((item) => {
                const st = STATUS_STYLE[item.status] || STATUS_STYLE.planned;
                const voteInfo = votes[item.id] || { count: 0, voted: false };
                const cCount = (commentsByItem[item.id] || []).length;
                const trackColor = MOBILE_TRACK_COLORS[item.track] || '#94a3b8';

                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.82}
                    onPress={() => setSelectedItemId(item.id)}
                    style={styles.taskCard}
                  >
                    <View style={styles.taskTopRow}>
                      <View style={[styles.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                        <View style={[styles.dot, { backgroundColor: st.color }]} />
                        <Text style={[styles.pillText, { color: st.color }]}>{st.label}</Text>
                      </View>
                      <Text style={[styles.taskMonthLabel, TABULAR_NUMS]}>
                        {item.quarter} · M{item.month}
                      </Text>
                      {item.is_custom && <Sparkles size={13} color="#f06a6a" />}
                      <ChevronRight size={15} color="#52525b" style={{ marginLeft: 'auto' }} />
                    </View>

                    <Text style={styles.taskTitle}>{item.title}</Text>
                    <Text numberOfLines={2} style={styles.taskSummary}>
                      {item.summary}
                    </Text>

                    <View style={styles.taskBottomRow}>
                      <View style={styles.trackChip}>
                        <View style={[styles.dot, { backgroundColor: trackColor }]} />
                        <Text numberOfLines={1} style={styles.trackChipText}>
                          {item.track}
                        </Text>
                      </View>

                      <View style={styles.taskActions}>
                        <TouchableOpacity
                          onPress={() => handleToggleVote(item.id)}
                          style={[styles.miniStatBtn, voteInfo.voted && styles.miniStatBtnActive]}
                        >
                          <ThumbsUp size={12} color={voteInfo.voted ? '#f06a6a' : '#a1a1aa'} />
                          <Text
                            style={[
                              styles.miniStatText,
                              TABULAR_NUMS,
                              voteInfo.voted && { color: '#f06a6a' },
                            ]}
                          >
                            {voteInfo.count}
                          </Text>
                        </TouchableOpacity>
                        <View style={styles.miniStatBtn}>
                          <MessageSquare size={12} color={cCount > 0 ? '#e4e4e7' : '#71717a'} />
                          <Text style={[styles.miniStatText, TABULAR_NUMS]}>{cCount}</Text>
                        </View>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}

              {filteredRoadmap.length === 0 && (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>No matching tasks</Text>
                  <Text style={styles.emptySub}>Try another search term or quarter filter.</Text>
                </View>
              )}
            </ScrollView>
          </View>
        ) : (
          /* ═══════════════════ GUIDE & REDACTED API TAB ═══════════════════ */
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Interactive Architecture (Numbered 01–06 Tactile Selector + Live Inspector) */}
            <View style={styles.archHeaderRow}>
              <View style={styles.sectionHdrRow}>
                <Layers size={15} color="#2dd4bf" />
                <Text style={styles.docsBannerTitle}>Interactive Architecture</Text>
              </View>
              <Text style={styles.archHint}>Tap any tier to inspect</Text>
            </View>

            <View style={styles.archContainer}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.archCardsRow}
              >
                {MOBILE_ARCHITECTURE_TIERS.map((node, idx) => {
                  const Icon = ARCH_ICONS[idx] || Layers;
                  const active = selectedArchIdx === idx;
                  return (
                    <TouchableOpacity
                      key={node.code}
                      activeOpacity={0.85}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setSelectedArchIdx(idx);
                      }}
                      style={[styles.archTile, active && styles.archTileActive]}
                    >
                      <View style={styles.archTileTop}>
                        <Icon size={15} color={active ? '#f06a6a' : '#2dd4bf'} />
                        <Text style={styles.archTileCode}>{node.code}</Text>
                      </View>
                      <Text numberOfLines={1} style={styles.archTileTier}>
                        {node.tier}
                      </Text>
                      <Text numberOfLines={2} style={styles.archTileName}>
                        {node.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {(() => {
                const cur = MOBILE_ARCHITECTURE_TIERS[selectedArchIdx] || MOBILE_ARCHITECTURE_TIERS[0];
                return (
                  <View style={styles.archInspector}>
                    <View style={styles.archInspectorTop}>
                      <View style={styles.archInspectorBadge}>
                        <Text style={styles.archInspectorBadgeText}>{cur.tier}</Text>
                      </View>
                      <Text style={styles.archInspectorTitle}>{cur.name}</Text>
                    </View>
                    <Text style={styles.archInspectorRole}>{cur.role}</Text>
                    <Text style={styles.archSummary}>{cur.summary}</Text>
                  </View>
                );
              })()}
            </View>

            <Text style={styles.docsBannerSub}>
              Redacted host placeholder: {REDACTED_API_HOST} — zero secrets or live IPs exposed.
            </Text>

            {/* Redacted API Reference */}
            <View style={[styles.sectionHdrRow, { marginTop: 14 }]}>
              <Layers size={15} color="#f06a6a" />
              <Text style={styles.docsBannerTitle}>Redacted API Reference</Text>
            </View>

            <View style={styles.searchBox}>
              <Search size={15} color="#71717a" />
              <TextInput
                value={apiSearch}
                onChangeText={setApiSearch}
                placeholder="Search endpoints (e.g. stream, drive, roadmap)..."
                placeholderTextColor="#71717a"
                style={styles.searchInput}
              />
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterPillsRow}
            >
              {(['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as ApiMethodFilter[]).map((m) => {
                const active = apiMethod === m;
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setApiMethod(m)}
                    style={[styles.filterPill, active && styles.filterPillActive]}
                  >
                    <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                      {m}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={{ gap: 8 }}>
              {filteredApis.map((ep) => {
                const key = `${ep.method}:${ep.path}`;
                const open = expandedApiKey === key;
                const mStyle = METHOD_STYLE[ep.method] || METHOD_STYLE.GET;

                return (
                  <View key={key} style={styles.apiCard}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => setExpandedApiKey(open ? null : key)}
                      style={styles.apiHeaderRow}
                    >
                      <View
                        style={[
                          styles.methodBadge,
                          { backgroundColor: mStyle.bg, borderColor: mStyle.border },
                        ]}
                      >
                        <Text style={[styles.methodText, { color: mStyle.color }]}>
                          {ep.method}
                        </Text>
                      </View>
                      <Text numberOfLines={1} style={styles.apiPath}>
                        {ep.path}
                      </Text>
                      {open ? (
                        <ChevronDown size={15} color="#a1a1aa" />
                      ) : (
                        <ChevronRight size={15} color="#71717a" />
                      )}
                    </TouchableOpacity>

                    {open && (
                      <View style={styles.apiBody}>
                        <View style={styles.apiMetaRow}>
                          <Text style={styles.apiGroup}>{ep.group}</Text>
                          <Text style={styles.apiAccess}>{ep.access}</Text>
                        </View>
                        <Text style={styles.apiSummary}>{ep.summary}</Text>

                        <View style={styles.codeCard}>
                          <View style={styles.codeHeader}>
                            <View style={styles.codeLangTabs}>
                              {(
                                [
                                  { id: 'curl', label: 'cURL' },
                                  { id: 'ts', label: 'TS' },
                                  { id: 'py', label: 'Python' },
                                ] as const
                              ).map((lg) => (
                                <TouchableOpacity
                                  key={lg.id}
                                  onPress={() => setCodeLang(lg.id)}
                                  style={[
                                    styles.codeLangPill,
                                    codeLang === lg.id && styles.codeLangPillActive,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.codeLangPillText,
                                      codeLang === lg.id && styles.codeLangPillTextActive,
                                    ]}
                                  >
                                    {lg.label}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                            <TouchableOpacity
                              onPress={() =>
                                handleShareSnippet(ep.path, buildMobileCodeSnippet(ep, codeLang))
                              }
                              style={styles.shareBtn}
                            >
                              <Share2 size={12} color="#2dd4bf" />
                              <Text style={styles.shareBtnText}>Share</Text>
                            </TouchableOpacity>
                          </View>
                          <Text selectable style={styles.codeText}>
                            {buildMobileCodeSnippet(ep, codeLang)}
                          </Text>
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </LumioModal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0e1015',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  brandIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#f06a6a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontFamily: FONTS.extrabold,
    letterSpacing: -0.2,
  },
  headerSub: {
    color: '#94a3b8',
    fontSize: 11.5,
    fontFamily: FONTS.medium,
    marginTop: 1,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    padding: 4,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 6,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    borderRadius: 10,
  },
  segmentBtnActive: {
    backgroundColor: '#f06a6a',
  },
  segmentText: {
    color: '#a1a1aa',
    fontSize: 13,
    fontFamily: FONTS.semibold,
  },
  segmentTextActive: {
    color: '#ffffff',
    fontFamily: FONTS.bold,
  },
  controlsWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 9,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  searchInput: {
    flex: 1,
    color: '#f4f4f5',
    fontSize: 13,
    fontFamily: FONTS.medium,
    paddingVertical: 0,
  },
  filterPillsRow: {
    gap: 7,
    paddingVertical: 2,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  filterPillActive: {
    backgroundColor: 'rgba(240,106,106,0.18)',
    borderColor: 'rgba(240,106,106,0.55)',
  },
  filterPillText: {
    color: '#a1a1aa',
    fontSize: 12,
    fontFamily: FONTS.semibold,
  },
  filterPillTextActive: {
    color: '#fda4af',
    fontFamily: FONTS.bold,
  },
  listContent: {
    padding: 16,
    gap: 10,
    paddingBottom: 28,
  },
  taskCard: {
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#171921',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 8,
  },
  taskTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    borderWidth: 1,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pillText: {
    fontSize: 10.5,
    fontFamily: FONTS.bold,
  },
  taskMonthLabel: {
    color: '#94a3b8',
    fontSize: 11,
    fontFamily: FONTS.semibold,
  },
  taskTitle: {
    color: '#f8fafc',
    fontSize: 14.5,
    fontFamily: FONTS.bold,
    lineHeight: 20,
  },
  taskSummary: {
    color: '#94a3b8',
    fontSize: 12.5,
    fontFamily: FONTS.regular,
    lineHeight: 18,
  },
  taskBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
    gap: 8,
  },
  trackChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  trackChipText: {
    color: '#a1a1aa',
    fontSize: 11.5,
    fontFamily: FONTS.medium,
  },
  taskActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniStatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  miniStatBtnActive: {
    backgroundColor: 'rgba(240,106,106,0.16)',
  },
  miniStatText: {
    color: '#d4d4d8',
    fontSize: 11.5,
    fontFamily: FONTS.bold,
  },
  detailScroll: {
    padding: 16,
    gap: 12,
    paddingBottom: 24,
  },
  detailHeroCard: {
    borderRadius: 18,
    padding: 16,
    backgroundColor: '#171921',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
  },
  priorityPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: 'rgba(240,106,106,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(240,106,106,0.35)',
  },
  priorityPillText: {
    color: '#f06a6a',
    fontSize: 10.5,
    fontFamily: FONTS.bold,
  },
  quarterPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  quarterPillText: {
    color: '#cbd5e1',
    fontSize: 10.5,
    fontFamily: FONTS.semibold,
  },
  detailTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontFamily: FONTS.extrabold,
    lineHeight: 24,
  },
  detailSummary: {
    color: '#cbd5e1',
    fontSize: 13.5,
    fontFamily: FONTS.regular,
    lineHeight: 20,
  },
  detailFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  voteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  voteBtnActive: {
    backgroundColor: 'rgba(240,106,106,0.16)',
    borderColor: 'rgba(240,106,106,0.4)',
  },
  voteBtnText: {
    color: '#f4f4f5',
    fontSize: 12.5,
    fontFamily: FONTS.bold,
  },
  sectionCard: {
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#171921',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 10,
  },
  sectionHdrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sectionCardTitle: {
    color: '#f4f4f5',
    fontSize: 13,
    fontFamily: FONTS.bold,
  },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  statusChipText: {
    color: '#cbd5e1',
    fontSize: 11.5,
    fontFamily: FONTS.medium,
  },
  delivRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  delivText: {
    flex: 1,
    color: '#e4e4e7',
    fontSize: 13,
    fontFamily: FONTS.regular,
    lineHeight: 18,
  },
  emptyCommentText: {
    color: '#71717a',
    fontSize: 12.5,
    fontFamily: FONTS.regular,
  },
  commentCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.035)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  commentTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  commentAuthor: {
    color: '#f4f4f5',
    fontSize: 12,
    fontFamily: FONTS.bold,
    maxWidth: 120,
  },
  commentTagPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
  },
  commentTagText: {
    fontSize: 10,
    fontFamily: FONTS.bold,
  },
  commentDate: {
    color: '#71717a',
    fontSize: 10.5,
    fontFamily: FONTS.medium,
  },
  commentBody: {
    color: '#d4d4d8',
    fontSize: 13,
    fontFamily: FONTS.regular,
    lineHeight: 18,
  },
  composerWrap: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    backgroundColor: '#13151d',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  composerTagsRow: {
    gap: 6,
  },
  composerTagBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  composerTagText: {
    color: '#a1a1aa',
    fontSize: 11,
    fontFamily: FONTS.medium,
  },
  composerInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  composerInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 90,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    color: '#f8fafc',
    fontSize: 13,
    fontFamily: FONTS.regular,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#f06a6a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docsIntroBanner: {
    borderRadius: 16,
    padding: 14,
    backgroundColor: 'rgba(45,212,191,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(45,212,191,0.24)',
    gap: 5,
  },
  docsBannerTitle: {
    color: '#f8fafc',
    fontSize: 14.5,
    fontFamily: FONTS.extrabold,
  },
  docsBannerSub: {
    color: '#94a3b8',
    fontSize: 12,
    fontFamily: FONTS.regular,
    lineHeight: 17,
  },
  archHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  archHint: {
    color: '#71717a',
    fontSize: 11,
    fontFamily: FONTS.medium,
  },
  archContainer: {
    borderRadius: 18,
    padding: 12,
    backgroundColor: '#13161f',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 11,
  },
  archCardsRow: {
    gap: 8,
  },
  archTile: {
    width: 132,
    padding: 11,
    borderRadius: 13,
    backgroundColor: '#181c26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 4,
  },
  archTileActive: {
    borderColor: '#f06a6a',
    backgroundColor: 'rgba(240,106,106,0.1)',
  },
  archTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  archTileCode: {
    color: '#71717a',
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  archTileTier: {
    color: '#94a3b8',
    fontSize: 9.5,
    fontFamily: FONTS.bold,
    letterSpacing: 0.6,
  },
  archTileName: {
    color: '#ffffff',
    fontSize: 12,
    fontFamily: FONTS.bold,
    lineHeight: 16,
  },
  archInspector: {
    borderRadius: 13,
    padding: 12,
    backgroundColor: '#181c26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 5,
  },
  archInspectorTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  archInspectorBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    backgroundColor: 'rgba(240,106,106,0.16)',
  },
  archInspectorBadgeText: {
    color: '#f06a6a',
    fontSize: 9.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 0.5,
  },
  archInspectorTitle: {
    color: '#ffffff',
    fontSize: 14,
    fontFamily: FONTS.extrabold,
  },
  archInspectorRole: {
    color: '#2dd4bf',
    fontSize: 11,
    fontFamily: FONTS.semibold,
  },
  codeLangTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  codeLangPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  codeLangPillActive: {
    backgroundColor: '#f06a6a',
  },
  codeLangPillText: {
    color: '#94a3b8',
    fontSize: 10,
    fontFamily: FONTS.bold,
  },
  codeLangPillTextActive: {
    color: '#ffffff',
  },
  archSummary: {
    color: '#cbd5e1',
    fontSize: 12,
    fontFamily: FONTS.regular,
    lineHeight: 17,
    marginTop: 2,
  },
  apiCard: {
    borderRadius: 14,
    backgroundColor: '#171921',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  apiHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  methodBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    minWidth: 48,
    alignItems: 'center',
  },
  methodText: {
    fontSize: 10.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 0.4,
  },
  apiPath: {
    flex: 1,
    color: '#f4f4f5',
    fontSize: 12.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  apiBody: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
    gap: 8,
  },
  apiMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  apiGroup: {
    color: '#94a3b8',
    fontSize: 11,
    fontFamily: FONTS.semibold,
  },
  apiAccess: {
    color: '#2dd4bf',
    fontSize: 11,
    fontFamily: FONTS.bold,
  },
  apiSummary: {
    color: '#d4d4d8',
    fontSize: 12.5,
    fontFamily: FONTS.regular,
    lineHeight: 18,
  },
  codeCard: {
    borderRadius: 11,
    backgroundColor: '#090b10',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  codeLang: {
    color: '#94a3b8',
    fontSize: 10.5,
    fontFamily: FONTS.bold,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(45,212,191,0.12)',
  },
  shareBtnText: {
    color: '#2dd4bf',
    fontSize: 10.5,
    fontFamily: FONTS.bold,
  },
  codeText: {
    color: '#cbd5e1',
    fontSize: 11.5,
    lineHeight: 17,
    padding: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  emptyBox: {
    paddingVertical: 36,
    alignItems: 'center',
    gap: 4,
  },
  emptyTitle: {
    color: '#f4f4f5',
    fontSize: 14,
    fontFamily: FONTS.bold,
  },
  emptySub: {
    color: '#71717a',
    fontSize: 12,
    fontFamily: FONTS.regular,
  },
});
