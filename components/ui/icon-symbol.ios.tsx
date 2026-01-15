import { Image } from 'expo-image';
import { SymbolViewProps, SymbolWeight } from 'expo-symbols';
import { StyleProp, ImageStyle } from 'react-native';

// Use the same icon everywhere in the app.
const APP_ICON = require('../../assets/images/icon.png');

export function IconSymbol({
  name,
  size = 24,
  color,
  style,
  weight = 'regular',
}: {
  name: SymbolViewProps['name'];
  size?: number;
  color: string;
  style?: StyleProp<ImageStyle>;
  weight?: SymbolWeight;
}) {
  void name;
  void color;
  void weight;

  return (
    <Image
      source={APP_ICON}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
    />
  );
}
