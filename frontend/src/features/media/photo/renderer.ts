import type { Picture } from "../images";
import { canvasToBlob, MediaOutputError } from "../output";
import { hueToRgb, type Adjustments } from "./adjustments";
import { applyGeometry, type Geometry } from "./geometry";
import { FRAGMENT_SHADER, VERTEX_SHADER } from "./shader";

/** Уменьшение ползунков в доли: ±100 % → ±1 */
const PERCENT = 100;

/** Значения для шейдера: имена совпадают с uniform без приставки u_ */
const SCALAR_UNIFORMS = [
  "exposure",
  "contrast",
  "highlights",
  "shadows",
  "saturation",
  "warmth",
  "tint",
  "fade",
  "sharpen",
  "grain",
  "vignette",
  "shadowTone",
  "highlightTone",
] as const satisfies ReadonlyArray<keyof Adjustments>;

/** Квадрат из двух треугольников на весь холст */
const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new MediaOutputError("Видеокарта не дала собрать фильтры");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new MediaOutputError(`Фильтры не собрались: ${gl.getShaderInfoLog(shader) ?? ""}`);
  }
  return shader;
}

function link(gl: WebGLRenderingContext): WebGLProgram {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new MediaOutputError(`Фильтры не собрались: ${gl.getProgramInfoLog(program) ?? ""}`);
  }
  return program;
}

/**
 * Обработка фото на видеокарте. Холст имеет размер картинки, поэтому один и тот же
 * рендер служит и предпросмотром (холст уменьшен стилями), и экспортом в полном размере
 */
export class PhotoRenderer {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  /** Зерно одно на картинку, чтобы шум не «кипел» при каждом движении ползунка */
  private readonly seed = Math.random() * 100;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });
    if (!gl) {
      throw new MediaOutputError("Браузер не дал WebGL: включи аппаратное ускорение");
    }
    this.gl = gl;
    this.program = link(gl);
    gl.useProgram(this.program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
    const position = gl.getAttribLocation(this.program, "a_position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  /** Самая большая сторона картинки, которую примет видеокарта */
  get maxSize(): number {
    const size: unknown = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE);
    return typeof size === "number" ? size : 4096;
  }

  /** Загрузить картинку; холст принимает её размер */
  setImage(source: TexImageSource & { readonly width: number; readonly height: number }): void {
    const { gl } = this;
    this.canvas.width = source.width;
    this.canvas.height = source.height;
    gl.viewport(0, 0, source.width, source.height);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  render(values: Adjustments): void {
    const { gl } = this;
    SCALAR_UNIFORMS.forEach((name) => gl.uniform1f(this.uniform(name), values[name] / PERCENT));
    gl.uniform3fv(this.uniform("shadowColor"), hueToRgb(values.shadowHue));
    gl.uniform3fv(this.uniform("highlightColor"), hueToRgb(values.highlightHue));
    gl.uniform2f(this.uniform("texel"), 1 / this.canvas.width, 1 / this.canvas.height);
    gl.uniform1f(this.uniform("aspect"), this.canvas.width / this.canvas.height);
    gl.uniform1f(this.uniform("seed"), this.seed);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /**
   * Освободить видеокарту. Временные холсты отпускают контекст сразу: браузер держит лишь
   * несколько WebGL-холстов одновременно. Видимый холст контекст сохраняет, иначе
   * повторно подключённый к нему рендер получит потерянный контекст
   */
  dispose({ releaseContext = true }: { readonly releaseContext?: boolean } = {}): void {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteProgram(this.program);
    if (releaseContext) {
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }

  private uniform(name: string): WebGLUniformLocation | null {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, `u_${name}`));
    }
    return this.uniforms.get(name) ?? null;
  }
}

/**
 * Обработать фото в полном разрешении на отдельном холсте: результат не зависит от того,
 * что сейчас на экране (рамка обрезки, сравнение с исходником)
 */
export async function exportPhoto(
  picture: Picture,
  geometry: Geometry,
  values: Adjustments,
  type: string,
  quality?: number,
): Promise<Blob> {
  const renderer = new PhotoRenderer(document.createElement("canvas"));
  try {
    renderer.setImage(applyGeometry(picture, geometry, { crop: true, maxSide: renderer.maxSize }));
    renderer.render(values);
    return await canvasToBlob(renderer.canvas, type, quality);
  } finally {
    renderer.dispose();
  }
}
