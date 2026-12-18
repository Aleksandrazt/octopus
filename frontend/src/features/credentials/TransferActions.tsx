import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";

import { MIN_PASSPHRASE_LENGTH, type EncryptedSecretsFile } from "./api";
import {
  useEncryptedExport,
  useEncryptedImport,
  usePlainExport,
  usePlainImport,
  useReadTransferFile,
} from "./transferHooks";

/**
 * Кнопки выгрузки всех записей и загрузки их из файла. По умолчанию файл шифруется
 * паролем; открытый JSON остаётся по явному выбору и по-прежнему принимается импортом
 */
export function TransferActions() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [locked, setLocked] = useState<EncryptedSecretsFile | null>(null);
  const readFile = useReadTransferFile();
  const plainImport = usePlainImport();
  const busy = readFile.isPending || plainImport.isPending;

  const handleFile = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      readFile.mutate(file, {
        onSuccess: (transfer) => {
          if (transfer.encrypted) {
            setLocked(transfer.file);
          } else {
            plainImport.mutate(transfer.file);
          }
        },
      });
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
        aria-label="Импорт из файла"
        disabled={busy}
        onClick={() => fileInput.current?.click()}
      >
        <Upload className="size-4" />
        <span className="hidden lg:inline">Импорт</span>
      </Button>
      <Button aria-label="Экспорт в файл" onClick={() => setExporting(true)}>
        <Download className="size-4" />
        <span className="hidden lg:inline">Экспорт</span>
      </Button>
      <ExportDialog open={exporting} onOpenChange={setExporting} />
      {locked ? <UnlockDialog file={locked} onClose={() => setLocked(null)} /> : null}
    </>
  );
}

interface ExportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Пароль новой выгрузки; без шифрования — отдельной кнопкой с предупреждением */
function ExportDialog({ open, onOpenChange }: ExportDialogProps) {
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const encrypted = useEncryptedExport();
  const plain = usePlainExport();
  const short = passphrase.length > 0 && passphrase.length < MIN_PASSPHRASE_LENGTH;
  const mismatch = repeat.length > 0 && repeat !== passphrase;
  const ready = passphrase.length >= MIN_PASSPHRASE_LENGTH && repeat === passphrase;

  const close = () => {
    setPassphrase("");
    setRepeat("");
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title="Выгрузить все записи"
      description="Файл шифруется паролем: без него значения не прочитать. Пароль не сохраняется, запомни его."
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          encrypted.mutate(passphrase, { onSuccess: close });
        }}
      >
        <Field
          label="Пароль файла"
          hint={`Не короче ${MIN_PASSPHRASE_LENGTH} символов`}
          error={short ? `Пароль короче ${MIN_PASSPHRASE_LENGTH} символов` : undefined}
        >
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="new-password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          )}
        </Field>
        <Field label="Пароль ещё раз" error={mismatch ? "Пароли не совпадают" : undefined}>
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
            />
          )}
        </Field>
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="danger"
            title="В файле будут открытые значения всех записей"
            disabled={plain.isPending}
            onClick={() => plain.mutate(undefined, { onSuccess: close })}
          >
            Без шифрования
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || encrypted.isPending}>
            Выгрузить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

interface UnlockDialogProps {
  readonly file: EncryptedSecretsFile;
  readonly onClose: () => void;
}

/** Пароль зашифрованного файла импорта */
function UnlockDialog({ file, onClose }: UnlockDialogProps) {
  const [passphrase, setPassphrase] = useState("");
  const unlock = useEncryptedImport();

  return (
    <Dialog
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      title="Импорт зашифрованного файла"
      description="Введи пароль, которым файл зашифрован при выгрузке."
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          unlock.mutate({ file, passphrase }, { onSuccess: onClose });
        }}
      >
        <Field label="Пароль файла">
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="current-password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          className="self-end"
          disabled={!passphrase || unlock.isPending}
        >
          Импортировать
        </Button>
      </form>
    </Dialog>
  );
}
