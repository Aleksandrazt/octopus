import { Plus, Stethoscope } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { ActionButton, Button, EmptyState, SearchInput } from "@/components/ui";
import { formatShortDay } from "@/lib/dates";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { type Prescription, prescriptionImageSrc } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { usePrescriptions } from "./hooks";
import { PrescriptionDialog } from "./PrescriptionForm";

const SEARCH_DELAY_MS = 300;

/** Назначения врача: свежие сверху, поиск по поводу, врачу и тексту */
export function PrescriptionsPage() {
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { items, isPending, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    usePrescriptions(query);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const add = (
    <ActionButton
      variant="primary"
      icon={Plus}
      label="Новое назначение"
      onClick={() => setCreating(true)}
    />
  );
  const isEmpty = !isPending && !error && !items.length;

  return (
    <CareLayout actions={add}>
      <SearchInput
        aria-label="Найти назначение"
        placeholder="Болезнь, врач или лекарство"
        value={search}
        onValueChange={setSearch}
        clearable
      />
      <LoadState isPending={isPending} error={error} what="назначения" />
      {isEmpty ? (
        <EmptyState icon={Stethoscope} action={query ? undefined : add}>
          {query
            ? "Ничего не нашлось."
            : "Здесь будут назначения врачей: как лечиться и фото бумажки."}
        </EmptyState>
      ) : null}
      {items.length ? (
        <ul aria-label="Назначения" className="grid gap-3 sm:grid-cols-2">
          {items.map((prescription) => (
            <PrescriptionCard key={prescription.id} prescription={prescription} />
          ))}
        </ul>
      ) : null}
      {hasNextPage ? (
        <Button
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </Button>
      ) : null}
      {creating ? (
        <PrescriptionDialog
          prescription={null}
          onClose={() => setCreating(false)}
          onSaved={(id) => void navigate(`/care/prescriptions/${id}`)}
        />
      ) : null}
    </CareLayout>
  );
}

function PrescriptionCard({ prescription }: { readonly prescription: Prescription }) {
  const [cover] = prescription.images;
  return (
    <li>
      <Link
        to={`/care/prescriptions/${prescription.id}`}
        className="flex h-full gap-3 rounded-xl border border-line bg-panel p-4 transition hover:border-section-care/50"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-semibold break-words">{prescription.title}</span>
          <span className="text-sm text-muted">
            {[formatShortDay(prescription.issuedOn), prescription.doctor]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {prescription.instructions ? (
            <span className="line-clamp-3 text-sm whitespace-pre-line text-faint">
              {prescription.instructions}
            </span>
          ) : null}
        </span>
        {cover ? (
          <img
            src={prescriptionImageSrc(cover.id)}
            alt=""
            loading="lazy"
            className="h-24 w-18 shrink-0 rounded-md border border-line object-cover"
          />
        ) : null}
      </Link>
    </li>
  );
}
