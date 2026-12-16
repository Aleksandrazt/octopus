import { MediaOutputError } from "../output";
import { videoBitrate } from "./recording";

/** Поток проигрываемого видео: есть в Chrome и Edge, в Firefox с приставкой moz */
type CapturableVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

function captureElement(video: CapturableVideo): MediaStream {
  const capture = video.captureStream ?? video.mozCaptureStream;
  if (!capture) {
    throw new MediaOutputError("Браузер не умеет обрезать видео");
  }
  return capture.call(video);
}

function waitFor(target: EventTarget, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener(event, () => resolve(), { once: true });
    target.addEventListener(
      "error",
      () => reject(new MediaOutputError("Не удалось прочитать запись")),
      { once: true },
    );
  });
}

/**
 * Обрезать начало и конец. Браузер не умеет резать файл без перекодирования, поэтому
 * нужный отрезок проигрывается заново и записывается: это занимает столько же времени,
 * сколько длится отрезок. Звук идёт через AudioContext, чтобы не звучать из колонок
 */
export async function trimRecording(
  source: Blob,
  startSeconds: number,
  endSeconds: number,
  mimeType: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const video: CapturableVideo = document.createElement("video");
  video.src = URL.createObjectURL(source);
  video.playsInline = true;
  const audioContext = new AudioContext();
  // Приостановленный контекст отдал бы в запись тишину
  void audioContext.resume();
  // Отписка от проигрывателя: после остановки он ещё шлёт события прогресса
  const listening = new AbortController();
  try {
    await waitFor(video, "loadedmetadata");
    video.currentTime = startSeconds;
    await waitFor(video, "seeked");

    const captured = captureElement(video);
    const audio = audioContext.createMediaElementSource(video);
    const destination = audioContext.createMediaStreamDestination();
    audio.connect(destination);
    const stream = new MediaStream([
      ...captured.getVideoTracks(),
      ...destination.stream.getAudioTracks(),
    ]);
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: videoBitrate(video.videoWidth, video.videoHeight, 30),
    });
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
    const stopped = waitFor(recorder, "stop");

    const length = Math.max(0.1, endSeconds - startSeconds);
    const finish = () => {
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
      video.pause();
    };
    video.addEventListener(
      "timeupdate",
      () => {
        onProgress(Math.min(1, (video.currentTime - startSeconds) / length));
        if (video.currentTime >= endSeconds) {
          finish();
        }
      },
      { signal: listening.signal },
    );
    video.addEventListener("ended", finish, { once: true, signal: listening.signal });
    signal?.addEventListener("abort", finish, { once: true, signal: listening.signal });

    recorder.start(1000);
    try {
      await video.play();
    } catch (error) {
      finish();
      throw new MediaOutputError(
        "Браузер не дал проиграть запись для обрезки — нажми «Сохранить» ещё раз",
        { cause: error },
      );
    }
    await stopped;
    listening.abort();
    if (signal?.aborted) {
      throw new DOMException("Обрезка отменена", "AbortError");
    }
    return new Blob(chunks, { type: mimeType });
  } finally {
    listening.abort();
    video.pause();
    URL.revokeObjectURL(video.src);
    void audioContext.close();
  }
}
