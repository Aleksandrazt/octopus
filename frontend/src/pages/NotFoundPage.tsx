import { House, MapPinOff } from "lucide-react";
import { Link, useLocation } from "react-router";

import { buttonClassName, StatePanel } from "@/components/ui";

/** Неизвестный адрес: говорим об этом прямо и ведём на главную, а не перебрасываем молча */
export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <StatePanel
      icon={MapPinOff}
      title="Страница не найдена"
      action={
        <Link to="/" className={buttonClassName({ variant: "primary" })}>
          <House className="size-4" />
          На главную
        </Link>
      }
    >
      <h1 className="sr-only">Страница не найдена</h1>
      По адресу <code className="break-all text-ink">{pathname}</code> ничего нет. Возможно, раздел
      убран или в ссылке опечатка.
    </StatePanel>
  );
}
