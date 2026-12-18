import "react";

declare module "react" {
  /** Пользовательские свойства CSS (--имя) в style, например для классов вида grid-cols-(--имя) */
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined;
  }
}
