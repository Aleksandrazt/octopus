import { useTheme } from "./context";
import type { DecorationSlot } from "./types";

/** Украшение текущей темы для места slot; если тема его не задаёт, ничего не рисует */
export function ThemeDecoration({ slot }: { readonly slot: DecorationSlot }) {
  const Decoration = useTheme().theme.decorations[slot];
  return Decoration ? <Decoration /> : null;
}
