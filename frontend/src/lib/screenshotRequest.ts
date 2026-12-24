export const SCREENSHOT_PATH = "/media/screenshot";

/** Состояние перехода на страницу скриншотов с просьбой сразу начать съёмку */
export interface ScreenshotRequest {
  readonly captureScreen: true;
}

export function isScreenshotRequest(state: unknown): state is ScreenshotRequest {
  return (
    typeof state === "object" && state !== null && Reflect.get(state, "captureScreen") === true
  );
}
