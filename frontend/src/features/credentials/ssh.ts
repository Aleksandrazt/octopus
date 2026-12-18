/** Адрес сервера из команды ssh */
interface SshTarget {
  readonly user: string | null;
  readonly host: string;
  readonly port: string | null;
}

/** Ключи ssh, у которых есть аргумент: его нельзя принять за адрес сервера */
const OPTIONS_WITH_ARGUMENT = new Set("BbcDEeFIiJLlmOoPpQRSWw".split(""));
const URI = /^ssh:\/\/(?:([^@/]+)@)?([^:/]+)(?::(\d+))?\/?$/;
const TARGET = /^(?:([^@]+)@)?(.+)$/;

/**
 * Разобрать строку вида `ssh -p 2763 user@host`. Возвращает null, если это не команда ssh
 * или в ней нет адреса сервера
 */
export function parseSsh(command: string): SshTarget | null {
  const [program, ...args] = command.trim().split(/\s+/);
  if (program !== "ssh") {
    return null;
  }
  let user: string | null = null;
  let port: string | null = null;
  let target: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (!arg.startsWith("-") || arg === "-") {
      target ??= arg;
      continue;
    }
    const option = arg[1] ?? "";
    // Аргумент ключа идёт слитно (-p2763) или следующим словом (-p 2763)
    let value: string | undefined = arg.slice(2) || undefined;
    if (value === undefined && OPTIONS_WITH_ARGUMENT.has(option)) {
      index += 1;
      value = args[index];
    }
    if (option === "p" && value) {
      port = value;
    } else if (option === "l" && value) {
      user = value;
    }
  }
  return target ? withTarget(target, user, port) : null;
}

function withTarget(target: string, user: string | null, port: string | null): SshTarget | null {
  const uri = URI.exec(target);
  if (uri) {
    return { user: uri[1] ?? user, host: uri[2] ?? "", port: uri[3] ?? port };
  }
  const plain = TARGET.exec(target);
  return plain?.[2] ? { user: plain[1] ?? user, host: plain[2], port } : null;
}
