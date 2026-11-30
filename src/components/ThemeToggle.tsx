"use client";

import { useSyncExternalStore } from "react";
import { colorSchemeQuery, themeChangeEvent, themeStorageKey } from "@/lib/theme-preference";
import styles from "@/app/page.module.css";

function subscribe(update: () => void) {
  const system = window.matchMedia(colorSchemeQuery);
  function updateStorage(event: StorageEvent) {
    if (event.key !== themeStorageKey && event.key !== null) return;
    if (event.newValue === "dark" || event.newValue === "light") {
      document.documentElement.dataset.theme = event.newValue;
    } else {
      delete document.documentElement.dataset.theme;
    }
    update();
  }
  window.addEventListener(themeChangeEvent, update);
  window.addEventListener("storage", updateStorage);
  system.addEventListener("change", update);
  return () => {
    window.removeEventListener(themeChangeEvent, update);
    window.removeEventListener("storage", updateStorage);
    system.removeEventListener("change", update);
  };
}

function isDark() {
  const theme = document.documentElement.dataset.theme;
  return theme === "dark" || (!theme && window.matchMedia(colorSchemeQuery).matches);
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const label = dark ? "Включить светлую тему" : "Включить тёмную тему";
  function toggle() {
    const next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { window.localStorage.setItem(themeStorageKey, next); } catch { /* The theme still applies in this tab. */ }
    window.dispatchEvent(new Event(themeChangeEvent));
  }
  return <button type="button" className={styles.themeToggle} onClick={toggle} title={label} aria-label="Тёмная тема" aria-pressed={dark}>
    <span aria-hidden="true">{dark ? "☼" : "☾"}</span>
    <span>{dark ? "Светлая тема" : "Тёмная тема"}</span>
  </button>;
}
