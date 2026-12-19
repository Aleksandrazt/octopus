import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";

import { cn } from "@/lib/cn";
import { safeHref } from "@/lib/safeHref";

interface TextEditorProps {
  /** HTML текста; новое значение снаружи (возврат версии) заменяет содержимое */
  readonly value: string;
  readonly onChange: (html: string) => void;
  /** Ввод закрыт, пока сервер меняет текст: правки иначе затёрлись бы его ответом */
  readonly readOnly?: boolean;
}

/** Пустой документ TipTap отдаёт как один пустой абзац; для сервиса это пустой текст */
const EMPTY_DOCUMENT = "<p></p>";

/**
 * Поле от курсора до края видимой области, как в Google Docs: при наборе у нижнего края
 * текст сам уезжает вверх, и строка с курсором не прилипает к краю
 */
const CARET_MARGIN = { top: 96, bottom: 160, left: 0, right: 0 };

function normalized(html: string): string {
  return html === EMPTY_DOCUMENT ? "" : html;
}

/** Текстовый редактор поста: разметка как в документах, панель кнопок, отмена и повтор */
export function TextEditor({ value, onChange, readOnly = false }: TextEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        codeBlock: false,
        link: { openOnClick: false, autolink: true },
      }),
      Placeholder.configure({ placeholder: "Начни писать пост…" }),
    ],
    content: value,
    editorProps: {
      attributes: {
        "aria-label": "Текст публикации",
        role: "textbox",
        "aria-multiline": "true",
        // Язык нужен для переносов по слогам при выравнивании по ширине
        lang: "ru",
        // Поле дотягивается до низа окна и растёт вместе с текстом, как лист в документах;
        // шрифт, интервал и отступы абзацев — в .prose-post
        class: "prose-post min-h-[calc(100dvh-16rem)] px-6 py-5 outline-none md:px-12 md:py-10",
      },
      // ProseMirror прокручивает к курсору при каждом вводе; запас не даёт строке
      // уйти под край прокручиваемой области страницы
      scrollThreshold: CARET_MARGIN,
      scrollMargin: CARET_MARGIN,
    },
    onUpdate: ({ editor: current }) => onChange(normalized(current.getHTML())),
  });

  // Текст поменялся на сервере: подставляем его, не порождая лишнего сохранения
  useEffect(() => {
    if (editor && normalized(editor.getHTML()) !== value) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  return (
    <div
      aria-busy={readOnly}
      className={cn(
        "rounded-xl border border-line bg-canvas focus-within:border-accent/70",
        readOnly && "opacity-70",
      )}
    >
      {editor ? <Toolbar editor={editor} disabled={readOnly} /> : null}
      <EditorContent editor={editor} />
    </div>
  );
}

interface ToolbarAction {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly active?: (editor: Editor) => boolean;
  readonly run: (editor: Editor) => void;
}

function toggleLink(editor: Editor) {
  if (editor.isActive("link")) {
    editor.chain().focus().unsetLink().run();
    return;
  }
  const answer = window.prompt("Адрес ссылки", "https://");
  const href = answer === "https://" ? null : safeHref(answer);
  if (href) {
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  }
}

const GROUPS: ReadonlyArray<ReadonlyArray<ToolbarAction>> = [
  [
    {
      label: "Отменить",
      icon: Undo2,
      run: (editor) => editor.chain().focus().undo().run(),
    },
    {
      label: "Повторить",
      icon: Redo2,
      run: (editor) => editor.chain().focus().redo().run(),
    },
  ],
  [
    {
      label: "Жирный",
      icon: Bold,
      active: (editor) => editor.isActive("bold"),
      run: (editor) => editor.chain().focus().toggleBold().run(),
    },
    {
      label: "Курсив",
      icon: Italic,
      active: (editor) => editor.isActive("italic"),
      run: (editor) => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: "Подчёркнутый",
      icon: Underline,
      active: (editor) => editor.isActive("underline"),
      run: (editor) => editor.chain().focus().toggleUnderline().run(),
    },
    {
      label: "Зачёркнутый",
      icon: Strikethrough,
      active: (editor) => editor.isActive("strike"),
      run: (editor) => editor.chain().focus().toggleStrike().run(),
    },
    {
      label: "Ссылка",
      icon: Link2,
      active: (editor) => editor.isActive("link"),
      run: toggleLink,
    },
  ],
  [
    {
      label: "Заголовок",
      icon: Heading2,
      active: (editor) => editor.isActive("heading", { level: 2 }),
      run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: "Подзаголовок",
      icon: Heading3,
      active: (editor) => editor.isActive("heading", { level: 3 }),
      run: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      label: "Маркированный список",
      icon: List,
      active: (editor) => editor.isActive("bulletList"),
      run: (editor) => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Нумерованный список",
      icon: ListOrdered,
      active: (editor) => editor.isActive("orderedList"),
      run: (editor) => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Цитата",
      icon: Quote,
      active: (editor) => editor.isActive("blockquote"),
      run: (editor) => editor.chain().focus().toggleBlockquote().run(),
    },
  ],
];

const ACTIONS = GROUPS.flat();

function Toolbar({ editor, disabled }: { readonly editor: Editor; readonly disabled: boolean }) {
  // Подсветка кнопок следует за выделением, поэтому состояние читаем подпиской
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ACTIONS.map((action) => action.active?.(current) ?? false),
  });
  let index = 0;
  return (
    <div
      role="toolbar"
      aria-label="Форматирование"
      // Панель кнопок остаётся под рукой, пока длинный текст прокручивается
      className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 rounded-t-xl border-b border-line bg-panel px-2 py-1"
    >
      {GROUPS.map((group, groupIndex) => (
        <div key={groupIndex} className="flex items-center gap-0.5">
          {groupIndex > 0 ? <span className="mx-1 h-5 w-px bg-line" aria-hidden /> : null}
          {group.map((action) => {
            const pressed = active[index++] ?? false;
            const Icon = action.icon;
            return (
              <button
                key={action.label}
                type="button"
                title={action.label}
                aria-label={action.label}
                aria-pressed={action.active ? pressed : undefined}
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => action.run(editor)}
                className={cn(
                  "inline-flex size-7 items-center justify-center rounded text-muted hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-50",
                  pressed && "bg-section-notes/20 text-ink",
                )}
              >
                <Icon className="size-4" />
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
