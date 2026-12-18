/** Схемы ссылок, которые можно открыть: javascript:, data: и прочие отбрасываются */
const SAFE_LINK = /^(https?:|mailto:)/iu;

/**
 * Адрес для href из пользовательских или чужих данных либо null, если ссылку открывать
 * нельзя. Защищает от javascript: и data: не полагаясь на проверку внутри React.
 */
export function safeHref(value: string | null | undefined): string | null {
  const href = value?.trim() ?? "";
  return SAFE_LINK.test(href) ? href : null;
}
