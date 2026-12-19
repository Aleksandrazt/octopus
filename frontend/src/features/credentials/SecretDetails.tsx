import { format, formatDistanceToNow } from "date-fns";
import { ru } from "date-fns/locale/ru";
import { Copy, Eye, EyeOff, Pencil, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { PageTitle } from "@/components/ui/PageTitle";
import { copyText, SECRET_COPY } from "@/lib/clipboard";
import { errorText } from "@/lib/errors";
import { safeHref } from "@/lib/safeHref";

import { kindHasValue, type Secret } from "./api";
import { useCopySecretValue, useDeleteSecret, useRevealSecret, useSecret } from "./hooks";
import { KindIcon } from "./KindIcon";
import { kindView } from "./kinds";
import { EditSecretDialog } from "./SecretDialogs";

const MASK = "•".repeat(12);

/** Загрузка записи по идентификатору из адреса */
export function SecretDetails({ secretId }: { readonly secretId: string }) {
  const { data: secret, isPending, isError, error } = useSecret(secretId);
  if (isPending) {
    return <Centered>Загрузка…</Centered>;
  }
  if (isError) {
    return <Centered>Не удалось открыть запись: {error.message}</Centered>;
  }
  return <SecretCard secret={secret} />;
}

/** Карточка записи по образцу 1Password: таблица полей с копированием и показом значения */
function SecretCard({ secret }: { readonly secret: Secret }) {
  const view = kindView(secret.kind);
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const remove = useDeleteSecret();

  const handleDelete = async () => {
    try {
      await remove.mutateAsync(secret.id);
      toast.success("Запись удалена");
      await navigate("/credentials");
    } catch (error) {
      toast.error(errorText(error, "Не удалось удалить запись"));
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-10 md:py-8">
      <nav className="text-sm text-muted">
        <Link
          to="/credentials"
          className="underline decoration-line underline-offset-4 hover:text-ink"
        >
          Учётные данные
        </Link>
        <span className="px-2 text-faint">/</span>
        <span className="text-ink">{secret.name}</span>
      </nav>

      <header className="mt-6 flex items-start gap-3 md:gap-4">
        <KindIcon kind={secret.kind} size="lg" />
        <div className="min-w-0 flex-1">
          <PageTitle className="break-words md:text-3xl">{secret.name}</PageTitle>
          <p className="mt-1 text-sm text-muted">
            {[view.label, secret.group].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Button aria-label="Изменить" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
          <span className="hidden sm:inline">Изменить</span>
        </Button>
        <Confirm
          trigger={
            <IconButton label="Удалить">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить запись?"
          subject={secret.name}
          description={deleteWarning(secret)}
          confirmLabel="Удалить"
          onConfirm={() => void handleDelete()}
        />
      </header>

      <section className="mt-8 overflow-hidden rounded-xl border border-line bg-panel">
        <div className="grid grid-cols-[minmax(84px,160px)_1fr] border-b border-line px-3 py-2.5 md:px-5 text-xs font-medium text-faint">
          <span>Поле</span>
          <span>Значение</span>
        </div>
        {kindHasValue(secret.kind) ? (
          <SecretValueRow secretId={secret.id} label={view.valueLabel} />
        ) : null}
        {secret.fields.map((field, index) => (
          <FieldRow key={`${index}-${field.name}`} label={field.name} copyValue={field.value}>
            <span className="font-mono break-all">{field.value}</span>
          </FieldRow>
        ))}
        {secret.source ? <FieldRow label="Откуда">{secret.source}</FieldRow> : null}
        {secret.username ? (
          <FieldRow label={view.usernameLabel ?? "Логин"} copyValue={secret.username}>
            {secret.username}
          </FieldRow>
        ) : null}
        {secret.url ? (
          <FieldRow label={view.urlLabel ?? "Адрес"} copyValue={secret.url}>
            <SecretLink url={secret.url} />
          </FieldRow>
        ) : null}
        {secret.key ? (
          <FieldRow label="Машинный ключ" copyValue={secret.key}>
            <code className="font-mono">{secret.key}</code>
          </FieldRow>
        ) : null}
        <FieldRow label="Доступ сервисам">
          {secret.allowedServices.length > 0 ? (
            <span className="flex flex-wrap gap-1.5">
              {secret.allowedServices.map((service) => (
                <span
                  key={service}
                  className="rounded-full bg-raised px-2 py-0.5 text-xs ring-1 ring-line"
                >
                  {service}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-faint">Только ты</span>
          )}
        </FieldRow>
      </section>

      {secret.notes ? (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-medium text-muted">Заметки</h2>
          <p className="whitespace-pre-wrap rounded-xl border border-line bg-panel px-3 py-4 text-sm md:px-5">
            {secret.notes}
          </p>
        </section>
      ) : null}

      <details className="mt-6 text-sm text-muted">
        <summary className="cursor-pointer select-none hover:text-ink">
          Изменено {formatDistanceToNow(secret.updatedAt, { addSuffix: true, locale: ru })}
        </summary>
        <dl className="mt-2 grid grid-cols-[120px_1fr] gap-1 pl-4">
          <dt className="text-faint">Создано</dt>
          <dd>{format(secret.createdAt, "d MMMM yyyy, HH:mm", { locale: ru })}</dd>
          <dt className="text-faint">Изменено</dt>
          <dd>{format(secret.updatedAt, "d MMMM yyyy, HH:mm", { locale: ru })}</dd>
        </dl>
      </details>

      {editing ? <EditSecretDialog open onOpenChange={setEditing} secret={secret} /> : null}
    </div>
  );
}

const LINK_CLASS = "block truncate";

/** Адрес записи: ссылкой, только если схема безопасна, иначе простым текстом */
function SecretLink({ url }: { readonly url: string }) {
  const href = safeHref(url);
  if (!href) return <span className={LINK_CLASS}>{url}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`${LINK_CLASS} text-sky-400 hover:underline`}
    >
      {url}
    </a>
  );
}

/** Предупреждение об удалении; у ссылки нет значения, которое пропадёт вместе с ней */
function deleteWarning(secret: Secret): string {
  return kindHasValue(secret.kind)
    ? "Запись и её значение будут удалены без возможности восстановления."
    : "Ссылка будет удалена без возможности восстановления.";
}

/** Строка секрета: значение запрашивается у сервера только по нажатию «Показать» или «Копировать» */
function SecretValueRow({
  secretId,
  label,
}: {
  readonly secretId: string;
  readonly label: string;
}) {
  const reveal = useRevealSecret();
  const copy = useCopySecretValue();
  const shown = reveal.data !== undefined;

  const toggle = () => (shown ? reveal.reset() : reveal.mutate(secretId));

  return (
    <FieldRow
      label={label}
      actions={
        <>
          <IconButton label="Копировать значение" onClick={() => copy.mutate(secretId)}>
            <Copy className="size-4" />
          </IconButton>
          <IconButton
            label={shown ? "Скрыть" : "Показать"}
            onClick={toggle}
            disabled={reveal.isPending}
          >
            {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </IconButton>
        </>
      }
    >
      <code className="font-mono break-all">{reveal.data ?? MASK}</code>
    </FieldRow>
  );
}

interface FieldRowProps {
  readonly label: string;
  readonly children: ReactNode;
  /** Открытое значение поля; если задано, справа появляется кнопка копирования */
  readonly copyValue?: string;
  readonly actions?: ReactNode;
}

function FieldRow({ label, children, copyValue, actions }: FieldRowProps) {
  const handleCopy = async (value: string) => {
    try {
      await copyText(value, SECRET_COPY);
      toast.success(`${label}: скопировано`);
    } catch (error) {
      toast.error(errorText(error, "Не удалось скопировать"));
    }
  };
  return (
    <div className="grid min-h-13 grid-cols-[minmax(84px,160px)_minmax(0,1fr)_auto] items-center gap-2 border-b border-line px-3 py-2 md:px-5 last:border-b-0">
      <span className="text-sm text-muted">{label}</span>
      <span className="min-w-0 text-sm">{children}</span>
      <span className="flex gap-0.5">
        {copyValue === undefined ? null : (
          <IconButton label={`Копировать: ${label}`} onClick={() => void handleCopy(copyValue)}>
            <Copy className="size-4" />
          </IconButton>
        )}
        {actions}
      </span>
    </div>
  );
}

function Centered({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted">{children}</div>
  );
}
