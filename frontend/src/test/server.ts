import { setupServer } from "msw/node";

import { handlers } from "@/mocks/handlers";

/** Тот же поддельный API, что в режиме mock, но для Node */
export const server = setupServer(...handlers);
