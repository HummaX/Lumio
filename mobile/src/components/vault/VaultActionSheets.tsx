import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import {
  Captions,
  Check,
  Cloud,
  CloudUpload,
  Download,
  Film,
  Globe,
  Heart,
  Play,
  Trash2,
  X,
} from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle, formatDuration, resolveAbsoluteUrl } from '../../utils/format';
import { MIDNIGHT } from '../../theme/palette';
import { FONTS, TABULAR_NUMS } from '../../theme/typography';

export type VaultSortOption = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';

interface VaultActionSheetsProps {
  actionItem: VideoItem | null;
  sortSheetOpen: boolean;
  sortBy: VaultSortOption;
  sortOptions: Array<{ id: VaultSortOption; label: string }>;
  uploadingDriveId: string | null;
  bottomInset: number;
  serverBase?: string;
  authToken?: string | null;
  onCloseAction: () => void;
  onPlay: (v: VideoItem) => void;
  onOpenSubtitles: (v: VideoItem) => void;
  onDownloadOffline: (v: VideoItem) => void;
  onUploadToDrive: (v: VideoItem) => void;
  onMoveToMain?: (v: VideoItem) => void;
  onToggleFavorite: (v: VideoItem) => void;
  onDelete: (v: VideoItem) => void;
  onCloseSort: () => void;
  onSelectSort: (id: VaultSortOption) => void;
}

