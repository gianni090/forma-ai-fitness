export const themeStorageKey = "forma-theme";
export const colorSchemeQuery = "(prefers-color-scheme: dark)";
export const themeChangeEvent = "forma-theme-change";
export const themeBootstrap = `try {
  var theme = localStorage.getItem("${themeStorageKey}");
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
} catch (_) {}`;
