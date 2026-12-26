import { File as NodeFile } from "node:buffer";

/**
 * Файлы в телах запросов под jsdom.
 *
 * Новые версии Node собирают и разбирают FormData глобальным классом File, а в тестах под
 * этим именем лежит File из jsdom. У него нет stream(), и чтение тела с файлом не
 * заканчивается никогда, а разобранный файл Node не признаёт своим. Поэтому на время сборки
 * запроса и разбора формы глобальным становится File из Node: так же ведёт себя Node 22 в CI.
 * Модуль подключается раньше MSW: тот запоминает Request при загрузке
 */
const jsdomFile = globalThis.File;
let users = 0;

function takeNodeFile(): void {
  users += 1;
  globalThis.File = NodeFile as unknown as typeof File;
}

/** Разборы форм могут идти одновременно: File из jsdom возвращает последний */
function releaseNodeFile(): void {
  users -= 1;
  if (users === 0) {
    globalThis.File = jsdomFile;
  }
}

globalThis.Request = new Proxy(globalThis.Request, {
  construct(target, args, newTarget) {
    takeNodeFile();
    try {
      return Reflect.construct(target, args, newTarget) as Request;
    } finally {
      releaseNodeFile();
    }
  },
});

// Request в тестах — наследник Vitest, а копии запроса создаёт сам Node: метод общий у предка
const nodeRequest = Object.getPrototypeOf(globalThis.Request.prototype) as Request;
const parseForm = Response.prototype.formData;

nodeRequest.formData = async function formData(this: Request) {
  // Тело дочитывается заранее, чтобы подмена длилась только сам разбор
  const body = new Response(await this.arrayBuffer(), { headers: this.headers });
  takeNodeFile();
  try {
    return await parseForm.call(body);
  } finally {
    releaseNodeFile();
  }
};
