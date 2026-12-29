import { Field, Input, Select } from "@/components/ui";

import { NEW_FOLDER, NO_FOLDER, type FolderChoice } from "./folderChoice";
import { FOLDER_TITLE_MAX } from "./options";

/** Выбор папки списком; у новой папки рядом появляется поле названия */
export function FolderField({ choice }: { readonly choice: FolderChoice }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Папка">
        {(control) => (
          <Select
            {...control}
            value={choice.value}
            onChange={(event) => choice.setValue(event.target.value)}
          >
            <option value={NO_FOLDER}>Без папки</option>
            {choice.folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.title}
              </option>
            ))}
            <option value={NEW_FOLDER}>Новая папка…</option>
          </Select>
        )}
      </Field>
      {choice.value === NEW_FOLDER ? (
        <Field label="Название новой папки" required>
          {(control) => (
            <Input
              {...control}
              value={choice.title}
              maxLength={FOLDER_TITLE_MAX}
              placeholder="Например, Достоевский"
              onChange={(event) => choice.setTitle(event.target.value)}
            />
          )}
        </Field>
      ) : null}
    </div>
  );
}
