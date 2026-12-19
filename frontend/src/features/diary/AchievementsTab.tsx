import { Slot } from "@/app/Slot";

import { DiaryLayout } from "./DiaryLayout";

/** Вкладка «Ачивки»: содержимое встраивает раздел ачивок через слот diaryAchievements */
export function AchievementsTab() {
  return (
    <DiaryLayout>
      <Slot name="diaryAchievements" props={{}} />
    </DiaryLayout>
  );
}
