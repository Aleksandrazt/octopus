import { Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Button } from "@/components/ui/Button";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import { CreateSecretDialog } from "./SecretForm";
import { SecretDetails } from "./SecretDetails";
import { SecretList } from "./SecretList";
import { TransferActions } from "./TransferActions";

/** Раздел учётных данных: шапка, список записей и карточка выбранной записи */
export function CredentialsPage() {
  const { secretId } = useParams();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.credentials} />
        <span className="text-sm font-medium">{SECTIONS.credentials.title}</span>
        <span className="ml-auto flex gap-2">
          <TransferActions />
        </span>
        <Button variant="primary" aria-label="Новая запись" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          <span className="hidden sm:inline">Новая запись</span>
        </Button>
      </header>
      {/* На узком экране показываем либо список, либо открытую запись */}
      <div className="flex min-h-0 flex-1">
        <SecretList className={secretId ? "hidden md:flex" : "flex"} />
        <div className={cn("min-w-0 flex-1 overflow-y-auto", !secretId && "hidden md:block")}>
          {secretId ? <SecretDetails key={secretId} secretId={secretId} /> : <EmptyState />}
        </div>
      </div>
      {creating ? (
        <CreateSecretDialog
          open
          onOpenChange={setCreating}
          onCreated={(id) => void navigate(`/credentials/${id}`)}
        />
      ) : null}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted">
      <ShieldCheck className="size-10 text-faint" />
      <p className="max-w-xs text-sm">
        Выбери запись слева. Значения хранятся зашифрованными и открываются только по запросу.
      </p>
    </div>
  );
}
