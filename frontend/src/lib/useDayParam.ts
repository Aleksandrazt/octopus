import { useLocation, useNavigate, useParams } from "react-router";

import { parseIsoDate, today } from "./dates";

/** День из адреса basePath/:date; без даты или с неверной датой — сегодня */
export function useDayParam(basePath: string): [string, (day: string) => void] {
  const { date } = useParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const day = date && parseIsoDate(date) ? date : today();
  return [day, (next) => navigate(`${basePath}/${next}${search}`, { replace: true })];
}
