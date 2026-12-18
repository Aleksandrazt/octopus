import { toast } from "sonner";

/** Ошибка действия во всплывающем сообщении: текст берётся из ошибки API или сети */
export function notifyError(error: Error): void {
  toast.error(error.message);
}
