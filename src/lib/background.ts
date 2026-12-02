"use client";

import { registerPlugin } from "@capacitor/core";
import { isNative } from "./native";

/** The app's own Android plugin (android/app/.../BackgroundPlugin.java). */
type BackgroundPlugin = {
  status(): Promise<{ ignoringBattery: boolean; manufacturer: string; model: string; sdk: number }>;
  requestIgnoreBattery(): Promise<void>;
  openAutostart(): Promise<{ opened: "autostart" | "app" }>;
  openAppSettings(): Promise<void>;
};
const Background = registerPlugin<BackgroundPlugin>("Background");

/** Phone makers that stop closed apps from waking up unless "Autostart" is turned on. */
const STRICT = ["xiaomi", "redmi", "poco", "oppo", "realme", "oneplus", "vivo", "iqoo", "infinix", "tecno", "itel", "huawei", "honor", "asus", "letv", "meizu"];

export type BackgroundStatus = { ignoringBattery: boolean; manufacturer: string; model: string; needsAutostart: boolean };

export async function backgroundStatus(): Promise<BackgroundStatus | null> {
  if (!isNative()) return null;
  try {
    const s = await Background.status();
    return { ...s, needsAutostart: STRICT.some((m) => s.manufacturer.includes(m)) };
  } catch {
    return null; // an older APK without the plugin
  }
}

export async function requestIgnoreBattery() {
  try {
    await Background.requestIgnoreBattery();
  } catch {
    /* ignore */
  }
}

export async function openAutostart() {
  try {
    await Background.openAutostart();
  } catch {
    /* ignore */
  }
}
