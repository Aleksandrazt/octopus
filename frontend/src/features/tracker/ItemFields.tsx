import type { ReactNode } from "react";
import { Controller, useWatch, type UseFormRegister, type UseFormReturn } from "react-hook-form";

import { Field, Input, Select, Textarea } from "@/components/ui/Field";

import { TRACK_STATUSES } from "./api";
import type { FormValues } from "./itemValues";
import {
  CREATOR_LABELS,
  EPISODIC_KINDS,
  KIND_LABELS,
  PROGRESS_LABELS,
  type TrackerShelf,
} from "./options";
import { RatingPicker } from "./RatingPicker";

interface ItemFieldsProps {
  readonly shelf: TrackerShelf;
  readonly form: UseFormReturn<FormValues>;
  /** Поле кадров: при создании копит файлы, при правке загружает сразу */
  readonly images: ReactNode;
}

/** Поля позиции, общие для создания и правки */
export function ItemFields({ shelf, form, images }: ItemFieldsProps) {
  const {
    register,
    control,
    formState: { errors },
  } = form;
  const kind = useWatch({ control, name: "kind" });
  const status = useWatch({ control, name: "status" });
  const progressLabels = PROGRESS_LABELS[kind];
  const finished = status === "completed" || status === "dropped";
  // У того, что ещё не начато, нет ни прогресса, ни даты начала
  const started = status !== "planned";

  return (
    <>
      <Field label="Название" required error={errors.title?.message}>
        {(props) => <Input {...props} {...register("title")} autoFocus />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {shelf.kinds.length > 1 ? (
          <Field label="Вид">
            {(props) => (
              <Select {...props} {...register("kind")}>
                {shelf.kinds.map((option) => (
                  <option key={option} value={option}>
                    {KIND_LABELS[option]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Статус">
          {(props) => (
            <Select {...props} {...register("status")}>
              {TRACK_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {shelf.statuses[option]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {finished ? (
        // Оценка появляется вместе с отметкой «завершено» или «брошено»
        <Field label="Оценка">
          {(_props, labelId) => (
            <Controller
              control={control}
              name="rating"
              render={({ field }) => (
                <RatingPicker value={field.value} onChange={field.onChange} labelId={labelId} />
              )}
            />
          )}
        </Field>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
        <Field label={CREATOR_LABELS[kind]} error={errors.creator?.message}>
          {(props) => <Input {...props} {...register("creator")} />}
        </Field>
        <Field label="Год" error={errors.year?.message}>
          {(props) => (
            <Input {...props} {...register("year")} inputMode="numeric" placeholder="1979" />
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Жанры" hint="Через запятую">
          {(props) => <Input {...props} {...register("genres")} placeholder="драма, фантастика" />}
        </Field>
        {kind === "game" ? (
          <Field label="Платформа" error={errors.platform?.message}>
            {(props) => <Input {...props} {...register("platform")} placeholder="PC, Switch" />}
          </Field>
        ) : (
          <RecommendedField register={register} error={errors.recommendedBy?.message} />
        )}
      </div>
      {kind === "game" ? (
        <RecommendedField register={register} error={errors.recommendedBy?.message} />
      ) : null}
      {progressLabels && started ? (
        <div className="grid grid-cols-3 gap-3">
          {EPISODIC_KINDS.has(kind) ? (
            <Field label="Сезон" error={errors.season?.message}>
              {(props) => <Input {...props} {...register("season")} inputMode="numeric" />}
            </Field>
          ) : null}
          <Field label={progressLabels.current} error={errors.progress?.message}>
            {(props) => <Input {...props} {...register("progress")} inputMode="numeric" />}
          </Field>
          <Field label={progressLabels.total} error={errors.progressTotal?.message}>
            {(props) => <Input {...props} {...register("progressTotal")} inputMode="numeric" />}
          </Field>
        </div>
      ) : null}
      {started ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Начала">
            {(props) => <Input {...props} {...register("startedAt")} type="date" />}
          </Field>
          {finished ? (
            <Field label={status === "dropped" ? "Бросила" : "Закончила"} hint="Пусто — сегодня">
              {(props) => <Input {...props} {...register("finishedAt")} type="date" />}
            </Field>
          ) : null}
        </div>
      ) : null}
      <Field label="Ссылка" error={errors.url?.message}>
        {(props) => <Input {...props} {...register("url")} type="url" placeholder="https://…" />}
      </Field>
      <Field label="Мысли и впечатления">
        {(props) => <Textarea {...props} {...register("comment")} />}
      </Field>
      {images}
    </>
  );
}

interface RecommendedFieldProps {
  readonly register: UseFormRegister<FormValues>;
  readonly error?: string;
}

function RecommendedField({ register, error }: RecommendedFieldProps) {
  return (
    <Field label="Кто посоветовал" error={error}>
      {(props) => <Input {...props} {...register("recommendedBy")} />}
    </Field>
  );
}
