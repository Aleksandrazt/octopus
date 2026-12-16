import {
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import { useHistory } from "../history";
import type { Picture } from "../images";
import { clampRect, isUsableRect, rectFromPoints, type Point, type Rect } from "../region";
import {
  constrainEnd,
  EMPTY_DOCUMENT,
  isMeaningful,
  isSpanKind,
  moveShape,
  newShapeId,
  nextStepNumber,
  replaceShape,
  shapeAt,
  type Annotated,
  type Shape,
  type TextShape,
} from "./shapes";
import { strokeWidth, type SizeId, type ToolId } from "./tools";
import { displayRatio, useCanvasPoint } from "./useCanvasPointer";

/** Что происходит, пока зажата кнопка мыши */
type Gesture =
  | { readonly kind: "draw" }
  | { readonly kind: "move"; readonly start: Point; readonly original: Shape }
  | { readonly kind: "crop"; readonly start: Point };

/** Подпись, которую сейчас набирают поверх холста */
export interface TextDraft {
  readonly id: string;
  readonly at: Point;
  readonly value: string;
  /** Подпись уже была на картинке и её правят, а не создают */
  readonly existing: boolean;
}

/** Допуск щелчка по пометке в пикселях экрана */
const HIT_TOLERANCE_PX = 6;

function upsert(shapes: ReadonlyArray<Shape>, shape: Shape): Shape[] {
  return shapes.some((item) => item.id === shape.id)
    ? replaceShape(shapes, shape)
    : [...shapes, shape];
}

/** Состояние редактора пометок: документ с отменой, инструмент, черновик жеста */
export function useAnnotations(picture: Picture, canvas: RefObject<HTMLCanvasElement | null>) {
  const history = useHistory<Annotated>(EMPTY_DOCUMENT);
  const document = history.value;
  const [tool, setToolState] = useState<ToolId>("arrow");
  const [color, setColor] = useState<string>("#ef4444");
  const [size, setSize] = useState<SizeId>("m");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Shape | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [cropDraft, setCropDraft] = useState<Rect | null>(null);
  const [text, setText] = useState<TextDraft | null>(null);

  const cropping = tool === "crop";
  const bounds = { width: picture.width, height: picture.height };
  // В режиме обрезки видна вся картинка, иначе только рамка
  const view: Rect = (!cropping && document.crop) || { x: 0, y: 0, ...bounds };
  const toImage = useCanvasPoint(canvas, view);
  const width = strokeWidth(size, Math.max(bounds.width, bounds.height));
  const selected = document.shapes.find((shape) => shape.id === selectedId) ?? null;

  const commitShape = (shape: Shape) => {
    if (!isMeaningful(shape)) {
      return;
    }
    history.push((current) => ({ ...current, shapes: upsert(current.shapes, shape) }));
    setSelectedId(shape.id);
  };

  const commitText = () => {
    if (!text) {
      return;
    }
    const value = text.value.replace(/\s+$/, "");
    const shape: TextShape = { id: text.id, kind: "text", at: text.at, text: value, color, width };
    const original = document.shapes.find((item) => item.id === text.id);
    if (original?.kind === "text") {
      // Правка подписи сохраняет её цвет и размер, пустая подпись удаляется
      history.push((current) => ({
        ...current,
        shapes: value
          ? replaceShape(current.shapes, { ...original, text: value })
          : current.shapes.filter((item) => item.id !== text.id),
      }));
    } else {
      commitShape(shape);
    }
    setText(null);
  };

  const setTool = (next: ToolId) => {
    commitText();
    setPreview(null);
    setGesture(null);
    setToolState(next);
    setCropDraft(next === "crop" ? document.crop : null);
    if (next !== "select") {
      setSelectedId(null);
    }
  };

  const editText = (shape: TextShape) =>
    setText({ id: shape.id, at: shape.at, value: shape.text, existing: true });

  const startGesture = (point: Point) => {
    const tolerance = HIT_TOLERANCE_PX * displayRatio(canvas.current);
    const hit = shapeAt(document.shapes, point, tolerance);
    if (tool === "select") {
      setSelectedId(hit?.id ?? null);
      setGesture(hit ? { kind: "move", start: point, original: hit } : null);
      return;
    }
    if (tool === "text") {
      if (hit?.kind === "text") {
        editText(hit);
      } else {
        setText({ id: newShapeId(), at: point, value: "", existing: false });
      }
      return;
    }
    if (tool === "step") {
      const number = nextStepNumber(document.shapes);
      commitShape({ id: newShapeId(), kind: "step", at: point, number, color, width });
      return;
    }
    if (tool === "crop") {
      setGesture({ kind: "crop", start: point });
      setCropDraft(null);
      return;
    }
    const base = { id: newShapeId(), color, width };
    setPreview(
      isSpanKind(tool)
        ? { ...base, kind: tool, from: point, to: point }
        : { ...base, kind: tool, points: [point] },
    );
    setGesture({ kind: "draw" });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) {
      return;
    }
    commitText();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startGesture(toImage(event));
  };

  /** Двойной щелчок по подписи в режиме выбора открывает её правку */
  const onDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (tool !== "select") {
      return;
    }
    const tolerance = HIT_TOLERANCE_PX * displayRatio(canvas.current);
    const hit = shapeAt(document.shapes, toImage(event), tolerance);
    if (hit?.kind === "text") {
      setGesture(null);
      editText(hit);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!gesture) {
      return;
    }
    const point = toImage(event);
    if (gesture.kind === "move") {
      const dx = point.x - gesture.start.x;
      const dy = point.y - gesture.start.y;
      setPreview(moveShape(gesture.original, dx, dy));
      return;
    }
    if (gesture.kind === "crop") {
      setCropDraft(clampRect(rectFromPoints(gesture.start, point), bounds));
      return;
    }
    setPreview((current) => {
      if (!current) {
        return current;
      }
      if ("points" in current) {
        return { ...current, points: [...current.points, point] };
      }
      if ("from" in current) {
        const to = event.shiftKey ? constrainEnd(current.kind, current.from, point) : point;
        return { ...current, to };
      }
      return current;
    });
  };

  const onPointerUp = () => {
    if (preview) {
      commitShape(preview);
    }
    setPreview(null);
    setGesture(null);
  };

  const applyCrop = () => {
    const crop = cropDraft && isUsableRect(cropDraft) ? cropDraft : null;
    history.push((current) => ({ ...current, crop }));
    setCropDraft(null);
    setToolState("select");
  };

  const restyleSelected = (change: Partial<Pick<Shape, "color" | "width">>) => {
    if (selected) {
      history.push(
        (current) => ({
          ...current,
          shapes: replaceShape(current.shapes, { ...selected, ...change }),
        }),
        `style-${selected.id}`,
      );
    }
  };

  const chooseColor = (next: string) => {
    setColor(next);
    restyleSelected({ color: next });
  };

  const chooseSize = (next: SizeId) => {
    setSize(next);
    restyleSelected({ width: strokeWidth(next, Math.max(bounds.width, bounds.height)) });
  };

  const deleteSelected = () => {
    if (!selectedId) {
      return;
    }
    history.push((current) => ({
      ...current,
      shapes: current.shapes.filter((shape) => shape.id !== selectedId),
    }));
    setSelectedId(null);
  };

  const clearAll = () => {
    history.push(EMPTY_DOCUMENT);
    setSelectedId(null);
  };

  // Пока правят подпись, на холсте её не рисуем: текст виден в поле ввода
  const visibleShapes = document.shapes.filter((shape) => shape.id !== text?.id);
  const shapes = preview ? upsert(visibleShapes, preview) : visibleShapes;

  return {
    document,
    shapes,
    view,
    tool,
    setTool,
    color,
    chooseColor,
    size,
    chooseSize,
    width,
    selected: preview && preview.id === selectedId ? preview : selected,
    cropDraft,
    text,
    setText,
    commitText,
    applyCrop,
    deleteSelected,
    clearAll,
    history,
    pointer: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick,
      // Иначе браузер после щелчка переведёт фокус на страницу и поле подписи сразу закроется
      onMouseDown: (event: ReactMouseEvent) => event.preventDefault(),
    },
  };
}
