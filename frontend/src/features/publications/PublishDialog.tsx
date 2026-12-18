import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { ignoreHandled } from "@/lib/promises";

import type { Publication } from "./api";
import { usePublish, usePublicationsDiaryConnected } from "./hooks";
import { localIsoDate } from "./options";

interface PublishDialogProps {
  readonly publication: Publication;
  readonly flush: () => Promise<void>;
  readonly onClose: () => void;
}

const URL_PATTERN = /^https?:\/\/\S+$/;

/** Отметить пост выложенным: ссылка на пост и дата; запись в дневник создаёт сервис */
export function PublishDialog({ publication, flush, onClose }: PublishDialogProps) {
  const [postUrl, setPostUrl] = useState(publication.postUrl ?? "");
  const [date, setDate] = useState(localIsoDate(new Date()));
  const publish = usePublish(publication.id);
  const diaryConnected = usePublicationsDiaryConnected();
  const url = postUrl.trim();
  const invalidUrl = url !== "" && !URL_PATTERN.test(url);

  const submit = async () => {
    await flush();
    await publish.mutateAsync({ postUrl: url || null, publishedOn: date || null });
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Пост выложен"
      description={
        diaryConnected
          ? "Публикация перейдёт в «Выложено», в дневнике появится запись о посте"
          : "Публикация перейдёт в «Выложено»"
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          ignoreHandled(submit());
        }}
      >
        <Field
          label="Ссылка на пост в Telegram"
          hint="Необязательно, можно добавить позже"
          error={invalidUrl ? "Ссылка должна начинаться с http:// или https://" : undefined}
        >
          {(props) => (
            <Input
              {...props}
              placeholder="https://t.me/channel/123"
              value={postUrl}
              onChange={(event) => setPostUrl(event.target.value)}
            />
          )}
        </Field>
        <Field label="Дата публикации">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={invalidUrl || publish.isPending}>
            Отметить выложенным
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
