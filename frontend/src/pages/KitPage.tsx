import { Inbox, Landmark, Layers, Palette, Plus, Search as SearchIcon, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { SECTIONS } from "@/app/sections";
import {
  Badge,
  Button,
  Card,
  CardSection,
  Chip,
  Confirm,
  EmptyState,
  Field,
  IconButton,
  InlineNotice,
  Input,
  PageHeader,
  PageTitle,
  SearchInput,
  Select,
  ChoiceSelect,
  SidebarSection,
  Spinner,
  StatePanel,
  TONES,
  type Tone,
} from "@/components/ui";
import { THEME_TOKENS, tokenVariable } from "@/theme";

const TONE_NAMES = Object.keys(TONES).filter((name): name is Tone => name in TONES);

/** Витрина библиотеки компонентов: все детали с вариантами на одной странице */
export function KitPage() {
  return (
    <div className="flex h-full flex-col">
      <PageHeader>
        <Layers className="size-4 text-faint" />
        <span className="text-sm font-medium">Библиотека компонентов</span>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 sm:p-6">
          <p className="text-sm text-muted">
            Детали, из которых собраны разделы. Импорт — из <code>@/components/ui</code>. Новый
            раздел начинай с SectionHeader, а для списков бери EmptyState, SearchInput и Chip.
          </p>
          <ColorsDemo />
          <ButtonsDemo />
          <BadgesDemo />
          <FormDemo />
          <StatesDemo />
          <HeadingsDemo />
        </div>
      </div>
    </div>
  );
}

function Swatches({ children }: { readonly children: ReactNode }) {
  return <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{children}</div>;
}

function ColorsDemo() {
  return (
    <CardSection
      title="Цвета"
      description="Токены текущей темы: значения по умолчанию из index.css, поверх них — тема из src/theme. Смысловые цвета success, warning, danger и info — для состояний, а не для украшения"
    >
      <Swatches>
        {THEME_TOKENS.map((token) => (
          <div key={token} className="flex flex-col gap-1">
            <span
              className="h-10 rounded-md border border-line"
              style={{ background: `var(${tokenVariable(token)})` }}
            />
            <code className="text-xs text-muted">{token}</code>
          </div>
        ))}
      </Swatches>
    </CardSection>
  );
}

function ButtonsDemo() {
  return (
    <CardSection
      title="Кнопки"
      description="Button: варианты primary, secondary, ghost, danger и размеры md и sm. Для ссылок — buttonClassName"
      actions={
        <Confirm
          trigger={<Button variant="danger">Удалить</Button>}
          title="Удалить запись?"
          subject="Пример записи"
          description="Так выглядит подтверждение необратимого действия"
          confirmLabel="Удалить"
          onConfirm={() => undefined}
        />
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary">
          <Plus className="size-4" />
          Добавить
        </Button>
        <Button>Обычная</Button>
        <Button variant="ghost">Тихая</Button>
        <Button disabled>Недоступна</Button>
        <Button size="sm">Маленькая</Button>
        <Button size="sm" variant="ghost">
          <Trash2 className="size-3.5" />
          Убрать
        </Button>
        <IconButton label="Удалить">
          <Trash2 className="size-4" />
        </IconButton>
        <IconButton label="Добавить" variant="secondary">
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="Удалить" size="sm">
          <Trash2 className="size-3.5" />
        </IconButton>
      </div>
    </CardSection>
  );
}

function BadgesDemo() {
  const [pressed, setPressed] = useState<Tone>("accent");
  return (
    <CardSection
      title="Метки и фильтры"
      description="Badge — статус или тег, Chip — нажимаемый фильтр с aria-pressed"
    >
      <div className="flex flex-wrap gap-1.5">
        {TONE_NAMES.map((tone) => (
          <Badge key={tone} tone={tone}>
            {tone}
          </Badge>
        ))}
      </div>
      <div role="group" aria-label="Тон фильтра" className="flex flex-wrap gap-1.5">
        {TONE_NAMES.map((tone) => (
          <Chip key={tone} tone={tone} pressed={pressed === tone} onClick={() => setPressed(tone)}>
            {tone}
          </Chip>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Chip size="md" pressed>
          Фильтр md
        </Chip>
        <Chip size="md" pressed={false}>
          Выключен
        </Chip>
      </div>
    </CardSection>
  );
}

const KIT_SIZES = ["s", "m", "l"] as const;
const KIT_SIZE_LABELS = { s: "Маленький", m: "Средний", l: "Большой" } as const satisfies Record<
  (typeof KIT_SIZES)[number],
  string
>;

function FormDemo() {
  const [search, setSearch] = useState("");
  const [size, setSize] = useState<(typeof KIT_SIZES)[number]>("m");
  return (
    <CardSection title="Формы" description="Field связывает подпись, подсказку и ошибку с полем">
      <SearchInput
        value={search}
        onValueChange={setSearch}
        placeholder="Поиск с крестиком очистки"
        aria-label="Пример поиска"
        clearable
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Название" required hint="Подсказка всплывает при наведении">
          {(control) => <Input {...control} placeholder="Например, отпуск" />}
        </Field>
        <Field label="Цена" error="Число больше нуля">
          {(control) => <Input {...control} defaultValue="-5" />}
        </Field>
        <Field label="Статус">
          {(control) => (
            <Select {...control}>
              <option>Хочу</option>
              <option>Куплено</option>
            </Select>
          )}
        </Field>
        <Field label="Размер" hint="ChoiceSelect отдаёт значение с его типом">
          {(control) => (
            <ChoiceSelect
              {...control}
              choices={KIT_SIZES}
              label={(size) => KIT_SIZE_LABELS[size]}
              value={size}
              onChoose={setSize}
            />
          )}
        </Field>
      </div>
    </CardSection>
  );
}

function StatesDemo() {
  return (
    <CardSection
      title="Состояния"
      description="Пустой список, загрузка, сообщения в форме и пустая область на всю высоту"
    >
      <EmptyState icon={Inbox} action={<Button variant="primary">Добавить</Button>}>
        Здесь пусто. EmptyState объясняет, что появится в списке и как это добавить.
      </EmptyState>
      <div className="flex items-center gap-2 text-sm text-muted">
        <Spinner /> Spinner для загрузки
      </div>
      <InlineNotice tone="info" title="Подсказка">
        InlineNotice с тоном info: чего-то не хватает, но работать можно.
      </InlineNotice>
      <InlineNotice title="Не удалось сохранить">InlineNotice с тоном error.</InlineNotice>
      <div className="grid gap-3 sm:grid-cols-2">
        <Card padding="none" className="h-56">
          <StatePanel icon={SearchIcon} title="Ничего не нашлось">
            StatePanel заполняет область целиком.
          </StatePanel>
        </Card>
        <Card padding="none" className="h-56">
          <StatePanel
            icon={Palette}
            tone="error"
            title={`Раздел «${SECTIONS.diary.title}» недоступен`}
          >
            Тон error — для сбоев загрузки.
          </StatePanel>
        </Card>
      </div>
    </CardSection>
  );
}

function HeadingsDemo() {
  return (
    <CardSection
      title="Заголовки и боковые блоки"
      description="PageTitle — заголовок страницы, SidebarSection — блок боковой колонки"
    >
      <div className="flex flex-col gap-2">
        <PageTitle>Заголовок страницы</PageTitle>
        <PageTitle variant="compact">Заголовок рабочей области</PageTitle>
        <PageTitle variant="gallery">Заголовок зала</PageTitle>
      </div>
      <SidebarSection
        icon={<Landmark className="size-4 text-section-museum" />}
        title="Блок боковой колонки"
        action={<Button size="sm">Ещё</Button>}
      >
        <p className="text-sm text-muted">Содержимое блока, например работа дня в дневнике.</p>
      </SidebarSection>
    </CardSection>
  );
}
