import { Bot } from "lucide-react";
import { Link } from "react-router";

import { useServicesHealth } from "@/api/useServicesHealth";
import { Badge, FOCUS_RING, type Tone } from "@/components/ui";
import { cn } from "@/lib/cn";

import { botState, type BotState } from "./botState";
import { BotSwitch } from "./BotSwitch";
import { useLiveBotStatus } from "./hooks";

const TELEGRAM_SERVICE = "telegram";

interface BadgeView {
  readonly label: string;
  readonly tone: Tone;
  readonly hint: string;
}

const VIEWS: Readonly<Record<BotState, BadgeView>> = {
  working: { label: "Бот включён", tone: "success", hint: "Бот Telegram отвечает" },
  broken: { label: "Бот без связи", tone: "danger", hint: "Бот включён, но связи нет" },
  off: { label: "Бот выключен", tone: "neutral", hint: "Бот не отвечает с этого компьютера" },
  unconfigured: { label: "Бот не настроен", tone: "neutral", hint: "Нет токена или пользователей" },
};

const NOT_INSTALLED: BadgeView = {
  label: "Бот не установлен",
  tone: "neutral",
  hint: "Блок «Бот Telegram» на этом компьютере не запущен",
};

/** Бот Telegram в шапке командного центра: состояние и выключатель */
export function BotBadge() {
  const { isChecking, isConnected } = useServicesHealth();
  if (isChecking) return null;
  // Отключённому сервису запросов не шлём и ссылку на его журнал не даём: журнала нет
  return isConnected(TELEGRAM_SERVICE) ? <LiveBadge /> : <BadgeFace view={NOT_INSTALLED} />;
}

function LiveBadge() {
  const status = useLiveBotStatus();
  if (status.isPending) return null;
  const view = VIEWS[status.isError ? "broken" : botState(status.data)];
  return (
    <>
      <Link to="/center/logs?service=telegram" className={cn("rounded-full", FOCUS_RING)}>
        <BadgeFace view={view} />
      </Link>
      {status.data && !status.isError ? <BotSwitch compact status={status.data} /> : null}
    </>
  );
}

function BadgeFace({ view }: { readonly view: BadgeView }) {
  return (
    <Badge tone={view.tone} title={view.hint}>
      <Bot aria-hidden className="size-3.5" />
      {view.label}
    </Badge>
  );
}
