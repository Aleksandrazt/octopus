/** Вершинный шейдер: прямоугольник на весь холст */
export const VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * Обработка пикселя в порядке, как в мобильных редакторах: резкость, экспозиция,
 * баланс белого, контраст, светлые и тени, насыщенность, тонирование, выцветание,
 * виньетка и зерно. Значения приходят нормированными в диапазон −1…1 или 0…1
 */
export const FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_image;
uniform vec2 u_texel;
uniform float u_aspect;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_saturation;
uniform float u_warmth;
uniform float u_tint;
uniform float u_fade;
uniform float u_sharpen;
uniform float u_grain;
uniform float u_vignette;
uniform vec3 u_shadowColor;
uniform float u_shadowTone;
uniform vec3 u_highlightColor;
uniform float u_highlightTone;
uniform float u_seed;

float luma(vec3 color) {
  return dot(color, vec3(0.2126, 0.7152, 0.0722));
}

float random(vec2 point) {
  return fract(sin(dot(point, vec2(12.9898, 78.233)) + u_seed) * 43758.5453);
}

void main() {
  vec3 color = texture2D(u_image, v_uv).rgb;

  if (u_sharpen > 0.0) {
    vec3 around = texture2D(u_image, v_uv + vec2(u_texel.x, 0.0)).rgb
      + texture2D(u_image, v_uv - vec2(u_texel.x, 0.0)).rgb
      + texture2D(u_image, v_uv + vec2(0.0, u_texel.y)).rgb
      + texture2D(u_image, v_uv - vec2(0.0, u_texel.y)).rgb;
    color = clamp(color + (color - around * 0.25) * u_sharpen * 1.6, 0.0, 1.0);
  }

  color *= exp2(u_exposure * 1.2);

  color += vec3(u_warmth * 0.09, u_tint * -0.06, u_warmth * -0.09);

  float contrast = u_contrast >= 0.0 ? 1.0 + u_contrast * 0.8 : 1.0 + u_contrast * 0.6;
  color = (color - 0.5) * contrast + 0.5;

  float light = luma(clamp(color, 0.0, 1.0));
  float shadowMask = 1.0 - smoothstep(0.0, 0.55, light);
  float highlightMask = smoothstep(0.45, 1.0, light);
  color += u_shadows * 0.28 * shadowMask;
  color += u_highlights * 0.22 * highlightMask;

  float grey = luma(color);
  float saturation = u_saturation >= 0.0 ? 1.0 + u_saturation * 0.9 : 1.0 + u_saturation;
  color = mix(vec3(grey), color, saturation);

  light = luma(clamp(color, 0.0, 1.0));
  color += (u_shadowColor - 0.5) * u_shadowTone * 0.35 * pow(1.0 - light, 1.6);
  color += (u_highlightColor - 0.5) * u_highlightTone * 0.3 * pow(light, 1.6);

  color = color * (1.0 - u_fade * 0.22) + u_fade * 0.1;

  vec2 centered = (v_uv - 0.5) * vec2(u_aspect, 1.0) / max(u_aspect, 1.0);
  float distanceToCenter = length(centered) * 1.414;
  color *= 1.0 - u_vignette * 0.75 * smoothstep(0.35, 1.05, distanceToCenter);

  if (u_grain > 0.0) {
    float noise = random(v_uv / u_texel) - 0.5;
    float midtones = 1.0 - abs(luma(color) - 0.5) * 1.2;
    color += noise * u_grain * 0.16 * midtones;
  }

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
