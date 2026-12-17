import { z } from "zod";

import { GatewayUnavailableError, HttpError } from "./http";

const uploadErrorSchema = z.object({ detail: z.string() });

/** Ошибка ответа загрузки в том же виде, что у HttpClient */
function uploadError(request: XMLHttpRequest): HttpError {
  const parsed = uploadErrorSchema.safeParse(safeJson(request.responseText));
  return new HttpError(
    request.status,
    parsed.success ? parsed.data.detail : `Файл не загрузился (код ${request.status})`,
  );
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Отправить файл телом POST-запроса и сообщать долю отправленного. Большие файлы
 * (фильмы, архивы переноса) идут потоком без multipart, поэтому через XHR: fetch не
 * сообщает о ходе отправки
 */
export function uploadFile(
  url: string,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress?.(event.loaded / event.total);
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve(safeJson(request.responseText));
      } else {
        reject(uploadError(request));
      }
    };
    request.onerror = () => reject(new GatewayUnavailableError(new Error("upload failed")));
    request.onabort = () => reject(new DOMException("Загрузка отменена", "AbortError"));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}
