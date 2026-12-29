import { Slot } from "@/app/Slot";

import { DiaryLayout } from "./DiaryLayout";

/** Вкладка «Мудборды»: содержимое встраивает раздел мудбордов через слот diaryMoodboards */
export function MoodboardsTab() {
  return (
    <DiaryLayout>
      <Slot name="diaryMoodboards" props={{ basePath: "/diary/moodboards" }} />
    </DiaryLayout>
  );
}
