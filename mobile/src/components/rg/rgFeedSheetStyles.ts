import { StyleSheet } from 'react-native';
import { MIDNIGHT } from '../../theme/palette';
import { FONTS, TABULAR_NUMS } from '../../theme/typography';

export const rgFeedSheetStyles = StyleSheet.create({
  progressDock: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 28,
    gap: 2,
    zIndex: 20,
    elevation: 6,
  },
  progressMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -4,
  },
  progressTimeText: {
    color: MIDNIGHT.textSecondary,
    fontSize: 11,
    fontFamily: FONTS.bold,
    textShadowColor: 'rgba(2, 6, 23, 0.85)',
    textShadowRadius: 4,
    ...TABULAR_NUMS,
  },
  loungeMetaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(229,231,235, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235, 0.45)',
  },
  loungeMetaText: {
    color: MIDNIGHT.cyanSoft,
    fontSize: 9.5,
    fontFamily: FONTS.extrabold,
    letterSpacing: 0.3,
  },
  inlineToast: {
    position: 'absolute',
    top: 90,
    alignSelf: 'center',
    paddingHorizontal: 15,
    paddingVertical: 8.5,
    borderRadius: 999,
    backgroundColor: 'rgba(11, 17, 36, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.44)',
  },
  inlineToastText: {
    color: MIDNIGHT.textPrimary,
    fontSize: 12,
    fontFamily: FONTS.bold,
  },
  loungePillActive: {
    backgroundColor: 'rgba(229,231,235, 0.24)',
    borderColor: 'rgba(229,231,235, 0.58)',
  },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(244, 63, 94, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.5)',
  },
  followBtnActive: {
    backgroundColor: MIDNIGHT.emerald,
    borderColor: '#6ee7b7',
  },
  followBtnText: {
    color: '#fff1f2',
    fontSize: 11,
    fontFamily: FONTS.extrabold,
  },
});
