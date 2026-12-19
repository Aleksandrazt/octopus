import type { ComponentType } from "react";

import {
  DECORATION_SLOTS,
  type DecorationSlot,
  type ResolvedTheme,
  type ThemeDecorations,
  type ThemeDefinition,
  type ThemeSeason,
  type ThemeTokens,
} from "./types";

const DEFAULT_COLOR_SCHEME = "dark";

/** Ошибка описания тем: повтор имени, неизвестный родитель или цикл наследования */
export class ThemeDefinitionError extends Error {
  override readonly name = "ThemeDefinitionError";
}

/** День года «ММ-ДД» для сравнения с границами сезона */
function monthDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}-${day}`;
}

/** Попадает ли дата в сезон; сезон через Новый год — это «после from или до to» */
export function isInSeason(season: ThemeSeason, date: Date): boolean {
  const today = monthDay(date);
  return season.from <= season.to
    ? today >= season.from && today <= season.to
    : today >= season.from || today <= season.to;
}

/** Слить украшения: null у потомка убирает украшение предка */
function mergeDecorations(
  chain: ReadonlyArray<ThemeDefinition>,
): Partial<Record<DecorationSlot, ComponentType>> {
  const merged = chain.reduce<ThemeDecorations>(
    (decorations, theme) => ({ ...decorations, ...theme.decorations }),
    {},
  );
  return Object.fromEntries(
    DECORATION_SLOTS.flatMap((slot) => {
      const decoration = merged[slot];
      return decoration ? [[slot, decoration]] : [];
    }),
  );
}

/** Слить токены: потомок переопределяет значения предков */
function mergeTokens(chain: ReadonlyArray<ThemeDefinition>): ThemeTokens {
  return chain.reduce<ThemeTokens>((tokens, theme) => ({ ...tokens, ...theme.tokens }), {});
}

/**
 * Реестр тем. Тема регистрируется описанием с отличиями от родителя, а resolve
 * собирает итог по цепочке наследования: потомок переопределяет токены и украшения предков
 */
export class ThemeRegistry {
  private readonly definitions = new Map<string, ThemeDefinition>();

  constructor(
    /** Тема вне сезонов: её показывают, пока не выбрана другая и ни один сезон не идёт */
    readonly fallbackId: string,
    definitions: ReadonlyArray<ThemeDefinition> = [],
  ) {
    definitions.forEach((definition) => this.register(definition));
  }

  register(definition: ThemeDefinition): void {
    if (this.definitions.has(definition.id)) {
      throw new ThemeDefinitionError(`Тема «${definition.id}» уже зарегистрирована`);
    }
    this.definitions.set(definition.id, definition);
  }

  has(id: string): boolean {
    return this.definitions.has(id);
  }

  list(): ReadonlyArray<ThemeDefinition> {
    return [...this.definitions.values()];
  }

  private definition(id: string): ThemeDefinition {
    const definition = this.definitions.get(id);
    if (!definition) {
      throw new ThemeDefinitionError(`Нет темы «${id}»`);
    }
    return definition;
  }

  /** Цепочка от корня к теме; цикл и неизвестный родитель — ошибка описания */
  private chain(id: string): ReadonlyArray<ThemeDefinition> {
    const chain: ThemeDefinition[] = [];
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current !== undefined) {
      if (seen.has(current)) {
        throw new ThemeDefinitionError(`Цикл наследования тем: ${[...seen, current].join(" → ")}`);
      }
      const definition = this.definition(current);
      seen.add(current);
      chain.unshift(definition);
      current = definition.extends;
    }
    return chain;
  }

  resolve(id: string): ResolvedTheme {
    const chain = this.chain(id);
    const own = this.definition(id);
    return {
      id: own.id,
      name: own.name,
      lineage: chain.map((theme) => theme.id),
      colorScheme:
        chain.findLast((theme) => theme.colorScheme)?.colorScheme ?? DEFAULT_COLOR_SCHEME,
      tokens: mergeTokens(chain),
      decorations: mergeDecorations(chain),
    };
  }

  /** Тема сезона на дату, иначе тема по умолчанию */
  seasonal(date: Date): string {
    const theme = this.list().find(({ season }) => season && isInSeason(season, date));
    return theme?.id ?? this.fallbackId;
  }
}
