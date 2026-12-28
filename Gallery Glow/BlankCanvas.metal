#include <metal_stdlib>
using namespace metal;

// Blank Canvas. Tools/Canvas/painter/src/brush.rs is the reference for this brush,
// and Tools/Canvas/player/shaders.mjs is the same code for the web. Lengths are in
// units: 3840 across the picture, so one unit is a pixel on a 4K screen.

/// Matches `StrokeFilm.values`.
struct CanvasStroke {
    float4 startCurve;  // p0, p1
    float4 endCurve;    // p2, p3
    float4 shape;       // half width, width at the start, width at the end, length
    float4 first;       // color, opacity
    float4 last;        // color, load
    float4 manner;      // dryness, truth, seed, softness
    float4 relief;      // height
};

/// Matches `CanvasStrokeUniforms` in CanvasRenderer.swift.
struct CanvasStrokeUniforms {
    float4 frame;   // part of the artwork on screen
    float2 range;   // progress along the stroke
    float scale;    // pixels per unit
    float unused;
};

/// Matches `CanvasScreenUniforms` in CanvasRenderer.swift.
struct CanvasScreenUniforms {
    float4 frame;
    float2 size;    // canvas pixels
    float settle;
    float fade;     // toward the second canvas, for Reduce Motion
};

struct CanvasStrokeVertex {
    float4 position [[position]];
    float2 at;
    float2 place;
    float4 shape [[flat]];
    float4 first [[flat]];
    float4 last [[flat]];
    float4 manner [[flat]];
    float relief [[flat]];
};

struct CanvasPaint {
    float4 color [[color(0)]];
    float4 body [[color(1)]];
};

/// The artwork may be loaded at the size of the screen, so its level depends on it.
static float canvasArtLevel(texture2d<float> art, float4 frame, float width) {
    return max(0.0, log2(float(art.get_width()) * frame.z / width));
}

constexpr sampler canvasTile(address::repeat, filter::linear, mip_filter::nearest);
constexpr sampler canvasArt(address::clamp_to_edge, filter::linear, mip_filter::nearest);

vertex CanvasStrokeVertex canvasStrokeVertex(uint vertexID [[vertex_id]],
                                             uint strokeID [[instance_id]],
                                             const device CanvasStroke *strokes [[buffer(0)]]) {
    const device CanvasStroke &k = strokes[strokeID];
    float2 p0 = k.startCurve.xy, p1 = k.startCurve.zw, p2 = k.endCurve.xy, p3 = k.endCurve.zw;
    float r = float(vertexID / 2) / 24.0;
    float side = vertexID % 2 == 0 ? 1.0 : -1.0;
    float hw = k.shape.x, len = k.shape.w;
    float s = r * (len + 2.0 * hw) - hw;
    float t = saturate(s / len), u = 1.0 - t;
    float2 q = u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3;
    float2 d = u * u * (p1 - p0) + 2.0 * u * t * (p2 - p1) + t * t * (p3 - p2);
    if (length(d) <= 1e-4) { d = p3 - p0; }
    d = length(d) > 1e-4 ? normalize(d) : float2(1.0, 0.0);
    float w = hw * mix(mix(k.shape.y, k.shape.z, t), 1.0, 4.0 * t * u) * 1.12 * side;

    CanvasStrokeVertex out;
    out.place = q + d * (s - t * len) + float2(-d.y, d.x) * w;
    out.position = float4(out.place.x / 1920.0 - 1.0, 1.0 - out.place.y / 1080.0, 0.0, 1.0);
    out.at = float2(s, 1.12 * side);
    out.shape = k.shape;
    out.first = k.first;
    out.last = k.last;
    out.manner = k.manner;
    out.relief = k.relief.x;
    return out;
}

