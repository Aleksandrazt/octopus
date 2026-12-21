import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Slot } from "@/app/Slot";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { QuoteList } from "@/components/ui/QuoteList";
import { SaveState } from "@/components/ui/SaveState";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { errorText } from "@/lib/errors";
import { ignoreHandled } from "@/lib/promises";

import { changedFields, trackerApi, type ItemDraft, type TrackedItem } from "./api";
import { DuplicateNotice } from "./DuplicateNotice";
import {
  useAddImages,
  useCreateItem,
  useDiaryConnected,
  useInvalidateTracker,
  useItemQuotes,
  useShownPass,
  useUpdateItem,
} from "./hooks";
import { ImagesField } from "./ImagesField";
import { ItemFields } from "./ItemFields";
import { emptyForm, formSchema, type FormValues, toDraft, toFormValues } from "./itemValues";
import { MediaFiles } from "./MediaFiles";
import { PassSelect } from "./PassSelect";
import { PastPassFields } from "./PastPassFields";
import { KIND_LABELS, type TrackerShelf } from "./options";

interface DialogProps {
  readonly shelf: TrackerShelf;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateItemDialog({ shelf, open, onOpenChange }: DialogProps) {
  const create = useCreateItem();
  const invalidate = useInvalidateTracker();
  const [files, setFiles] = useState<File[]>([]);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: emptyForm(shelf),
  });
  const [title, creator, url] = useWatch({
    control: form.control,
    name: ["title", "creator", "url"],
  });
  const submit = form.handleSubmit(async (values) => {
    const draft = toDraft(values);
    try {
      const id = await create.mutateAsync(draft);
      // Позиция уже создана: сбой кадров не должен оставлять форму открытой,
      // иначе повторная отправка создаст дубль
      const failed = await uploadImages(id, files);
      await invalidate();
      toast.success(`«${draft.title}» добавлено`);
      if (failed) {
        toast.error(`Не загрузились кадры: ${failed}. Добавь их в правке`);
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Добавить: ${shelf.title}`}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <ItemFields
          shelf={shelf}
          form={form}
          images={
            <ImagesField
              pendingLabel={files.length ? `Выбрано файлов: ${files.length}` : undefined}
              onAdd={(added) => setFiles((current) => [...current, ...added])}
            />
          }
        />
        <DuplicateNotice
          shelf={shelf}
          title={title}
          creator={creator.trim() || null}
          url={url.trim() || null}
        />
        <p className="text-xs text-faint">
          Фильм, серии или книгу можно прикрепить после добавления — в окне правки позиции.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={form.formState.isSubmitting}>
            Добавить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Загрузить кадры по одному, сохраняя порядок; вернуть число незагруженных */
async function uploadImages(itemId: string, files: ReadonlyArray<File>): Promise<number> {
  let failed = 0;
  for (const file of files) {
    try {
      await trackerApi.addImage(itemId, file);
    } catch {
      failed += 1;
    }
  }
  return failed;
}

/** Правка в виде строки: автосохранение сравнивает значения через === */
const draftKey = (draft: ItemDraft) => JSON.stringify(draft);

/**
 * Правка позиции без кнопки «Сохранить»: поля сохраняются после паузы во вводе,
 * кадры загружаются сразу, а несохранённое досохраняется при закрытии окна
 */
export function EditItemDialog({
  shelf,
  item,
  open,
  onOpenChange,
  initialPassId = null,
}: DialogProps & {
  readonly item: TrackedItem;
  /** Прошлый раз, выбранный на карточке: окно открывается на нём */
  readonly initialPassId?: string | null;
}) {
  const { pass, shown, passId, setPassId } = useShownPass(item, initialPassId);
  const update = useUpdateItem(item.id);
  const addImages = useAddImages(item.id);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(item),
    mode: "onChange",
  });
  const values = useWatch({ control: form.control });
  const parsed = formSchema.safeParse(values);
  const key = parsed.success ? draftKey(toDraft(parsed.data)) : null;

  const [initialKey] = useState(() => draftKey(toDraft(toFormValues(item))));
  // Пока в полях ошибка, сохраняется последнее верное состояние формы
  const [validKey, setValidKey] = useState(initialKey);
  if (key !== null && key !== validKey) {
    setValidKey(key);
  }
  // Что уже на сервере: от него считается, какие поля изменились
  const sent = useRef(initialKey);
  const save = useCallback(
    async (next: string) => {
      const changes = changedFields(JSON.parse(sent.current), JSON.parse(next));
      await update.mutateAsync(changes);
      sent.current = next;
    },
    [update],
  );
  const autosave = useAutosave(validKey, initialKey, save);
  useLeaveWarning(autosave.dirty || autosave.failed);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={item.title}
      description={KIND_LABELS[item.kind]}
      status={
        <SaveState
          saving={update.isPending || addImages.isPending}
          failed={autosave.failed}
          dirty={autosave.dirty}
          note={key === null ? "Исправь поля, пока не сохраняется" : undefined}
          onRetry={() => ignoreHandled(autosave.flush())}
        />
      }
    >
      {item.passes.length ? (
        <PassSelect
          passes={item.passes}
          value={passId}
          onChange={setPassId}
          className="mb-4 self-start"
        />
      ) : null}
      {pass ? (
        // key: другой раз — другие значения по умолчанию у формы просмотра
        <PastPassFields key={pass.id} shelf={shelf} shown={shown} pass={pass} />
      ) : (
        <>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => event.preventDefault()}
            noValidate
          >
            <ItemFields
              shelf={shelf}
              form={form}
              images={
                <ImagesField
                  item={item}
                  pendingLabel={addImages.isPending ? "Загружаю…" : undefined}
                  onAdd={(added) => addImages.mutate(added)}
                />
              }
            />
          </form>
          <div className="mt-4 flex justify-end">
            <Slot name="trackerItemActions" props={{ itemId: item.id }} />
          </div>
          <MediaFiles item={item} />
          <ItemQuotes item={item} />
        </>
      )}
    </Dialog>
  );
}

/**
 * Цитаты позиции: сохраняются сразу, как и остальные поля. Стоят после формы,
 * потому что вложить одну форму в другую нельзя
 */
function ItemQuotes({ item }: { readonly item: TrackedItem }) {
  const { add, update, remove, toDiary } = useItemQuotes(item.id);
  const diaryConnected = useDiaryConnected();
  return (
    <section aria-label="Цитаты" className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-xs font-medium text-muted">Цитаты</h3>
      <QuoteList
        quotes={item.quotes}
        onAdd={(draft) => add.mutateAsync(draft)}
        onUpdate={(id, draft) => update.mutateAsync({ id, ...draft })}
        onRemove={(id) => remove.mutateAsync(id)}
        onSendToDiary={diaryConnected ? (id) => toDiary.mutateAsync(id) : undefined}
        sourcePlaceholder="Персонаж, глава, страница или таймкод"
        emptyText="Цитат пока нет. Сохрани фразы, которые хочется запомнить: они уйдут и в заготовку поста."
      />
    </section>
  );
}
