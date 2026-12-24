import { ChevronDown, Copy, Link2, Plus, SquareTerminal, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink } from "react-router";
import { toast } from "sonner";

import { Button, IconButton, SearchInput, Select } from "@/components/ui";
import { copyText, SECRET_COPY } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { kindHasValue, SECRET_KINDS, type Secret, type SecretKind } from "./api";
import { useCollapsedGroups } from "./collapsedGroups";
import { groupSecrets, NO_GROUP } from "./grouping";
import { useCopySecretValue, useSecretGroups, useSecretList } from "./hooks";
import { KindIcon } from "./KindIcon";
import { KIND_VIEWS, kindView } from "./kinds";

const SEARCH_DELAY_MS = 300;
/** Отступ строки под кнопки быстрого копирования, по их числу */
const ACTIONS_PADDING = ["pr-11", "pr-20", "pr-28"] as const;
const ALL_GROUPS = "";
/** Колонка со списком записей: поиск, фильтры по группе и виду, подгрузка страниц */
export function SecretList({
  className,
  onCreateInGroup,
}: {
  readonly className?: string;
  /** Новая запись сразу в группе; пустая строка — без группы */
  readonly onCreateInGroup: (group: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<SecretKind>();
  const [group, setGroup] = useState(ALL_GROUPS);
  // Запрос уходит после паузы во вводе, а не на каждую букву
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { secrets, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useSecretList({ search: debouncedSearch, kind, group: group || undefined });
  const groups = useSecretGroups().data ?? [];
  const sections = groupSecrets(secrets);
  // Заголовки нужны, только когда в списке есть что разделять
  const showTitles = !group && sections.some((section) => section.title !== NO_GROUP);
  const { collapsed, toggle } = useCollapsedGroups();
  // При поиске найденное видно и в свёрнутых группах
  const isCollapsed = (title: string) => showTitles && !debouncedSearch && collapsed.has(title);

  return (
    <div
      className={cn(
        "h-full w-full shrink-0 flex-col border-line bg-sidebar/60 md:w-88 md:border-r",
        className,
      )}
    >
      <div className="flex flex-col gap-3 border-b border-line p-3">
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder="Поиск по названию, логину, адресу, полям"
          aria-label="Поиск записей"
        />
        <Select
          aria-label="Группа"
          value={group}
          onChange={(event) => setGroup(event.target.value)}
        >
          <option value={ALL_GROUPS}>Все группы</option>
          {groups.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name} ({item.count})
            </option>
          ))}
        </Select>
        {/* Видов больше, чем влезает в строку: фильтры переносятся, а не прячутся за край */}
        <div role="group" aria-label="Вид" className="flex flex-wrap gap-0.5">
          <KindChip active={kind === undefined} onClick={() => setKind(undefined)}>
            Все
          </KindChip>
          {SECRET_KINDS.map((item) => (
            <KindChip key={item} active={kind === item} onClick={() => setKind(item)}>
              {KIND_VIEWS[item].label}
            </KindChip>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {group ? (
          <Button
            variant="ghost"
            className="mb-1 w-full justify-start text-muted"
            onClick={() => onCreateInGroup(group)}
          >
            <Plus className="size-4" />
            Новая запись в «{group}»
          </Button>
        ) : null}
        {isPending ? <ListMessage>Загрузка…</ListMessage> : null}
        {isError ? <ListMessage>Не удалось загрузить: {error.message}</ListMessage> : null}
        {!isPending && !isError && secrets.length === 0 ? (
          <ListMessage>Ничего не найдено</ListMessage>
        ) : null}
        {sections.map((section) => (
          <section key={section.title} className="mb-2">
            {showTitles ? (
              <GroupTitle
                title={section.title}
                count={section.secrets.length}
                collapsed={isCollapsed(section.title)}
                onToggle={() => toggle(section.title)}
                onCreate={() => onCreateInGroup(section.title === NO_GROUP ? "" : section.title)}
              />
            ) : null}
            {isCollapsed(section.title) ? null : (
              <ul
                aria-label={showTitles ? section.title : "Записи"}
                className="flex flex-col gap-0.5"
              >
                {section.secrets.map((secret) => (
                  <SecretRow key={secret.id} secret={secret} />
                ))}
              </ul>
            )}
          </section>
        ))}
        {hasNextPage ? (
          <Button
            variant="ghost"
            className="mt-2 w-full justify-center"
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            Показать ещё
          </Button>
        ) : null}
      </div>
    </div>
  );
}

interface GroupTitleProps {
  readonly title: string;
  readonly count: number;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly onCreate: () => void;
}

/** Заголовок группы: нажатие сворачивает и разворачивает её записи, «+» добавляет в неё */
function GroupTitle({ title, count, collapsed, onToggle, onCreate }: GroupTitleProps) {
  return (
    <h3 className="group/title flex items-center gap-0.5">
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-label={`${title} (${count})`}
        onClick={onToggle}
        className="flex w-full items-center gap-1 rounded-md px-2 pt-2 pb-1 text-left text-xs font-medium tracking-wide text-faint uppercase hover:text-ink"
      >
        <ChevronDown
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", collapsed && "-rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="tabular-nums normal-case">{count}</span>
      </button>
      <IconButton
        label={`Новая запись в «${title}»`}
        size="sm"
        onClick={onCreate}
        className="mt-1 md:opacity-0 md:group-hover/title:opacity-100 md:focus-visible:opacity-100"
      >
        <Plus className="size-3.5" />
      </IconButton>
    </h3>
  );
}

/** Кнопки значения есть всегда, логина и быстрого поля — когда они заполнены */
function actionsPadding(secret: Secret): string {
  if (secret.username && quickFieldValue(secret)) {
    return ACTIONS_PADDING[2];
  }
  return secret.username || quickFieldValue(secret) ? ACTIONS_PADDING[1] : ACTIONS_PADDING[0];
}

function SecretRow({ secret }: { readonly secret: Secret }) {
  const padding = actionsPadding(secret);
  return (
    <li className="group relative">
      <NavLink
        to={`/credentials/${secret.id}`}
        className={({ isActive }) =>
          cn(
            "flex items-center gap-3 rounded-lg py-2 pl-2 transition-colors hover:bg-raised/60",
            padding,
            isActive && "bg-raised",
          )
        }
      >
        <KindIcon kind={secret.kind} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{secret.name}</span>
          <span className="block truncate text-xs text-muted">
            {quickFieldValue(secret) ??
              secret.username ??
              (kindHasValue(secret.kind) ? null : secret.url) ??
              secret.source ??
              KIND_VIEWS[secret.kind].label}
          </span>
        </span>
      </NavLink>
      <QuickCopy secret={secret} />
    </li>
  );
}

/** Значение доп. поля, которое вид записи копирует прямо из списка */
function quickFieldValue(secret: Secret): string | undefined {
  const name = kindView(secret.kind).quickField;
  return name ? secret.fields.find((field) => field.name === name)?.value || undefined : undefined;
}

async function copyOpenText(text: string, done: string) {
  try {
    await copyText(text, SECRET_COPY);
    toast.success(done);
  } catch (error) {
    toast.error(errorText(error, "Не удалось скопировать"));
  }
}

/** Кнопки копирования без открытия карточки; на широком экране видны при наведении */
function QuickCopy({ secret }: { readonly secret: Secret }) {
  const copyValue = useCopySecretValue();
  const view = kindView(secret.kind);
  const quickValue = quickFieldValue(secret);

  return (
    <span className="absolute inset-y-0 right-1 flex items-center gap-0.5 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
      {quickValue ? (
        <IconButton
          label={`Копировать ${view.quickField?.toLowerCase() ?? ""}: ${secret.name}`}
          onClick={() => void copyOpenText(quickValue, `${view.quickField ?? ""}: скопировано`)}
        >
          <SquareTerminal className="size-4" />
        </IconButton>
      ) : null}
      {secret.username ? (
        <IconButton
          label={`Копировать логин: ${secret.name}`}
          onClick={() => void copyOpenText(secret.username ?? "", "Логин скопирован")}
        >
          <UserRound className="size-4" />
        </IconButton>
      ) : null}
      {kindHasValue(secret.kind) ? (
        <IconButton
          label={`Копировать значение: ${secret.name}`}
          disabled={copyValue.isPending}
          onClick={() => copyValue.mutate(secret.id)}
        >
          <Copy className="size-4" />
        </IconButton>
      ) : (
        <IconButton
          label={`Копировать адрес: ${secret.name}`}
          onClick={() => void copyOpenText(secret.url ?? "", "Адрес скопирован")}
        >
          <Link2 className="size-4" />
        </IconButton>
      )}
    </span>
  );
}

interface KindChipProps {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: string;
}

function KindChip({ active, onClick, children }: KindChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "shrink-0 rounded-full px-2.5 py-1 text-xs whitespace-nowrap transition-colors",
        active
          ? "bg-accent/20 font-medium text-ink"
          : "text-muted hover:bg-raised/60 hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function ListMessage({ children }: { readonly children: ReactNode }) {
  return <p className="px-2 py-6 text-center text-sm text-faint">{children}</p>;
}
