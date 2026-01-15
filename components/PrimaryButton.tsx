import { PropsWithChildren } from 'react';
import {
    ActivityIndicator,
    Pressable,
    StyleProp,
    StyleSheet,
    Text,
    ViewStyle,
} from 'react-native';

import { useThemeColor } from '@/hooks/use-theme-color';

export function PrimaryButton({
  children,
  onPress,
  disabled,
  loading,
  variant,
  style,
}: PropsWithChildren<{
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'solid' | 'outline';
  style?: StyleProp<ViewStyle>;
}>) {
  const isDisabled = Boolean(disabled || loading);
  const tintColor = useThemeColor({}, 'tint');

  const resolvedVariant = variant ?? 'solid';
  const buttonStyle =
    resolvedVariant === 'solid'
      ? { backgroundColor: tintColor }
      : { backgroundColor: 'transparent', borderWidth: 1, borderColor: tintColor };

  const textColor = resolvedVariant === 'solid' ? '#fff' : tintColor;
  const spinnerColor = resolvedVariant === 'solid' ? '#fff' : tintColor;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        buttonStyle,
        isDisabled ? styles.buttonDisabled : undefined,
        pressed && !isDisabled ? styles.buttonPressed : undefined,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={spinnerColor} />
      ) : (
        <Text style={[styles.buttonText, { color: textColor }]}>{children}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    opacity: 0.9,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
});
