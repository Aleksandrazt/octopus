import { useState } from "react";

const DEFAULT_TARGET = ".env";
/** Путь внутри репозитория: без абсолютного начала и выхода наверх */
const RELATIVE_PATH = /^(?![\\/])(?![a-zA-Z]:)(?!.*(?:^|[\\/])\.\.(?:[\\/]|$)).+$/u;

export function targetError(target: string): string | undefined {
  return RELATIVE_PATH.test(target.trim())
    ? undefined
    : "Путь внутри репозитория, например .env или backend/.env";
}

/** Название и файл набора в форме: значения, показ ошибок и общая проверка */
export function useNameTarget(initialName = "", initialTarget = DEFAULT_TARGET) {
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(initialTarget);
  const [showErrors, setShowErrors] = useState(false);
  const valid = Boolean(name.trim()) && !targetError(target);
  return { name, setName, target, setTarget, showErrors, setShowErrors, valid };
}
