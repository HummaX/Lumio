import React from 'react';
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Captions, Check, CloudUpload, Download, Heart, Play, Trash2, X } from 'lucide-react-native';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle, formatDuration } from '../../utils/format';

export type VaultSortOption = 'newest' | 'oldest' | 'title' | 'title_desc' | 'largest' | 'smallest';

interface VaultActionSheetsProps {
  actionItem: VideoItem | null;
  sortSheetOpen: boolean;
  sortBy: VaultSortOption;
  sortOptions: Array<{ id: VaultSortOption; label: string }>;
  uploadingDriveId: string | null;
  bottomInset: number;
  styles: any;
  onCloseAction: () => void;
  onPlay: (v: VideoItem) => void;
  onOpenSubtitles: (v: VideoItem) => void;
  onDownloadOffline: (v: VideoItem) => void;
  onUploadToDrive: (v: VideoItem) => void;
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
  styles,
  onCloseAction,
  onPlay,
  onOpenSubtitles,
  onDownloadOffline,
  onUploadToDrive,
  onToggleFavorite,
  onDelete,
  onCloseSort,
  onSelectSort,
}) => (
  <>
    {actionItem && (
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCloseAction} />
        <View style={[styles.sheetCard, { paddingBottom: Math.max(bottomInset + 14, 24) }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetEyebrow}>VAULT ITEM</Text>
              <Text numberOfLines={2} style={styles.sheetTitle}>
                {formatDisplayTitle(actionItem.title)}
              </Text>
              <Text style={styles.sheetMeta}>
                {[
                  actionItem.resolution_tag || 'HD',
                  formatBytes(actionItem.file_size_bytes),
                  formatDuration(Number(actionItem.duration_seconds || 0)),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <TouchableOpacity onPress={onCloseAction} style={styles.iconCircle}>
              <X size={16} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          <View style={styles.sheetActions}>
            <TouchableOpacity
              onPress={() => onPlay(actionItem)}
              style={styles.sheetPrimaryBtn}
              activeOpacity={0.85}
            >
              <Play size={15} color="#090a0b" fill="#090a0b" />
              <Text style={styles.sheetPrimaryText}>Play Video</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                const target = actionItem;
                onCloseAction();
                onOpenSubtitles(target);
              }}
              style={[styles.sheetBtn, { borderColor: 'rgba(167,139,250,0.38)', backgroundColor: 'rgba(139,92,246,0.12)' }]}
              activeOpacity={0.84}
            >
              <Captions size={16} color="#a78bfa" />
              <Text style={[styles.sheetBtnText, { color: '#ede9fe' }]}>Generate Subtitles</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => onDownloadOffline(actionItem)}
              style={styles.sheetBtn}
              activeOpacity={0.84}
            >
              <Download size={16} color="#e5e7eb" />
              <Text style={styles.sheetBtnText}>Save Offline to Phone</Text>
            </TouchableOpacity>

            {actionItem.source !== 'GDRIVE' && (
              <TouchableOpacity
                disabled={uploadingDriveId === actionItem.video_id}
                onPress={() => onUploadToDrive(actionItem)}
                style={styles.sheetBtn}
                activeOpacity={0.84}
              >
                <CloudUpload size={16} color="#f3f4f6" />
                <Text style={styles.sheetBtnText}>
                  {uploadingDriveId === actionItem.video_id
                    ? 'Starting Google Drive Upload...'
                    : 'Upload to Google Drive'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => onToggleFavorite(actionItem)}
              style={styles.sheetBtn}
              activeOpacity={0.84}
            >
              <Heart
                size={16}
                color={actionItem.is_favorite ? '#fb7185' : '#cbd5e1'}
                fill={actionItem.is_favorite ? '#fb7185' : 'none'}
              />
              <Text style={styles.sheetBtnText}>
                {actionItem.is_favorite ? 'Remove from Favorites' : 'Add to Favorites'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => onDelete(actionItem)}
              style={[styles.sheetBtn, styles.sheetDangerBtn]}
              activeOpacity={0.84}
            >
              <Trash2 size={16} color="#fb7185" />
              <Text style={[styles.sheetBtnText, { color: '#fecdd3' }]}>Delete from Vault</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    )}

    {sortSheetOpen && (
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCloseSort} />
        <View style={[styles.sheetCard, { paddingBottom: Math.max(bottomInset + 14, 24) }]}>
          <View style={styles.sheetHandle} />
          <Text style={styles.sheetTitle}>Sort Vault Videos</Text>
          <View style={styles.sheetActions}>
            {sortOptions.map((opt) => {
              const active = sortBy === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => {
                    onSelectSort(opt.id);
                    onCloseSort();
                  }}
                  style={[
                    styles.sheetBtn,
                    active && {
                      borderColor: 'rgba(192,132,252,0.55)',
                      backgroundColor: 'rgba(139,92,246,0.16)',
                    },
                  ]}
                >
                  <Text style={[styles.sheetBtnText, { flex: 1 }, active && { color: '#e9d5ff' }]}>
                    {opt.label}
                  </Text>
                  {active && <Check size={16} color="#c084fc" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    )}
  </>
);
