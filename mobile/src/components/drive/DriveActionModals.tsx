import React from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  Captions,
  Check,
  Copy,
  Download,
  FolderInput,
  HardDriveDownload,
  Info,
  Lock,
  Pencil,
  Play,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react-native';
import { DriveBrowserItem } from '../../types';
import { formatBytes } from '../../utils/format';
import { SafeBottomSheet } from '../ui/SafeBottomSheet';
import { driveStyles as styles } from './driveStyles';

export type DriveSortMode = 'name_asc' | 'name_desc' | 'newest' | 'oldest' | 'largest' | 'smallest';
export type DriveViewType = 'my_drive' | 'recent' | 'starred' | 'shared_with_me' | 'shared' | 'trash' | string;

export const DRIVE_SORT_OPTIONS: Array<{ id: DriveSortMode; label: string }> = [
  { id: 'name_asc', label: 'Name A–Z' },
  { id: 'name_desc', label: 'Name Z–A' },
  { id: 'newest', label: 'Modified (Newest)' },
  { id: 'oldest', label: 'Modified (Oldest)' },
  { id: 'largest', label: 'Size (Largest)' },
  { id: 'smallest', label: 'Size (Smallest)' },
];

interface DriveActionModalsProps {
  activeView: DriveViewType;
  activeFolderName: string;
  accountId: string;
  canVault: boolean;
  actionItem: DriveBrowserItem | null;
  sortSheetOpen: boolean;
  sortBy: DriveSortMode;
  newFolderOpen: boolean;
  newFolderName: string;
  renameTarget: DriveBrowserItem | null;
  renameText: string;
  isDriveVideo: (it: DriveBrowserItem) => boolean;
  getItemAccountId: (it: DriveBrowserItem, fallback: string) => string;
  onCloseAction: () => void;
  onRestore: (it: DriveBrowserItem) => void;
  onDelete: (it: DriveBrowserItem, permanent: boolean) => void;
  onPlayItem: (it: DriveBrowserItem) => void;
  onOpenDetails: (accountId: string, it: DriveBrowserItem) => void;
  onOpenSubtitles: (accountId: string, it: DriveBrowserItem) => void;
  onToggleStar: (it: DriveBrowserItem) => void;
  onStartRename: (it: DriveBrowserItem) => void;
  onStartMove: (accountId: string, it: DriveBrowserItem) => void;
  onDuplicate: (it: DriveBrowserItem) => void;
  onDownloadOffline: (it: DriveBrowserItem) => void;
  onImportToServer: (it: DriveBrowserItem, isHidden: boolean) => void;
  onCloseSort: () => void;
  onSelectSort: (mode: DriveSortMode) => void;
  onCloseNewFolder: () => void;
  onChangeNewFolderName: (val: string) => void;
  onConfirmNewFolder: () => void;
  onCloseRename: () => void;
  onChangeRenameText: (val: string) => void;
  onConfirmRename: () => void;
}

