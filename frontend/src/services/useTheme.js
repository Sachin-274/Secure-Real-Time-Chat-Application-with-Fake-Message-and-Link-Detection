import { useCallback, useEffect, useState } from "react";

const KEY = "theme"; // "light" | "dark" | "system"

const systemDark = () =>
  window.matchMedia?.("(prefers-color-scheme: dark)").matches;

const resolve = (choice) =>
  choice === "system" ? (systemDark() ? "dark" : "light") : choice;

export const readTheme = () => {
  try {
    return localStorage.getItem(KEY) || "system";
  } catch {
    return "system";
  }
};

// call once before React renders so there is no flash of the wrong theme
export const applyStoredTheme = () => {
  document.documentElement.dataset.theme = resolve(readTheme());
};

function useTheme() {
  const [choice, setChoice] = useState(readTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = resolve(choice);

    try {
      localStorage.setItem(KEY, choice);
    } catch {
      /* ignore */
    }

    if (choice !== "system") return;

    // follow the system while "system" is selected
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      document.documentElement.dataset.theme = resolve("system");
    };

    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [choice]);

  const dark = resolve(choice) === "dark";

  const toggle = useCallback(
    () => setChoice(dark ? "light" : "dark"),
    [dark]
  );

  return { dark, toggle };
}

export default useTheme;
