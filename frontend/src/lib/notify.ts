import { toast } from "sonner";

import { copyText } from "./clipboard";
import { errorText } from "./errors";

/** Ошибка действия во всплывающем сообщении: текст берётся из ошибки API или сети */
export function notifyError(error: Error): void {
  toast.error(error.message);
}

/** Копирует текст и сообщает итог: done — что скопировано, failed — запасной текст сбоя */
export async function copyWithNotice(text: string, done: string, failed: string): Promise<void> {
  try {
    await copyText(text);
    toast.success(done);
  } catch (error) {
    toast.error(errorText(error, failed));
  }
}
