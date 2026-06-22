import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import * as ImageManipulator from 'expo-image-manipulator';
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
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';

import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ThemedText } from '@/components/themed-text';
import { useThemeColor } from '@/hooks/use-theme-color';
import {
  analyzeImageWithGemini,
  type ImageAnalysisResult,
  type SupportedImageMimeType,
} from '@/services/api';

const ACCEPTED_MIME: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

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

export default function ImageClassifierScreen({
  mode,
}: {
  // Optional legacy prop; the app now runs one combined analysis flow.
  mode?: 'classify' | 'detect';
} = {}) {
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

  const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);

  const zoomScale = useSharedValue(1);
  const savedZoomScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const [isImageSourceModalOpen, setIsImageSourceModalOpen] = useState(false);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [pendingPermissionSource, setPendingPermissionSource] = useState<
    'camera' | 'library' | null
  >(null);

  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<ImageAnalysisResult | null>(null);

  const hasDataToReset = Boolean(imageUri || imageBase64 || imageMimeType || result);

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
    if (!result) {
      resultAnim.setValue(0);
      return;
    }

    resultAnim.setValue(0);
    Animated.timing(resultAnim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    }).start();
  }, [result, resultAnim]);

  const isReadyToClassify = useMemo(() => {
    return Boolean(imageUri && imageBase64 && imageMimeType);
  }, [imageUri, imageBase64, imageMimeType]);

  async function launchPicker(source: 'camera' | 'library') {
    const pickerFn =
      source === 'camera'
        ? ImagePicker.launchCameraAsync
        : ImagePicker.launchImageLibraryAsync;

    // Request only the URI from the picker; we'll downscale & get base64 via ImageManipulator.
    const res = await pickerFn({
      mediaTypes: 'images',
      base64: false,
      quality: 0.9,
      allowsEditing: false,
    });

    if (res.canceled) return;

    const asset = res.assets?.[0];
    if (!asset?.uri) {
      toastError('Could not read the selected image.');
      return;
    }

    // Estimate and downscale on-device to reduce upload size and speed up Gemini.
    try {
      const TARGET_MAX_DIM = 1024; // max width/height in pixels
      const actions: any[] = [];

      const width = typeof asset.width === 'number' ? asset.width : undefined;
      const height = typeof asset.height === 'number' ? asset.height : undefined;

      if (width && height) {
        const maxDim = Math.max(width, height);
        if (maxDim > TARGET_MAX_DIM) {
          const ratio = TARGET_MAX_DIM / maxDim;
          actions.push({ resize: { width: Math.round(width * ratio), height: Math.round(height * ratio) } });
        }
      } else {
        // if dimensions missing, still attempt a conservative resize to TARGET_MAX_DIM width
        actions.push({ resize: { width: TARGET_MAX_DIM } });
      }

      const manip = await ImageManipulator.manipulateAsync(
        asset.uri,
        actions,
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      if (!manip || !manip.base64) {
        toastError('Failed to process image before upload.');
        return;
      }

      setImageUri(manip.uri ?? asset.uri);
      setImageBase64(manip.base64);
      setImageMimeType('image/jpeg');
      setResult(null);
    } catch (err: any) {
      console.error('Image manipulation failed', err);
      toastError('Failed to process image. Try a smaller image or retry.');
    }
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

  function onReset() {
    if (isPreviewModalOpen) {
      closePreviewModal();
    }

    setImageUri(null);
    setImageBase64(null);
    setImageMimeType(null);
    setResult(null);
  }

  function openPreviewModal() {
    if (!imageUri) return;

    zoomScale.value = 1;
    savedZoomScale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;

    setIsPreviewModalOpen(true);
  }

  function closePreviewModal() {
    setIsPreviewModalOpen(false);

    zoomScale.value = 1;
    savedZoomScale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;
  }

  const pinchGesture = useMemo(() => {
    return Gesture.Pinch()
      .onUpdate((e) => {
        zoomScale.value = clamp(savedZoomScale.value * e.scale, 1, 4);
      })
      .onEnd(() => {
        savedZoomScale.value = zoomScale.value;
        if (zoomScale.value <= 1.02) {
          zoomScale.value = withTiming(1, { duration: 160 });
          savedZoomScale.value = 1;
          translateX.value = withTiming(0, { duration: 160 });
          translateY.value = withTiming(0, { duration: 160 });
          savedTranslateX.value = 0;
          savedTranslateY.value = 0;
        }
      });
  }, [savedZoomScale, savedTranslateX, savedTranslateY, translateX, translateY, zoomScale]);

  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .onBegin(() => {
        savedTranslateX.value = translateX.value;
        savedTranslateY.value = translateY.value;
      })
      .onUpdate((e) => {
        if (zoomScale.value <= 1.01) return;
        translateX.value = savedTranslateX.value + e.translationX;
        translateY.value = savedTranslateY.value + e.translationY;
      })
      .onEnd(() => {
        if (zoomScale.value <= 1.02) {
          translateX.value = withTiming(0, { duration: 160 });
          translateY.value = withTiming(0, { duration: 160 });
          savedTranslateX.value = 0;
          savedTranslateY.value = 0;
        }
      });
  }, [savedTranslateX, savedTranslateY, translateX, translateY, zoomScale]);

  const combinedGesture = useMemo(() => {
    return Gesture.Simultaneous(panGesture, pinchGesture);
  }, [panGesture, pinchGesture]);

  const zoomStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: zoomScale.value },
      ],
    };
  }, [translateX, translateY, zoomScale]);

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
      const res = await analyzeImageWithGemini({
        base64Data: imageBase64,
        mimeType: imageMimeType,
      });
      setResult(res);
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
    if (!result) return;

    const formatted = formatResultForSharing(result);
    await Clipboard.setStringAsync(formatted);
    Toast.show({ type: 'success', text1: 'Copied', text2: 'Result copied to clipboard.' });
  }

  async function onShareResult() {
    if (!result) return;

    try {
      await Share.share({
        message: formatResultForSharing(result),
        title: 'AqoonsiSawir AI Result',
      });
    } catch (e: any) {
      // Share can be cancelled; don't show an error toast for user cancellation.
      if (Platform.OS !== 'web') return;
      toastError(e?.message || 'Failed to share.');
    }
  }

  function formatResultForSharing(r: ImageAnalysisResult): string {
    const objects = r.objects.length > 0 ? r.objects : ['Unknown'];
    const reasons = r.authenticity.reasons.length > 0 ? r.authenticity.reasons : ['No reasons returned.'];

    return [
      'AqoonsiSawir AI',
      '',
      'Object:',
      ...objects.map((x) => `- ${x}`),
      `Scene: ${r.scene || 'Unknown'}`,
      `Authenticity: ${r.authenticity.label}`,
      'Reasons:',
      ...reasons.map((x) => `- ${x}`),
    ].join('\n');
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
            Detect objects, describe the scene, and estimate authenticity (AI-generated or real).
          </ThemedText>
        </View>

        <PrimaryButton onPress={onSelectImage} disabled={isLoading}>
          Select Image
        </PrimaryButton>

        <PrimaryButton
          onPress={onReset}
          disabled={isLoading || !hasDataToReset}
          variant="outline"
          style={styles.resetButton}>
          Reload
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
                <Pressable
                  onPress={openPreviewModal}
                  accessibilityRole="button"
                  accessibilityLabel="Open full-screen image preview"
                  style={styles.previewPressable}>
                  <Image
                    source={{ uri: imageUri }}
                    style={styles.previewImage}
                    contentFit="contain"
                  />
                </Pressable>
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
          {isLoading ? 'Analyzing…' : 'Analyze Image'}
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
          {Boolean(result) && (
            <Card style={styles.resultCard}>
              <View style={styles.resultHeader}>
                <ThemedText type="subtitle" style={styles.resultTitle}>
                  Result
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

              {result ? (
                <View style={styles.sections}>
                  <View style={styles.section}>
                    <ThemedText type="defaultSemiBold" style={styles.sectionLabel}>
                      Object
                    </ThemedText>
                    {result.objects.length > 0 ? (
                      <View style={styles.bullets}>
                        {result.objects.slice(0, 12).map((obj) => (
                          <ThemedText key={obj} style={styles.bulletItem}>
                            • {obj}
                          </ThemedText>
                        ))}
                      </View>
                    ) : (
                      <ThemedText style={styles.resultText}>Unknown</ThemedText>
                    )}
                  </View>

                  <View style={styles.section}>
                    <ThemedText type="defaultSemiBold" style={styles.sectionLabel}>
                      Scene
                    </ThemedText>
                    <ThemedText style={styles.resultText}>{result.scene || 'Unknown'}</ThemedText>
                  </View>

                  <View style={styles.section}>
                    <ThemedText type="defaultSemiBold" style={styles.sectionLabel}>
                      Authenticity
                    </ThemedText>
                    <ThemedText style={styles.resultText}>
                      <ThemedText type="defaultSemiBold" style={styles.authLabel}>
                        {result.authenticity.label}
                      </ThemedText>
                    </ThemedText>
                    {result.authenticity.reasons.length > 0 ? (
                      <View style={styles.reasonsList}>
                        {result.authenticity.reasons.slice(0, 3).map((reason, idx) => (
                          <ThemedText key={`${idx}-${reason}`} style={styles.reasonItem}>
                            • {reason}
                          </ThemedText>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}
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

      <Modal
        visible={isPreviewModalOpen}
        transparent
        animationType="fade"
        onRequestClose={closePreviewModal}>
        <Pressable style={styles.previewModalBackdrop} onPress={closePreviewModal}>
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.previewModalContent, { paddingTop: 12 + insets.top, paddingBottom: 16 + insets.bottom }]}>
            <View style={styles.previewModalHeader}>
              <PrimaryButton onPress={closePreviewModal} variant="outline" style={styles.previewCloseButton}>
                Close
              </PrimaryButton>
            </View>

            {imageUri ? (
              <GestureDetector gesture={combinedGesture}>
                <View style={styles.previewModalImageArea}>
                  <Reanimated.View style={[styles.previewModalImageWrap, zoomStyle]}>
                    <Image source={{ uri: imageUri }} style={styles.previewModalImage} contentFit="contain" />
                  </Reanimated.View>
                </View>
              </GestureDetector>
            ) : null}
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
    alignItems: 'center',
  },
  title: {
    fontSize: 34,
    lineHeight: 36,
    textAlign: 'center',
  },
  subtitle: {
    opacity: 0.85,
    textAlign: 'center',
    maxWidth: 420,
  },
  previewWrap: {
    marginTop: 4,
  },
  previewContainer: {
    overflow: 'hidden',
    borderRadius: 14,
    height: 280,
  },
  previewPressable: {
    width: '100%',
    height: '100%',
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
  resetButton: {
    marginTop: 10,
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

  sections: {
    gap: 12,
  },
  section: {
    gap: 6,
  },
  sectionLabel: {
    opacity: 0.9,
  },
  reasonsList: {
    gap: 6,
    marginTop: 4,
  },
  reasonItem: {
    opacity: 0.92,
    lineHeight: 20,
  },

  authLabel: {
    fontWeight: '800',
  },

  bullets: {
    gap: 6,
    marginTop: 4,
  },
  bulletItem: {
    opacity: 0.92,
    lineHeight: 20,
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

  previewModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
  },
  previewModalContent: {
    flex: 1,
    paddingHorizontal: 14,
    gap: 10,
  },
  previewModalHeader: {
    alignItems: 'flex-end',
  },
  previewCloseButton: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  previewModalImage: {
    width: '100%',
    height: '100%',
  },
  previewModalImageArea: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
  },
  previewModalImageWrap: {
    flex: 1,
    width: '100%',
  },
});
