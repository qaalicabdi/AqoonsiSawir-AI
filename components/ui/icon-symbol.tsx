import { Image } from 'expo-image';
import { SymbolViewProps, SymbolWeight } from 'expo-symbols';
import { OpaqueColorValue, type ImageStyle, type StyleProp } from 'react-native';

type IconSymbolName = SymbolViewProps['name'];

// Use the same icon everywhere in the app.
const APP_ICON = require('../../assets/images/icon.png');

/**
 * An icon component that always renders the app icon.
 * (This intentionally ignores `name` and `color`.)
 */
export function IconSymbol({
  name,
  size = 24,
  color,
  style,
}: {
  name: IconSymbolName;
  size?: number;
  color: string | OpaqueColorValue;
  style?: StyleProp<ImageStyle>;
  weight?: SymbolWeight;
}) {
  void name;
  void color;

  return (
    <Image
      source={APP_ICON}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
    />
  );
}
