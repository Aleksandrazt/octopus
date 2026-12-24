import { createContext, useContext } from "react";

/** Чьи планы и баги показывает доска: командного центра «Осьминога» или проекта */
export interface Board {
  /** null — командный центр: его записи хранятся без проекта */
  readonly projectId: string | null;
  /** Подписи частей: у «Осьминога» это сервисы, у проекта — его части */
  readonly words: {
    readonly area: string;
    readonly areas: string;
    readonly move: string;
  };
}

const OCTOPUS_BOARD: Board = {
  projectId: null,
  words: { area: "Сервис", areas: "Сервисы", move: "Перенести в сервис" },
};

export function projectBoard(projectId: string): Board {
  return {
    projectId,
    words: { area: "Часть", areas: "Части проекта", move: "Перенести в часть" },
  };
}

/** Без провайдера доска относится к командному центру */
export const BoardContext = createContext<Board>(OCTOPUS_BOARD);

export function useBoard(): Board {
  return useContext(BoardContext);
}

/** Имя настройки доски в хранилище браузера: у каждого проекта свои ветки и флажки */
export function boardScope({ projectId }: Board, name: string): string {
  return projectId ? `project.${projectId}.${name}` : name;
}
