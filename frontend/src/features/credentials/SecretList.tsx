import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink } from "react-router";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { SECRET_KINDS, type Secret, type SecretKind } from "./api";
import { useSecretList } from "./hooks";
import { KindIcon } from "./KindIcon";
import { KIND_VIEWS } from "./kinds";

const SEARCH_DELAY_MS = 300;

/** Колонка со списком записей: поиск, фильтр по виду и подгрузка страниц */
export function SecretList({ className }: { readonly className?: string }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<SecretKind>();
  // Запрос уходит после паузы во вводе, а не на каждую букву
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { secrets, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useSecretList({ search: debouncedSearch, kind });

  return (
    <div
      className={cn(
        "h-full w-full shrink-0 flex-col border-line bg-sidebar/60 md:w-88 md:border-r",
        className,
      )}
    >
      <div className="flex flex-col gap-3 border-b border-line p-3">
        <label className="flex h-8 items-center gap-2 rounded-md border border-line bg-canvas px-2.5 focus-within:border-accent">
          <Search className="size-4 text-faint" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Поиск по названию, логину, адресу"
            className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </label>
        {/* Фильтры в одну строку; если не влезут, строка прокручивается вбок */}
        <div className="-mx-1 flex gap-0.5 overflow-x-auto px-1 [scrollbar-width:none]">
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
        {isPending ? <ListMessage>Загрузка…</ListMessage> : null}
        {isError ? <ListMessage>Не удалось загрузить: {error.message}</ListMessage> : null}
        {!isPending && !isError && secrets.length === 0 ? (
          <ListMessage>Ничего не найдено</ListMessage>
        ) : null}
        <ul aria-label="Записи" className="flex flex-col gap-0.5">
          {secrets.map((secret) => (
            <SecretRow key={secret.id} secret={secret} />
          ))}
        </ul>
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

function SecretRow({ secret }: { readonly secret: Secret }) {
  return (
    <li>
      <NavLink
        to={`/credentials/${secret.id}`}
        className={({ isActive }) =>
          cn(
            "flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-raised",
            isActive && "bg-raised ring-1 ring-white/10",
          )
        }
      >
        <KindIcon kind={secret.kind} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{secret.name}</span>
          <span className="block truncate text-xs text-muted">
            {secret.username ?? KIND_VIEWS[secret.kind].label}
          </span>
        </span>
      </NavLink>
    </li>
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
        "shrink-0 rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap transition-colors",
        active ? "bg-raised text-ink ring-1 ring-white/10" : "text-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function ListMessage({ children }: { readonly children: ReactNode }) {
  return <p className="px-2 py-6 text-center text-sm text-faint">{children}</p>;
}
