import {
  Camera,
  FolderCheck,
  FolderInput,
  SlidersHorizontal,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { NavLink, useParams } from "react-router";
import { toast } from "sonner";

import { SECTIONS } from "@/app/sections";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { saveFolder, useSaveFolder } from "./output";
import { PhotoTool } from "./photo/PhotoTool";
import { RecorderTool } from "./recorder/RecorderTool";
import { ScreenshotTool } from "./screenshot/ScreenshotTool";

const TOOL_IDS = ["screenshot", "recorder", "photo"] as const;
type ToolId = (typeof TOOL_IDS)[number];

interface MediaTool {
  readonly title: string;
  readonly icon: LucideIcon;
  readonly component: ComponentType;
}

/** Инструменты раздела: новая вкладка — новая запись */
const TOOLS: Readonly<Record<ToolId, MediaTool>> = {
  screenshot: { title: "Скриншот", icon: Camera, component: ScreenshotTool },
  recorder: { title: "Запись экрана", icon: Video, component: RecorderTool },
  photo: { title: "Фоторедактор", icon: SlidersHorizontal, component: PhotoTool },
};

function isToolId(value: string | undefined): value is ToolId {
  return TOOL_IDS.some((id) => id === value);
}

/** Раздел «Фото и видео»: скриншоты с пометками, запись экрана и фоторедактор */
export function MediaPage() {
  const { tool: toolParam } = useParams();
  const tool: ToolId = isToolId(toolParam) ? toolParam : "screenshot";
  const Tool = TOOLS[tool].component;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.media} />
        <span className="hidden text-sm font-medium sm:inline">{SECTIONS.media.title}</span>
        <nav aria-label="Инструменты" className="flex items-center gap-1 sm:ml-3">
          {TOOL_IDS.map((id) => {
            const { title, icon: Icon } = TOOLS[id];
            return (
              <NavLink
                key={id}
                to={`/media/${id}`}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted hover:bg-raised hover:text-ink",
                  id === tool && "bg-raised text-ink",
                )}
              >
                <Icon className="size-4" />
                <span className="hidden md:inline">{title}</span>
              </NavLink>
            );
          })}
        </nav>
        <SaveFolderButton />
      </header>
      <div className="min-h-0 flex-1">
        <Tool key={tool} />
      </div>
    </div>
  );
}

/** Папка, куда сохраняются снимки, фото и записи; без неё файлы скачиваются */
function SaveFolderButton() {
  const { name, supported } = useSaveFolder();
  if (!supported) {
    return null;
  }
  const choose = async () => {
    try {
      await saveFolder.choose();
    } catch (error) {
      toast.error(errorText(error, "Не удалось выбрать папку"));
    }
  };
  return (
    <div className="ml-auto flex min-w-0 items-center gap-1">
      <Button
        variant="ghost"
        onClick={() => void choose()}
        title={
          name ? `Файлы сохраняются в папку «${name}». Сменить` : "Выбрать папку для сохранения"
        }
        className="min-w-0"
      >
        {name ? (
          <FolderCheck className="size-4 shrink-0 text-emerald-300" />
        ) : (
          <FolderInput className="size-4 shrink-0" />
        )}
        <span className="truncate">{name ?? "Папка для сохранения"}</span>
      </Button>
      {name ? (
        <IconButton
          label="Сохранять в загрузки"
          onClick={() => void saveFolder.forget()}
          className="text-faint"
        >
          ×
        </IconButton>
      ) : null}
    </div>
  );
}
