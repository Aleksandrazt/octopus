import { Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { Button, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { cn } from "@/lib/cn";

import { CreateSecretDialog } from "./SecretDialogs";
import { SecretDetails } from "./SecretDetails";
import { SecretList } from "./SecretList";
import { TransferActions } from "./TransferActions";

/** Раздел учётных данных: шапка, список записей и карточка выбранной записи */
export function CredentialsPage() {
  const { secretId } = useParams();
  const navigate = useNavigate();
  // null — окно закрыто; строка — группа новой записи, пустая — без группы
  const [creating, setCreating] = useState<string | null>(null);

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.credentials}
        actions={
          <>
            <TransferActions />
            <Button variant="primary" aria-label="Новая запись" onClick={() => setCreating("")}>
              <Plus className="size-4" />
              <span className="hidden sm:inline">Новая запись</span>
            </Button>
          </>
        }
      />
      {/* На узком экране показываем либо список, либо открытую запись */}
      <div className="flex min-h-0 flex-1">
        <SecretList
          className={secretId ? "hidden md:flex" : "flex"}
          onCreateInGroup={setCreating}
        />
        <div className={cn("min-w-0 flex-1 overflow-y-auto", !secretId && "hidden md:block")}>
          {secretId ? <SecretDetails key={secretId} secretId={secretId} /> : <NothingSelected />}
        </div>
      </div>
      {creating !== null ? (
        <CreateSecretDialog
          open
          group={creating}
          onOpenChange={(open) => setCreating(open ? creating : null)}
          onCreated={(id) => void navigate(`/credentials/${id}`)}
        />
      ) : null}
    </div>
  );
}

function NothingSelected() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted">
      <ShieldCheck className="size-10 text-faint" />
      <p className="max-w-xs text-sm">
        Выбери запись слева. Значения хранятся зашифрованными и открываются только по запросу.
      </p>
    </div>
  );
}
