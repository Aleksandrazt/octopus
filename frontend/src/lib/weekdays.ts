/** Дни недели по ISO, как в services/planner/recurrence.py и у расписаний ухода: 1 — понедельник */
export const WEEKDAYS = [
  { value: 1, short: "Пн", long: "пн" },
  { value: 2, short: "Вт", long: "вт" },
  { value: 3, short: "Ср", long: "ср" },
  { value: 4, short: "Чт", long: "чт" },
  { value: 5, short: "Пт", long: "пт" },
  { value: 6, short: "Сб", long: "сб" },
  { value: 7, short: "Вс", long: "вс" },
] as const;
