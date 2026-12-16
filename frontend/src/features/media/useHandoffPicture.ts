import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { errorText } from "@/lib/errors";

import { takeHandoff, type HandoffTarget } from "./handoff";
import { decodeImage } from "./images";

/** Открыть картинку, которую передал другой инструмент раздела, если она есть */
export function useHandoffPicture(
  target: HandoffTarget,
  onPicture: (picture: ImageBitmap) => void,
) {
  // Забираем один раз при входе: повторный рендер не должен открыть её снова
  const [image] = useState(() => takeHandoff(target));
  const latest = useRef(onPicture);
  useEffect(() => {
    latest.current = onPicture;
  });

  useEffect(() => {
    if (!image) {
      return undefined;
    }
    let cancelled = false;
    decodeImage(image).then(
      (picture) => {
        if (!cancelled) {
          latest.current(picture);
        }
      },
      (error: unknown) => toast.error(errorText(error, "Не удалось открыть картинку")),
    );
    return () => {
      cancelled = true;
    };
  }, [image]);
}