fragment CanvasPaint canvasStrokeFragment(CanvasStrokeVertex in [[stage_in]],
                                          constant CanvasStrokeUniforms &canvas [[buffer(0)]],
                                          texture2d<float> tile [[texture(0)]],
                                          texture2d<float> art [[texture(1)]]) {
    float s = in.at.x, v = in.at.y, hw = in.shape.x, len = in.shape.w;
    float along = (s + hw) / (len + 2.0 * hw);
    if (along < canvas.range.x || along >= canvas.range.y) { discard_fragment(); }
    float opacity = in.first.w, dry = in.manner.x, truth = in.manner.y, soft = in.manner.w;
    float q = clamp(pow(24.0 / hw, 0.35), 0.45, 2.2);
    float lod = max(0.0, log2(q / canvas.scale)), aa = 1.0 / max(1.0, hw * canvas.scale);
    float plain = max(0.0, -log2(canvas.scale));
    float2 seed = fract(in.manner.z * float2(0.6180340, 0.7548777));
    float t = saturate(s / len);
    float across = seed.y + v * hw * q / 512.0;
    // Ragged sides.
    float wob = tile.sample(canvasTile, float2(seed.y + s * q * 0.11 / 512.0, v > 0.0 ? 0.13 : 0.63), level(lod)).b - 0.5;
    float edge = abs(v) + wob * 0.17;
    float side = 1.0 - smoothstep(0.94 - soft - aa, 1.0 + aa * 0.5, edge);
    // Each hair starts and leaves the canvas at its own moment.
    float lane = tile.sample(canvasTile, float2(seed.x + 0.37, across), level(lod)).g;
    float dome = sqrt(1.0 - min(1.0, v * v));
    float start = smoothstep(-0.16 - aa, 0.16 + aa + soft, s / hw + 0.72 * dome - 0.42 * lane);
    float end = smoothstep(-0.20 - aa, 0.20 + aa + soft * 1.8, (len - s) / hw + 0.80 * dome - (0.50 + 1.3 * dry) * lane);
    float3 hair = tile.sample(canvasTile, float2(seed.x + s * q * 0.45 / 512.0, across), level(lod)).rgb;
    float tooth = tile.sample(canvasTile, in.place / 512.0, level(plain)).a;
    // Paint runs out: hairs and the tops of the weave are the last to mark.
    float load = in.last.w * (1.0 - dry * t * sqrt(t));
    float gate = 1.12 - 1.30 * load;
    float paint = smoothstep(gate - 0.16, gate + 0.16, 0.66 * hair.r + 0.34 * tooth);
    float alpha = side * start * end * paint * opacity;
    if (alpha <= 0.002) { discard_fragment(); }
    float ridge = smoothstep(0.55, 0.86, edge) * (1.0 - smoothstep(0.88, 1.02, edge));
    float height = in.relief * (1.0 - truth) * max(load, 0.15)
        * (0.30 + 0.34 * hair.r * (0.45 + 1.1 * hair.b) + 0.40 * ridge);
    // Hairs carry slightly different amounts of each pigment.
    float tint = (hair.g - 0.5) * (0.105 - 0.075 * truth);
    float3 own = mix(in.first.rgb, in.last.rgb, t) * (1.0 + tint) + tint * float3(0.25, 0.10, -0.20);
    float3 real = art.sample(canvasArt, canvas.frame.xy + in.place / float2(3840.0, 2160.0) * canvas.frame.zw,
                             level(canvasArtLevel(art, canvas.frame, 3840.0 * canvas.scale))).rgb;

    CanvasPaint out;
    out.color = float4(saturate(mix(own, real, truth)), alpha);
    out.body = float4(height, mix((0.25 + 0.75 * load) * opacity, 1.0, truth), 0.0, alpha);
    return out;
}

struct CanvasScreenVertex {
    float4 position [[position]];
};

vertex CanvasScreenVertex canvasScreenVertex(uint vertexID [[vertex_id]]) {
    CanvasScreenVertex out;
    out.position = float4(vertexID == 1 ? 3.0 : -1.0, vertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
    return out;
}

static float canvasHeight(int2 p, constant CanvasScreenUniforms &canvas, texture2d<float> body, texture2d<float> tile, float plain) {
    p = clamp(p, int2(0), int2(canvas.size) - 1);
    float2 b = body.read(uint2(p)).rg;
    float2 place = (float2(p) + 0.5) * 3840.0 / canvas.size.x;
    return b.x + tile.sample(canvasTile, place / 512.0, level(plain)).a * mix(0.17, 0.0, b.y);
}

static float3 canvasLit(int2 p, constant CanvasScreenUniforms &canvas, texture2d<float> paint, texture2d<float> body, texture2d<float> tile, float plain) {
    float dx = canvasHeight(p + int2(1, 0), canvas, body, tile, plain) - canvasHeight(p - int2(1, 0), canvas, body, tile, plain);
    float dy = canvasHeight(p + int2(0, 1), canvas, body, tile, plain) - canvasHeight(p - int2(0, 1), canvas, body, tile, plain);
    float light = clamp((dx * 0.55 + dy * 0.84) * -0.54, -0.22, 0.26) * (1.0 - canvas.settle);
    return paint.read(uint2(p)).rgb * (1.0 + light) + max(light, 0.0) * 0.10;
}

/// Lights the paint and lets the picture settle into the artwork.
fragment float4 canvasScreenFragment(CanvasScreenVertex in [[stage_in]],
                                     constant CanvasScreenUniforms &canvas [[buffer(0)]],
                                     texture2d<float> paint [[texture(0)]],
                                     texture2d<float> body [[texture(1)]],
                                     texture2d<float> tile [[texture(2)]],
                                     texture2d<float> art [[texture(3)]],
                                     texture2d<float> nextPaint [[texture(4)]],
                                     texture2d<float> nextBody [[texture(5)]]) {
    int2 p = min(int2(in.position.xy), int2(canvas.size) - 1);
    float plain = max(0.0, log2(3840.0 / canvas.size.x));
    float3 color = canvasLit(p, canvas, paint, body, tile, plain);
    if (canvas.fade > 0.0) {
        color = mix(color, canvasLit(p, canvas, nextPaint, nextBody, tile, plain), canvas.fade);
    }
    if (canvas.settle > 0.0) {
        float2 uv = in.position.xy / canvas.size;
        float lod = canvasArtLevel(art, canvas.frame, canvas.size.x);
        color = mix(color, art.sample(canvasArt, canvas.frame.xy + uv * canvas.frame.zw, level(lod)).rgb, canvas.settle);
    }
    return float4(color, 1.0);
}
