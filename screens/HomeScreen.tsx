import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ThemedText } from '@/components/themed-text';
import { useThemeColor } from '@/hooks/use-theme-color';

export default function HomeScreen() {
  const router = useRouter();
  const backgroundColor = useThemeColor({ light: '#ffffff', dark: '#0f172a' }, 'background');

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor }]} edges={['top', 'left', 'right']}>
      <View style={styles.container}>
        <View style={styles.header}>
          <ThemedText type="title" style={styles.title}>
            AqoonsiSawir AI
          </ThemedText>
          <ThemedText style={styles.subtitle}>
            Pick an image, get objects, scene, and authenticity.
          </ThemedText>
        </View>

        <Card>
          <View style={styles.cardBody}>
            <PrimaryButton onPress={() => router.push('/analyze')}>
              Analyze Image
            </PrimaryButton>
          </View>
        </Card>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  container: {
    flex: 1,
    padding: 16,
    gap: 14,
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
  cardBody: {
    gap: 12,
  },
});
