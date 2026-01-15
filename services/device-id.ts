import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const INSTALL_ID_KEY = 'aqoonsisawir_install_id_v1';

/**
 * Returns a privacy-friendly, stable identifier for this app install.
 *
 * - Not a hardware identifier
 * - Generated once and stored locally
 * - Used as `user_id` when logging to the Excel backend
 */
export async function getInstallId(): Promise<string> {
  try {
    const existing = await SecureStore.getItemAsync(INSTALL_ID_KEY);
    if (existing && existing.trim().length > 0) return existing.trim();

    const created = Crypto.randomUUID();
    await SecureStore.setItemAsync(INSTALL_ID_KEY, created);
    return created;
  } catch {
    // If SecureStore is unavailable (rare), fallback to a volatile ID.
    // This still avoids hardware IDs.
    return `anon_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
}
