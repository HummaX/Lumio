import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { useAndroidSafeInsets } from '../../utils/safeArea';
import { LumioModal } from './LumioModal';

interface SafeBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  keyboardAware?: boolean;
  animationType?: 'slide' | 'fade';
  cardStyle?: StyleProp<ViewStyle>;
  showHandle?: boolean;
  children: React.ReactNode;
}

/**
 * Unified Android 15/16 (Pixel 10) edge-to-edge safe bottom sheet primitive.
 * Automatically clears the system navigation bar, optional software keyboard, and renders in-modal toasts.
 */
export const SafeBottomSheet: React.FC<SafeBottomSheetProps> = ({
  visible,
  onClose,
  keyboardAware = false,
  animationType = 'slide',
  cardStyle,
  showHandle = true,
  children,
}) => {
  const insets = useAndroidSafeInsets();
  const sheetBody = (
    <>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View
        style={[
          styles.card,
          cardStyle,
          { paddingBottom: Math.max(insets.bottom + 16, 28) },
        ]}
      >
        {showHandle && <View style={styles.handle} />}
        {children}
      </View>
    </>
  );

  return (
    <LumioModal
      visible={visible}
      transparent
      animationType={animationType}
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {keyboardAware ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.backdrop}
        >
          {sheetBody}
        </KeyboardAvoidingView>
      ) : (
        <View style={styles.backdrop}>{sheetBody}</View>
      )}
    </LumioModal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#131519',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 10,
    maxHeight: '86%',
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    marginBottom: 4,
  },
});