export const DriveActionModals: React.FC<DriveActionModalsProps> = ({
  activeView,
  activeFolderName,
  accountId,
  canVault,
  actionItem,
  sortSheetOpen,
  sortBy,
  newFolderOpen,
  newFolderName,
  renameTarget,
  renameText,
  isDriveVideo,
  getItemAccountId,
  onCloseAction,
  onRestore,
  onDelete,
  onPlayItem,
  onOpenDetails,
  onOpenSubtitles,
  onToggleStar,
  onStartRename,
  onStartMove,
  onDuplicate,
  onDownloadOffline,
  onImportToServer,
  onCloseSort,
  onSelectSort,
  onCloseNewFolder,
  onChangeNewFolderName,
  onConfirmNewFolder,
  onCloseRename,
  onChangeRenameText,
  onConfirmRename,
}) => (
  <>
    {/* Item Action Sheet */}
    <SafeBottomSheet visible={Boolean(actionItem)} onClose={onCloseAction} cardStyle={styles.sheetCard}>
      {actionItem && (
        <>
          <Text numberOfLines={2} style={styles.sheetTitle}>{actionItem.name}</Text>
          <Text style={styles.sheetSub}>
            {actionItem.is_folder ? 'Folder' : formatBytes(actionItem.size)} · {actionItem.mime_type}
          </Text>

          {activeView === 'trash' ? (
            <>
              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onRestore(target);
                }}
                style={styles.sheetBtn}
              >
                <RotateCcw size={16} color="#60a5fa" />
                <Text style={styles.sheetBtnText}>Restore from Trash</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onDelete(target, true);
                }}
                style={[styles.sheetBtn, styles.sheetBtnDanger]}
              >
                <Trash2 size={16} color="#f87171" />
                <Text style={[styles.sheetBtnText, { color: '#fca5a5' }]}>Delete Permanently</Text>
              </TouchableOpacity>
            </>
          ) : (
            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onPlayItem(target);
                }}
                style={styles.sheetBtn}
              >
                <Play size={16} color="#60a5fa" />
                <Text style={styles.sheetBtnText}>
                  {actionItem.is_folder ? 'Open Folder' : isDriveVideo(actionItem) ? 'Stream Video' : 'Open / Download'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  const aid = getItemAccountId(target, accountId);
                  onCloseAction();
                  onOpenDetails(aid, target);
                }}
                style={styles.sheetBtn}
              >
                <Info size={16} color="#60a5fa" />
                <Text style={styles.sheetBtnText}>Details &amp; Link Sharing</Text>
              </TouchableOpacity>

              {isDriveVideo(actionItem) && (
                <TouchableOpacity
                  onPress={() => {
                    const target = actionItem;
                    const aid = getItemAccountId(target, accountId);
                    onCloseAction();
                    onOpenSubtitles(aid, target);
                  }}
                  style={styles.sheetBtn}
                >
                  <Captions size={16} color="#60a5fa" />
                  <Text style={styles.sheetBtnText}>Generate Subtitles (GPU)</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onToggleStar(target);
                }}
                style={styles.sheetBtn}
              >
                <Star size={16} color="#fbbf24" fill={actionItem.starred ? '#fbbf24' : 'none'} />
                <Text style={styles.sheetBtnText}>{actionItem.starred ? 'Remove Star' : 'Add to Starred'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onStartRename(target);
                }}
                style={styles.sheetBtn}
              >
                <Pencil size={16} color="#cbd5e1" />
                <Text style={styles.sheetBtnText}>Rename</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  const aid = getItemAccountId(target, accountId);
                  onCloseAction();
                  onStartMove(aid, target);
                }}
                style={styles.sheetBtn}
              >
                <FolderInput size={16} color="#cbd5e1" />
                <Text style={styles.sheetBtnText}>Move to Folder</Text>
              </TouchableOpacity>

              {!actionItem.is_folder && (
                <>
                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      onCloseAction();
                      onDuplicate(target);
                    }}
                    style={styles.sheetBtn}
                  >
                    <Copy size={16} color="#cbd5e1" />
                    <Text style={styles.sheetBtnText}>Make a Copy</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      onCloseAction();
                      onDownloadOffline(target);
                    }}
                    style={styles.sheetBtn}
                  >
                    <Download size={16} color="#34d399" />
                    <Text style={styles.sheetBtnText}>Download to Phone</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      const target = actionItem;
                      onCloseAction();
                      onImportToServer(target, false);
                    }}
                    style={styles.sheetBtn}
                  >
                    <HardDriveDownload size={16} color="#60a5fa" />
                    <Text style={styles.sheetBtnText}>Save to Server Library</Text>
                  </TouchableOpacity>

                  {canVault && isDriveVideo(actionItem) && (
                    <TouchableOpacity
                      onPress={() => {
                        const target = actionItem;
                        onCloseAction();
                        onImportToServer(target, true);
                      }}
                      style={styles.sheetBtn}
                    >
                      <Lock size={16} color="#d8b4fe" />
                      <Text style={[styles.sheetBtnText, { color: '#e9d5ff' }]}>Save to Private Vault</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              <TouchableOpacity
                onPress={() => {
                  const target = actionItem;
                  onCloseAction();
                  onDelete(target, false);
                }}
                style={[styles.sheetBtn, styles.sheetBtnDanger]}
              >
                <Trash2 size={16} color="#f87171" />
                <Text style={[styles.sheetBtnText, { color: '#fca5a5' }]}>Move to Trash</Text>
              </TouchableOpacity>
            </ScrollView>
          )}
        </>
      )}
    </SafeBottomSheet>

    {/* Sort Sheet */}
    <SafeBottomSheet visible={sortSheetOpen} onClose={onCloseSort} cardStyle={styles.sheetCard}>
      <Text style={styles.sheetTitle}>Sort Drive</Text>
      {DRIVE_SORT_OPTIONS.map((opt) => (
        <TouchableOpacity
          key={opt.id}
          onPress={() => {
            onSelectSort(opt.id);
            onCloseSort();
          }}
          style={[styles.sheetBtn, sortBy === opt.id && styles.accountChipActive]}
        >
          <Text style={[styles.sheetBtnText, { flex: 1 }]}>{opt.label}</Text>
          {sortBy === opt.id && <Check size={16} color="#60a5fa" />}
        </TouchableOpacity>
      ))}
    </SafeBottomSheet>

    {/* New Folder Sheet */}
    <SafeBottomSheet visible={newFolderOpen} onClose={onCloseNewFolder} keyboardAware cardStyle={styles.sheetCard}>
      <Text style={styles.sheetTitle}>New Folder in {activeFolderName}</Text>
      <TextInput
        value={newFolderName}
        onChangeText={onChangeNewFolderName}
        placeholder="Folder name"
        placeholderTextColor="#64748b"
        autoFocus
        style={styles.inputField}
        onSubmitEditing={onConfirmNewFolder}
      />
      <View style={styles.modalRowBtns}>
        <TouchableOpacity onPress={onCloseNewFolder} style={styles.cancelBtn}>
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onConfirmNewFolder} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Create</Text>
        </TouchableOpacity>
      </View>
    </SafeBottomSheet>

    {/* Rename Sheet */}
    <SafeBottomSheet visible={Boolean(renameTarget)} onClose={onCloseRename} keyboardAware cardStyle={styles.sheetCard}>
      <Text style={styles.sheetTitle}>Rename Item</Text>
      <TextInput
        value={renameText}
        onChangeText={onChangeRenameText}
        placeholder="New name"
        placeholderTextColor="#64748b"
        autoFocus
        style={styles.inputField}
        onSubmitEditing={onConfirmRename}
      />
      <View style={styles.modalRowBtns}>
        <TouchableOpacity onPress={onCloseRename} style={styles.cancelBtn}>
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onConfirmRename} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Save</Text>
        </TouchableOpacity>
      </View>
    </SafeBottomSheet>
  </>
);
