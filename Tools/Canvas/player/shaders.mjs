// The brush for WebGL 2. painter/src/brush.rs is the reference, and
// Gallery Glow/BlankCanvas.metal is the same code for Apple TV.
const common = `#version 300 es
precision highp float;
precision highp sampler2D;
`;

export const strokeVertex = `${common}
layout(location = 0) in vec4 a0; // p0 p1
layout(location = 1) in vec4 a1; // p2 p3
layout(location = 2) in vec4 a2; // half width, taper, length
layout(location = 3) in vec4 a3; // first color, opacity
layout(location = 4) in vec4 a4; // last color, load
layout(location = 5) in vec4 a5; // dryness, truth, seed, softness
layout(location = 6) in vec4 a6; // relief
flat out vec4 k2, k3, k4, k5, k6;
out vec2 at;
out vec2 place;
void main() {
  float r = float(gl_VertexID / 2) / 24.0;
  float side = gl_VertexID % 2 == 0 ? 1.0 : -1.0;
  float hw = a2.x, len = a2.w;
  float s = r * (len + 2.0 * hw) - hw;
  float t = clamp(s / len, 0.0, 1.0), u = 1.0 - t;
  vec2 q = u * u * u * a0.xy + 3.0 * u * u * t * a0.zw + 3.0 * u * t * t * a1.xy + t * t * t * a1.zw;
  vec2 d = u * u * (a0.zw - a0.xy) + 2.0 * u * t * (a1.xy - a0.zw) + t * t * (a1.zw - a1.xy);
  if (length(d) <= 1e-4) d = a1.zw - a0.xy;
  d = length(d) > 1e-4 ? normalize(d) : vec2(1.0, 0.0);
  vec2 c = q + d * (s - t * len);
  float w = hw * mix(mix(a2.y, a2.z, t), 1.0, 4.0 * t * u) * 1.12 * side;
  place = c + vec2(-d.y, d.x) * w;
  at = vec2(s, 1.12 * side);
  k2 = a2; k3 = a3; k4 = a4; k5 = a5; k6 = a6;
  gl_Position = vec4(place.x / 1920.0 - 1.0, 1.0 - place.y / 1080.0, 0.0, 1.0);
}`;

export const strokeFragment = `${common}
flat in vec4 k2, k3, k4, k5, k6;
in vec2 at;
in vec2 place;
uniform sampler2D tile;
uniform sampler2D art;
uniform vec4 frame;  // part of the artwork on screen
uniform vec2 range;  // progress along the stroke
uniform float scale; // pixels per unit
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 body;
void main() {
  float s = at.x, v = at.y, hw = k2.x, len = k2.w;
  float along = (s + hw) / (len + 2.0 * hw);
  if (along < range.x || along >= range.y) discard;
  float opacity = k3.w, dry = k5.x, truth = k5.y, soft = k5.w;
  float q = clamp(pow(24.0 / hw, 0.35), 0.45, 2.2);
  float lod = max(0.0, log2(q / scale)), aa = 1.0 / max(1.0, hw * scale);
  vec2 seed = fract(k5.z * vec2(0.6180340, 0.7548777));
  float t = clamp(s / len, 0.0, 1.0);
  float across = seed.y + v * hw * q / 512.0;
  // Ragged sides.
  float wob = textureLod(tile, vec2(seed.y + s * q * 0.11 / 512.0, v > 0.0 ? 0.13 : 0.63), lod).b - 0.5;
  float edge = abs(v) + wob * 0.17;
  float side = 1.0 - smoothstep(0.94 - soft - aa, 1.0 + aa * 0.5, edge);
  // Each hair starts and leaves the canvas at its own moment.
  float lane = textureLod(tile, vec2(seed.x + 0.37, across), lod).g;
  float round_ = sqrt(1.0 - min(1.0, v * v));
  float start = smoothstep(-0.16 - aa, 0.16 + aa + soft, s / hw + 0.72 * round_ - 0.42 * lane);
  float end = smoothstep(-0.20 - aa, 0.20 + aa + soft * 1.8, (len - s) / hw + 0.80 * round_ - (0.50 + 1.3 * dry) * lane);
  vec3 hair = textureLod(tile, vec2(seed.x + s * q * 0.45 / 512.0, across), lod).rgb;
  float tooth = textureLod(tile, place / 512.0, max(0.0, -log2(scale))).a;
  // Paint runs out: hairs and the tops of the weave are the last to mark.
  float load = k4.w * (1.0 - dry * t * sqrt(t));
  float gate = 1.12 - 1.30 * load;
  float paint = smoothstep(gate - 0.16, gate + 0.16, 0.66 * hair.r + 0.34 * tooth);
  float alpha = side * start * end * paint * opacity;
  if (alpha <= 0.002) discard;
  float ridge = smoothstep(0.55, 0.86, edge) * (1.0 - smoothstep(0.88, 1.02, edge));
  float height = k6.x * (1.0 - truth) * max(load, 0.15) * (0.30 + 0.34 * hair.r * (0.45 + 1.1 * hair.b) + 0.40 * ridge);
  // Hairs carry slightly different amounts of each pigment.
  float tint = (hair.g - 0.5) * (0.105 - 0.075 * truth);
  vec3 own = mix(k3.rgb, k4.rgb, t) * (1.0 + tint) + tint * vec3(0.25, 0.10, -0.20);
  vec3 real = textureLod(art, frame.xy + place / vec2(3840.0, 2160.0) * frame.zw, max(0.0, log2(float(textureSize(art, 0).x) * frame.z / (3840.0 * scale)))).rgb;
  color = vec4(clamp(mix(own, real, truth), 0.0, 1.0), alpha);
  body = vec4(height, mix((0.25 + 0.75 * load) * opacity, 1.0, truth), 0.0, alpha);
}`;

export const screenVertex = `${common}
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

// Lights the paint and lets the picture settle into the artwork.
export const screenFragment = `${common}
uniform sampler2D paint, relief, tile, art;
uniform vec4 frame;
uniform vec2 size; // canvas pixels
uniform float settle;
out vec4 color;
float height(ivec2 p) {
  p = clamp(p, ivec2(0), ivec2(size) - 1);
  vec2 b = texelFetch(relief, p, 0).rg;
  vec2 units = vec2(float(p.x) + 0.5, size.y - float(p.y) - 0.5) * 3840.0 / size.x;
  return b.r + textureLod(tile, units / 512.0, max(0.0, log2(3840.0 / size.x))).a * mix(0.17, 0.0, b.g);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float dx = height(p + ivec2(1, 0)) - height(p - ivec2(1, 0));
  float dy = height(p - ivec2(0, 1)) - height(p + ivec2(0, 1));
  float light = clamp((dx * 0.55 + dy * 0.84) * -0.54, -0.22, 0.26) * (1.0 - settle);
  vec3 lit = texelFetch(paint, p, 0).rgb * (1.0 + light) + max(light, 0.0) * 0.10;
  vec2 uv = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size;
  vec3 real = textureLod(art, frame.xy + uv * frame.zw, max(0.0, log2(float(textureSize(art, 0).x) * frame.z / size.x))).rgb;
  color = vec4(mix(lit, real, settle), 1.0);
}`;
