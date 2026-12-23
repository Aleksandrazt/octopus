import {
  Camera,
  FolderCheck,
  FolderInput,
  LayoutGrid,
  type LucideIcon,
  SlidersHorizontal,
  Video,
  X,
} from "lucide-react";
import type { ComponentType } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";

import { Button, HeaderTabs, IconButton, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { errorText } from "@/lib/errors";

import { CollageTool } from "./collage/CollageTool";
import { saveFolder, useSaveFolder } from "./output";
import { PhotoTool } from "./photo/PhotoTool";
import { RecorderTool } from "./recorder/RecorderTool";
import { ScreenshotTool } from "./screenshot/ScreenshotTool";

const TOOL_IDS = ["screenshot", "recorder", "photo", "collage"] as const;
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
  collage: { title: "Коллаж", icon: LayoutGrid, component: CollageTool },
};

function isToolId(value: string | undefined): value is ToolId {
  return TOOL_IDS.some((id) => id === value);
}

/** Раздел «Фото и видео»: скриншоты с пометками, запись экрана, фоторедактор и коллажи */
export function MediaPage() {
  const { tool: toolParam } = useParams();
  const tool: ToolId = isToolId(toolParam) ? toolParam : "screenshot";
  const Tool = TOOLS[tool].component;

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.media}
        tabs={
          <HeaderTabs
            label="Инструменты"
            labelFrom="md"
            tabs={TOOL_IDS.map((id) => ({
              to: `/media/${id}`,
              label: TOOLS[id].title,
              icon: TOOLS[id].icon,
              active: id === tool,
            }))}
          />
        }
        actions={<SaveFolderButton />}
      />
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
    <div className="flex min-w-0 items-center gap-1">
      <Button
        variant="ghost"
        aria-label={name ?? "Папка для сохранения"}
        onClick={() => void choose()}
        title={
          name ? `Файлы сохраняются в папку «${name}». Сменить` : "Выбрать папку для сохранения"
        }
        className="min-w-0"
      >
        {name ? (
          <FolderCheck className="size-4 shrink-0 text-success" />
        ) : (
          <FolderInput className="size-4 shrink-0" />
        )}
        <span className="hidden truncate sm:inline">{name ?? "Папка для сохранения"}</span>
      </Button>
      {name ? (
        <IconButton
          label="Сохранять в загрузки"
          onClick={() => void saveFolder.forget()}
          className="text-faint"
        >
          <X className="size-4" />
        </IconButton>
      ) : null}
    </div>
  );
}
