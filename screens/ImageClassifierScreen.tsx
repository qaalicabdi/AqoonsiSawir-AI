import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    Animated,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    Share,
    StyleSheet,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ThemedText } from '@/components/themed-text';
import { useThemeColor } from '@/hooks/use-theme-color';
import {
    classifyImageWithGemini,
    type SupportedImageMimeType,
} from '@/services/api';

const ACCEPTED_MIME: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function guessMimeTypeFromUri(uri: string): SupportedImageMimeType | null {
  const lower = uri.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

function toastError(message: string) {
  Toast.show({
    type: 'error',
    text1: 'Error',
    text2: message,
  });
}

export default function ImageClassifierScreen() {
  const backgroundColor = useThemeColor({ light: '#ffffff', dark: '#0f172a' }, 'background');
  const cardColor = useThemeColor({}, 'card');
  const cardBorderColor = useThemeColor({}, 'cardBorder');
  const tintColor = useThemeColor({}, 'tint');
  const modalOverlayColor = useThemeColor(
    { light: 'rgba(2,6,23,0.25)', dark: 'rgba(0,0,0,0.6)' },
    'background'
  );
  const insets = useSafeAreaInsets();
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<SupportedImageMimeType | null>(null);

  const [isImageSourceModalOpen, setIsImageSourceModalOpen] = useState(false);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [pendingPermissionSource, setPendingPermissionSource] = useState<
    'camera' | 'library' | null
  >(null);

  const [isLoading, setIsLoading] = useState(false);
  const [resultText, setResultText] = useState<string>('');

  const resultAnim = useRef(new Animated.Value(0)).current;
  // Used only for subtle scale animation; preview container should always be visible.
  const previewAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(previewAnim, {
      toValue: imageUri ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [imageUri, previewAnim]);

  useEffect(() => {
    if (!resultText) {
      resultAnim.setValue(0);
      return;
    }

    resultAnim.setValue(0);
    Animated.timing(resultAnim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    }).start();
  }, [resultText, resultAnim]);

  const isReadyToClassify = useMemo(() => {
    return Boolean(imageUri && imageBase64 && imageMimeType);
  }, [imageUri, imageBase64, imageMimeType]);

  async function launchPicker(source: 'camera' | 'library') {
    const pickerFn =
      source === 'camera'
        ? ImagePicker.launchCameraAsync
        : ImagePicker.launchImageLibraryAsync;

    const res = await pickerFn({
      mediaTypes: 'images',
      base64: true,
      quality: 0.8,
      allowsEditing: false,
    });

    if (res.canceled) return;

    const asset = res.assets?.[0];
    if (!asset?.uri || !asset.base64) {
      toastError('Could not read the selected image.');
      return;
    }

    const mimeFromAsset =
      typeof asset.mimeType === 'string' && ACCEPTED_MIME.has(asset.mimeType)
        ? (asset.mimeType as SupportedImageMimeType)
        : null;

    const mimeFromUri = guessMimeTypeFromUri(asset.uri);
    const mime = mimeFromAsset ?? mimeFromUri;

    if (!mime) {
      toastError('Unsupported file type. Use jpg, jpeg, png, or webp.');
      return;
    }

    setImageUri(asset.uri);
    setImageBase64(asset.base64);
    setImageMimeType(mime);
    setResultText('');
  }

  async function getPermissionStatus(source: 'camera' | 'library') {
    return source === 'camera'
      ? ImagePicker.getCameraPermissionsAsync()
      : ImagePicker.getMediaLibraryPermissionsAsync();
  }

  async function requestPermission(source: 'camera' | 'library') {
    return source === 'camera'
      ? ImagePicker.requestCameraPermissionsAsync()
      : ImagePicker.requestMediaLibraryPermissionsAsync();
  }

  async function startPickFlow(source: 'camera' | 'library') {
    const existing = await getPermissionStatus(source);
    if (existing.granted) {
      await launchPicker(source);
      return;
    }

    setPendingPermissionSource(source);
    setIsPermissionModalOpen(true);
  }

  function onSelectImage() {
    setIsImageSourceModalOpen(true);
  }

  function closeImageSourceModal() {
    setIsImageSourceModalOpen(false);
  }

  function closePermissionModal() {
    setIsPermissionModalOpen(false);
    setPendingPermissionSource(null);
  }

  async function onPickFromModal(source: 'camera' | 'library') {
    closeImageSourceModal();
    await startPickFlow(source);
  }

  async function onConfirmPermission() {
    const source = pendingPermissionSource;
    if (!source) return;

    closePermissionModal();

    const perm = await requestPermission(source);
    if (!perm.granted) {
      toastError(source === 'camera' ? 'Camera permission is required.' : 'Gallery permission is required.');
      return;
    }

    await launchPicker(source);
  }

  async function onClassify() {
    if (!imageBase64 || !imageMimeType) return;

    setIsLoading(true);
    try {
      const res = await classifyImageWithGemini({
        base64Data: imageBase64,
        mimeType: imageMimeType,
      });
      setResultText(res.text);
    } catch (e: any) {
      if (__DEV__) {
        // Safe to share: does not include the API key.
        console.error('[AqoonsiSawir AI] Gemini classify failed', e);
      }
      toastError(e?.message || 'Failed to classify image.');
    } finally {
      setIsLoading(false);
    }
  }

  async function onCopyResult() {
    if (!resultText) return;
    await Clipboard.setStringAsync(resultText);
    Toast.show({ type: 'success', text1: 'Copied', text2: 'Result copied to clipboard.' });
  }

  async function onShareResult() {
    if (!resultText) return;

    try {
      await Share.share({
        message: resultText,
        title: 'AqoonsiSawir AI Result',
      });
    } catch (e: any) {
      // Share can be cancelled; don't show an error toast for user cancellation.
      if (Platform.OS !== 'web') return;
      toastError(e?.message || 'Failed to share.');
    }
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor }]} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingBottom: 28 + insets.bottom }]}
        keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <ThemedText type="title" style={styles.title}>
            AqoonsiSawir AI
          </ThemedText>
          <ThemedText style={styles.subtitle}>
            Select an image and let AqoonsiSawir AI describe it.
          </ThemedText>
        </View>

        <PrimaryButton onPress={onSelectImage} disabled={isLoading}>
          Select Image
        </PrimaryButton>

        <Animated.View
          style={[
            styles.previewWrap,
            {
              transform: [
                {
                  scale: previewAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, 1.01],
                  }),
                },
              ],
            },
          ]}>
          <Card>
            <View style={styles.previewContainer}>
              {imageUri ? (
                <Image
                  source={{ uri: imageUri }}
                  style={styles.previewImage}
                  contentFit="cover"
                />
              ) : (
                <View style={styles.previewPlaceholder}>
                  <ThemedText style={styles.placeholderText}>
                    Image preview will appear here
                  </ThemedText>
                </View>
              )}
            </View>
          </Card>
        </Animated.View>

        <PrimaryButton
          onPress={onClassify}
          disabled={!isReadyToClassify}
          loading={isLoading}
          style={styles.classifyButton}>
          {isLoading ? 'Classifying…' : 'Classify Image'}
        </PrimaryButton>

        <Animated.View
          style={{
            opacity: resultAnim,
            transform: [
              {
                translateY: resultAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [8, 0],
                }),
              },
            ],
          }}>
          {Boolean(resultText) && (
            <Card style={styles.resultCard}>
              <View style={styles.resultHeader}>
                <ThemedText type="subtitle" style={styles.resultTitle}>
                  Classification Result
                </ThemedText>

                <View style={styles.resultActions}>
                  <PrimaryButton onPress={onCopyResult} style={styles.smallButton}>
                    Copy
                  </PrimaryButton>
                  <PrimaryButton onPress={onShareResult} style={styles.smallButton}>
                    Share
                  </PrimaryButton>
                </View>
              </View>

              <ThemedText style={styles.resultText}>{resultText}</ThemedText>
            </Card>
          )}
        </Animated.View>
      </ScrollView>

      <Modal
        visible={isImageSourceModalOpen}
        transparent
        animationType="fade"
        onRequestClose={closeImageSourceModal}>
        <Pressable
          style={[styles.modalBackdrop, { backgroundColor: modalOverlayColor }]}
          onPress={closeImageSourceModal}>
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.modalSheet, { paddingBottom: 16 + insets.bottom }]}>
            <Card>
              <View style={styles.modalHeader}>
                <ThemedText type="subtitle">Select Image</ThemedText>
                <ThemedText style={styles.modalSubtitle}>
                  Choose an image source
                </ThemedText>
              </View>

              <View style={styles.modalActions}>
                <PrimaryButton
                  onPress={() => onPickFromModal('camera')}
                  disabled={isLoading}>
                  Camera
                </PrimaryButton>
                <PrimaryButton
                  onPress={() => onPickFromModal('library')}
                  disabled={isLoading}>
                  Gallery
                </PrimaryButton>
                <PrimaryButton
                  onPress={closeImageSourceModal}
                  disabled={isLoading}
                  variant="outline">
                  Cancel
                </PrimaryButton>
              </View>
            </Card>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={isPermissionModalOpen}
        transparent
        animationType="fade"
        onRequestClose={closePermissionModal}>
        <Pressable
          style={[styles.modalBackdrop, { backgroundColor: modalOverlayColor }]}
          onPress={closePermissionModal}>
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.modalSheet, { paddingBottom: 16 + insets.bottom }]}>
            <Card>
              <View style={styles.modalHeader}>
                <ThemedText type="subtitle">Permission needed</ThemedText>
                <ThemedText style={styles.modalSubtitle}>
                  {pendingPermissionSource === 'camera'
                    ? 'We need camera access so you can take a photo.'
                    : 'We need photo access so you can select an image.'}
                </ThemedText>
              </View>

              <View style={styles.modalActions}>
                <PrimaryButton onPress={onConfirmPermission} disabled={isLoading}>
                  Continue
                </PrimaryButton>
                <PrimaryButton
                  onPress={closePermissionModal}
                  disabled={isLoading}
                  variant="outline">
                  Not now
                </PrimaryButton>
              </View>
            </Card>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
  },
  header: {
    gap: 6,
    marginTop: 8,
  },
  title: {
    fontSize: 34,
    lineHeight: 36,
  },
  subtitle: {
    opacity: 0.85,
  },
  previewWrap: {
    marginTop: 4,
  },
  previewContainer: {
    overflow: 'hidden',
    borderRadius: 14,
    height: 220,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  placeholderText: {
    textAlign: 'center',
    opacity: 0.7,
  },
  classifyButton: {
    marginTop: 2,
  },
  resultCard: {
    marginTop: 4,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 10,
  },
  resultTitle: {
    flex: 1,
  },
  resultActions: {
    flexDirection: 'row',
    gap: 10,
  },
  smallButton: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  resultText: {
    lineHeight: 22,
  },

  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  modalSheet: {
    width: '100%',
  },
  modalHeader: {
    gap: 6,
    marginBottom: 12,
  },
  modalSubtitle: {
    opacity: 0.8,
  },
  modalActions: {
    gap: 10,
  },
});
