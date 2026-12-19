import type { ComponentProps, ReactNode } from "react";
import { Controller, useWatch, type UseFormRegister, type UseFormReturn } from "react-hook-form";

import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { SuggestInput } from "@/components/ui/SuggestInput";

import { TRACK_STATUSES, type TitleKind } from "./api";
import { useCreators } from "./hooks";
import type { FormValues } from "./itemValues";
import {
  CREATOR_LABELS,
  EPISODIC_KINDS,
  GAME_PLATFORMS,
  KIND_LABELS,
  PROGRESS_LABELS,
  sameCreatorKinds,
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
  const platform = useWatch({ control, name: "platform" });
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
          {(props) => (
            <Controller
              control={control}
              name="creator"
              render={({ field }) => (
                <CreatorInput
                  {...props}
                  kind={kind}
                  ref={field.ref}
                  name={field.name}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
          )}
        </Field>
        <Field label="Год" error={errors.year?.message}>
          {(props) => (
            <Input {...props} {...register("year")} inputMode="numeric" placeholder="1979" />
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {kind === "game" ? (
          <Field label="Платформа" error={errors.platform?.message}>
            {(props) => (
              <Select {...props} {...register("platform")}>
                <option value="">Не указана</option>
                {platformChoices(platform).map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <RecommendedField register={register} error={errors.recommendedBy?.message} />
      </div>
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
        {(props) => (
          // Поле растёт по тексту, чтобы длинные мысли не прятались за прокруткой
          <Textarea
            {...props}
            {...register("comment")}
            className="field-sizing-content min-h-28 max-h-[60vh]"
          />
        )}
      </Field>
      {images}
    </>
  );
}

/**
 * Платформы на выбор. Старые записи хранят платформу свободным текстом вроде «PC, Switch»:
 * такое значение остаётся в списке, чтобы правка позиции его не стёрла
 */
function platformChoices(current: string): ReadonlyArray<string> {
  const value = current.trim();
  return value && !GAME_PLATFORMS.includes(value) ? [...GAME_PLATFORMS, value] : GAME_PLATFORMS;
}

type CreatorInputProps = Omit<ComponentProps<typeof SuggestInput>, "suggestions"> & {
  readonly kind: TitleKind;
};

/** Автор с подсказками из уже записанных авторов той же роли: режиссёры, студии, авторы */
function CreatorInput({ kind, ...props }: CreatorInputProps) {
  const { data: creators = [] } = useCreators(sameCreatorKinds(kind));
  return <SuggestInput {...props} suggestions={creators} />;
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