export const VaultActionSheets: React.FC<VaultActionSheetsProps> = ({
  actionItem,
  sortSheetOpen,
  sortBy,
  sortOptions,
  uploadingDriveId,
  bottomInset,
  serverBase = '',
  authToken = null,
  onCloseAction,
  onPlay,
  onOpenSubtitles,
  onDownloadOffline,
  onUploadToDrive,
  onMoveToMain,
  onToggleFavorite,
  onDelete,
  onCloseSort,
  onSelectSort,
}) => {
  const posterUri = actionItem
    ? resolveAbsoluteUrl(serverBase, actionItem.poster_url || `/metadata/${actionItem.video_id}/poster.jpg`)
    : null;
  const posterSource = posterUri
    ? {
        uri: posterUri,
        headers:
          authToken && serverBase && posterUri.startsWith(serverBase)
            ? { Authorization: `Bearer ${authToken}` }
            : undefined,
      }
    : null;

  return (
    <>
      {actionItem && (
        <View style={sheetStyles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onCloseAction} />
          <View style={[sheetStyles.card, { paddingBottom: Math.max(bottomInset + 16, 26) }]}>
            <View style={sheetStyles.handle} />

            <View style={sheetStyles.header}>
              <View style={sheetStyles.thumbWrap}>
                {posterSource ? (
                  <Image source={posterSource} style={sheetStyles.thumbImg} contentFit="cover" cachePolicy="memory" />
                ) : (
                  <Film size={20} color="#64748b" />
                )}
              </View>

              <View style={{ flex: 1, gap: 3 }}>
                <Text style={sheetStyles.eyebrow}>VELVET VAULT</Text>
                <Text numberOfLines={2} style={sheetStyles.title}>
                  {formatDisplayTitle(actionItem.title)}
                </Text>
                <View style={sheetStyles.metaRow}>
                  <Text numberOfLines={1} style={sheetStyles.meta}>
                    {[
                      actionItem.resolution_tag || 'HD',
                      formatBytes(actionItem.file_size_bytes),
                      formatDuration(Number(actionItem.duration_seconds || 0)),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {actionItem.has_subtitles ? (
                    <View style={sheetStyles.chipViolet}>
                      <Captions size={9.5} color="#ede9fe" />
                      <Text style={sheetStyles.chipVioletText}>CC</Text>
                    </View>
                  ) : null}
                  {actionItem.source === 'GDRIVE' ? (
                    <View style={sheetStyles.chipEmerald}>
                      <Cloud size={9.5} color="#d1fae5" />
                      <Text style={sheetStyles.chipEmeraldText}>Drive</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <TouchableOpacity onPress={onCloseAction} style={sheetStyles.closeBtn} accessibilityLabel="Close sheet">
                <X size={16} color="#cbd5e1" />
              </TouchableOpacity>
            </View>

            <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={sheetStyles.actions}>
              <TouchableOpacity
                onPress={() => onPlay(actionItem)}
                style={sheetStyles.primaryBtn}
                activeOpacity={0.86}
              >
                <Play size={15} color="#06080e" fill="#06080e" />
                <Text style={sheetStyles.primaryText}>Play Clip</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onOpenSubtitles(target);
                }}
                style={[sheetStyles.rowBtn, sheetStyles.rowBtnViolet]}
                activeOpacity={0.84}
              >
                <View style={[sheetStyles.rowIcon, sheetStyles.rowIconViolet]}>
                  <Captions size={15} color="#c4b5fd" />
                </View>
                <Text style={[sheetStyles.rowText, { color: '#ede9fe' }]}>
                  {actionItem.has_subtitles ? 'Manage / Regenerate Subtitles' : 'Generate AI Subtitles'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => onDownloadOffline(actionItem)}
                style={sheetStyles.rowBtn}
                activeOpacity={0.84}
              >
                <View style={[sheetStyles.rowIcon, sheetStyles.rowIconSky]}>
                  <Download size={15} color="#7dd3fc" />
                </View>
                <Text style={sheetStyles.rowText}>Save Offline to Phone</Text>
              </TouchableOpacity>

              {actionItem.status !== 'REMOTE_ONLY' && (
                <TouchableOpacity
                  disabled={uploadingDriveId === actionItem.video_id}
                  onPress={() => onUploadToDrive(actionItem)}
                  style={sheetStyles.rowBtn}
                  activeOpacity={0.84}
                >
                  <View style={[sheetStyles.rowIcon, sheetStyles.rowIconSky]}>
                    <CloudUpload size={15} color="#7dd3fc" />
                  </View>
                  <Text style={sheetStyles.rowText}>
                    {uploadingDriveId === actionItem.video_id
                      ? 'Checking Google Drive...'
                      : actionItem.source === 'GDRIVE'
                      ? 'Verify / Re-Upload to Drive'
                      : 'Back Up to Google Drive'}
                  </Text>
                </TouchableOpacity>
              )}

              {onMoveToMain && (
                <TouchableOpacity
                  onPress={() => onMoveToMain(actionItem)}
                  style={sheetStyles.rowBtn}
                  activeOpacity={0.84}
                >
                  <View style={[sheetStyles.rowIcon, sheetStyles.rowIconEmerald]}>
                    <Globe size={15} color="#6ee7b7" />
                  </View>
                  <Text style={sheetStyles.rowText}>Move to Main Library</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => onToggleFavorite(actionItem)}
                style={sheetStyles.rowBtn}
                activeOpacity={0.84}
              >
                <View style={[sheetStyles.rowIcon, actionItem.is_favorite ? sheetStyles.rowIconRose : sheetStyles.rowIconNeutral]}>
                  <Heart
                    size={15}
                    color={actionItem.is_favorite ? '#fb7185' : '#cbd5e1'}
                    fill={actionItem.is_favorite ? '#fb7185' : 'none'}
                  />
                </View>
                <Text style={sheetStyles.rowText}>
                  {actionItem.is_favorite ? 'Remove from Favorites' : 'Add to Favorites'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => onDelete(actionItem)}
                style={[sheetStyles.rowBtn, sheetStyles.dangerBtn]}
                activeOpacity={0.84}
              >
                <View style={[sheetStyles.rowIcon, sheetStyles.rowIconRose]}>
                  <Trash2 size={15} color="#fda4af" />
                </View>
                <Text style={[sheetStyles.rowText, { color: '#fecdd3' }]}>Delete from Vault</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      )}

      {sortSheetOpen && (
        <View style={sheetStyles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onCloseSort} />
          <View style={[sheetStyles.card, { paddingBottom: Math.max(bottomInset + 16, 26) }]}>
            <View style={sheetStyles.handle} />
            <View style={sheetStyles.sortHeader}>
              <View>
                <Text style={sheetStyles.eyebrow}>ORDER</Text>
                <Text style={sheetStyles.title}>Sort Vault Clips</Text>
              </View>
              <TouchableOpacity onPress={onCloseSort} style={sheetStyles.closeBtn} accessibilityLabel="Close sort">
                <X size={16} color="#cbd5e1" />
              </TouchableOpacity>
            </View>

            <View style={sheetStyles.actions}>
              {sortOptions.map((opt) => {
                const active = sortBy === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    onPress={() => {
                      onSelectSort(opt.id);
                      onCloseSort();
                    }}
                    style={[sheetStyles.rowBtn, active && sheetStyles.rowBtnViolet]}
                    activeOpacity={0.84}
                  >
                    <Text style={[sheetStyles.rowText, { flex: 1 }, active && { color: '#ede9fe', fontFamily: FONTS.extrabold }]}>
                      {opt.label}
                    </Text>
                    {active ? (
                      <View style={sheetStyles.sortCheck}>
                        <Check size={13} color="#06080e" strokeWidth={3} />
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      )}
    </>
  );
};

const sheetStyles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(4, 5, 9, 0.72)',
    justifyContent: 'flex-end',
    zIndex: 90,
  },
  card: {
    backgroundColor: '#10131e',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.3)',
    paddingHorizontal: 18,
    paddingTop: 10,
    maxHeight: '86%',
    gap: 14,
    shadowColor: '#000000',
    shadowOpacity: 0.65,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: -10 },
    elevation: 22,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(196, 181, 253, 0.35)',
    marginBottom: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sortHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  thumbWrap: {
    width: 52,
    height: 68,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: MIDNIGHT.surfaceElevated,
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImg: { width: '100%', height: '100%' },
  eyebrow: {
    color: '#c084fc',
    fontSize: 9.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 1.4,
  },
  title: {
    color: MIDNIGHT.textPrimary,
    fontSize: 16,
    fontFamily: FONTS.extrabold,
    lineHeight: 20,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  meta: {
    color: MIDNIGHT.textMuted,
    fontSize: 11.5,
    fontFamily: FONTS.semibold,
    ...TABULAR_NUMS,
  },
  chipViolet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(139, 92, 246, 0.28)',
    borderWidth: 1,
    borderColor: 'rgba(196, 181, 253, 0.4)',
  },
  chipVioletText: {
    color: '#ede9fe',
    fontSize: 9,
    fontFamily: FONTS.extrabold,
  },
  chipEmerald: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.4)',
  },
  chipEmeraldText: {
    color: '#d1fae5',
    fontSize: 9,
    fontFamily: FONTS.extrabold,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    gap: 8,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 15,
    backgroundColor: '#e9d5ff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: {
    color: '#06080e',
    fontSize: 14,
    fontFamily: FONTS.extrabold,
  },
  rowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
  },
  rowBtnViolet: {
    backgroundColor: 'rgba(139, 92, 246, 0.16)',
    borderColor: 'rgba(192, 132, 252, 0.44)',
  },
  dangerBtn: {
    backgroundColor: 'rgba(244, 63, 94, 0.1)',
    borderColor: 'rgba(251, 113, 133, 0.34)',
  },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  rowIconViolet: {
    backgroundColor: 'rgba(139, 92, 246, 0.22)',
    borderColor: 'rgba(196, 181, 253, 0.38)',
  },
  rowIconSky: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderColor: 'rgba(125, 211, 252, 0.32)',
  },
  rowIconEmerald: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderColor: 'rgba(52, 211, 153, 0.32)',
  },
  rowIconRose: {
    backgroundColor: 'rgba(244, 63, 94, 0.18)',
    borderColor: 'rgba(251, 113, 133, 0.36)',
  },
  rowIconNeutral: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  rowText: {
    color: MIDNIGHT.textPrimary,
    fontSize: 13.5,
    fontFamily: FONTS.bold,
  },
  sortCheck: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#c084fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
