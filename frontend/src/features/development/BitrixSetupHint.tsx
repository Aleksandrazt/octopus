const CODE = "rounded bg-raised px-1 font-mono text-xs text-ink";

/** Что сделать, чтобы задачи и проекты Битрикс24 появились */
export function BitrixSetupHint() {
  return (
    <>
      Создай в Битрикс24 входящий вебхук с правами «Задачи», «Рабочие группы» и «Чат и уведомления»
      и сохрани его адрес в «Учётных данных»: машинный ключ{" "}
      <code className={CODE}>bitrix.webhook_url</code>, доступ сервису{" "}
      <code className={CODE}>development</code>. Перезапуск не нужен.
    </>
  );
}
