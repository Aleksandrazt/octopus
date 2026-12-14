import { Download, Upload } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";

import { useExportSecrets, useImportSecrets } from "./hooks";

/** Кнопки выгрузки всех записей в JSON и загрузки записей из такого файла */
export function TransferActions() {
  const fileInput = useRef<HTMLInputElement>(null);
  const exportAll = useExportSecrets();
  const importFile = useImportSecrets();

  const handleFile = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      importFile.mutate(file);
    }
    // Сбрасываем выбор, чтобы тот же файл можно было загрузить ещё раз
    if (fileInput.current) {
      fileInput.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        aria-label="Файл импорта"
        className="hidden"
        onChange={(event) => handleFile(event.target.files)}
      />
      <Button
        aria-label="Импорт из JSON"
        disabled={importFile.isPending}
        onClick={() => fileInput.current?.click()}
      >
        <Upload className="size-4" />
        <span className="hidden lg:inline">Импорт</span>
      </Button>
      <Confirm
        trigger={
          <Button aria-label="Экспорт в JSON" disabled={exportAll.isPending}>
            <Download className="size-4" />
            <span className="hidden lg:inline">Экспорт</span>
          </Button>
        }
        title="Выгрузить все записи?"
        description="В файле будут открытые значения всех записей. Храни его в надёжном месте и удали, когда он станет не нужен."
        confirmLabel="Выгрузить"
        onConfirm={() => exportAll.mutate()}
      />
    </>
  );
}
