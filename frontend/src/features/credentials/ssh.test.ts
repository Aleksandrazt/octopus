import { describe, expect, it } from "vitest";

import { parseSsh } from "./ssh";

describe("разбор строки ssh", () => {
  it.each([
    ["ssh -p 2763 a.carkova@203.0.113.5", { user: "a.carkova", host: "203.0.113.5", port: "2763" }],
    ["ssh -p2222 root@example.com", { user: "root", host: "example.com", port: "2222" }],
    ["ssh example.com", { user: null, host: "example.com", port: null }],
    ["ssh -l deploy -i ~/.ssh/id host -p 22", { user: "deploy", host: "host", port: "22" }],
    ["ssh -v ssh://ops@10.0.0.1:2200", { user: "ops", host: "10.0.0.1", port: "2200" }],
    ["  ssh   -o StrictHostKeyChecking=no  u@h  ", { user: "u", host: "h", port: null }],
  ])("%s", (command, expected) => {
    expect(parseSsh(command)).toEqual(expected);
  });

  it.each(["", "scp file host:", "ssh", "ssh -p 22", "ssh -i key"])(
    "не считает адресом «%s»",
    (command) => {
      expect(parseSsh(command)).toBeNull();
    },
  );
});
