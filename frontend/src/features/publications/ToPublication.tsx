import { Megaphone, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";

import { useSectionMutation } from "@/api/mutations";
import { ServiceGate } from "@/api/ServiceGate";
import type { SharedImage, SharedPicture } from "@/app/slotRegistry";
import { Button, Dialog, IconButton } from "@/components/ui";
import { errorText } from "@/lib/errors";

import { publicationsApi } from "./api";
import { publicationKeys, usePublicationList } from "./hooks";

/** Незаконченные публикации: в них ещё добавляют картинки */
const OPEN_STATUSES = ["draft", "in_progress"] as const;

async function imageFile(work: SharedPicture, image: SharedImage): Promise<File> {
  const response = await fetch(image.src);
  if (!response.ok) {
    throw new Error(`Не удалось взять изображение «${work.title}»`);
  }
  return new File([await response.blob()], image.id, { type: image.contentType });
}

/** Все изображения работы — в картинки публикации, с подписью «название, автор» */
function useCopyWork(work: SharedPicture) {
  return useSectionMutation(
    async (target: string | null) => {
      const publicationId =
        target ?? (await publicationsApi.create({ title: work.title, text: "", kind: "post" }));
      for (const image of work.images) {
        const file = await imageFile(work, image);
        await publicationsApi.addIllustration(publicationId, file, {
          caption: image.caption || work.caption,
          sourceKey: image.sourceKey,
        });
      }
      return publicationId;
    },
    {
      invalidate: publicationKeys.all,
      refreshOnError: true,
      onError: (error) => toast.error(errorText(error, "Не удалось перенести изображения")),
    },
  );
}

/**
 * Кнопка у работы музея: одним выбором кладёт её изображения в картинки публикации.
 * Без изображений или без связи с сервисом публикаций кнопки нет
 */
export function ToPublicationButton({ picture }: { readonly picture: SharedPicture }) {
  return picture.images.length === 0 ? null : (
    <ServiceGate service="publications">
      <ToPublication work={picture} />
    </ServiceGate>
  );
}

function ToPublication({ work }: { readonly work: SharedPicture }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label="В публикацию" onClick={() => setOpen(true)}>
        <Megaphone className="size-4" />
      </IconButton>
      {open ? <ChoosePublication work={work} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ChoosePublication({
  work,
  onClose,
}: {
  readonly work: SharedPicture;
  readonly onClose: () => void;
}) {
  const posts = usePublicationList({ statuses: OPEN_STATUSES, kind: "post" });
  const fiction = usePublicationList({ statuses: OPEN_STATUSES, kind: "fiction" });
  const copy = useCopyWork(work);
  const navigate = useNavigate();
  const publications = [...posts.publications, ...fiction.publications];
  const loading = posts.isPending || fiction.isPending;
  const count = work.images.length;

  const send = (target: string | null) =>
    copy.mutate(target, {
      onSuccess: (publicationId) => {
        onClose();
        toast.success(
          count === 1 ? "Изображение в публикации" : `${count} изображения в публикации`,
          {
            action: {
              label: "Открыть",
              onClick: () => void navigate(`/publications/${publicationId}`),
            },
          },
        );
      },
    });

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="В публикацию"
      description={`Изображения работы «${work.title}» добавятся в картинки выбранной публикации`}
    >
      <div className="flex flex-col gap-2">
        <Button variant="primary" disabled={copy.isPending} onClick={() => send(null)}>
          <Plus className="size-4" />
          Новая заготовка
        </Button>
        {loading ? <p className="text-sm text-faint">Загрузка…</p> : null}
        {publications.length > 0 ? (
          <ul aria-label="Публикации" className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {publications.map((publication) => (
              <li key={publication.id}>
                <button
                  type="button"
                  disabled={copy.isPending}
                  onClick={() => send(publication.id)}
                  className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-raised disabled:opacity-50"
                >
                  {publication.title || "Без названия"}
                  <span className="ml-2 text-xs text-faint">
                    {publication.kind === "fiction" ? "Художественное" : "Пост"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {copy.isPending ? <p className="text-sm text-muted">Переношу изображения…</p> : null}
      </div>
    </Dialog>
  );
}
