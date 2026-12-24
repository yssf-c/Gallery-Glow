//
//  GradientMeshRenderer.metal
//  Gallery Glow
//
//  Draws the drifting 4×4 mesh gradient behind the ambient scenes.
//

#include <metal_stdlib>
using namespace metal;

/// Matches `GradientMeshUniforms` in GradientScreensaverView.swift.
struct GradientMeshUniforms {
    /// One palette color per column, gamma-encoded sRGB.
    float4x4 colors;
    /// How far each control point sits from its rest position. Columns are mesh
    /// rows from top to bottom, components are mesh columns from left to right.
    float4x4 offsetsX;
    float4x4 offsetsY;
    float ditherFrame;
};

struct GradientMeshVertex {
    float4 position [[position]];
    float2 uv;
};

/// One oversized triangle covers the screen, so no vertex buffer is needed.
vertex GradientMeshVertex gradientMeshVertex(uint id [[vertex_id]]) {
    float2 corner = float2((id << 1) & 2, id & 2);
    GradientMeshVertex out;
    out.position = float4(corner.x * 2 - 1, 1 - corner.y * 2, 0, 1);
    out.uv = corner;
    return out;
}

/// Weights of the four control points along one axis, and their derivatives.
struct MeshBasis {
    float4 weight;
    float4 slope;
};

/// Applies weights for the points at -1, 0, 1, 2 around a cell. A neighbor that
/// falls outside the grid is mirrored through the end point, which pins the ends.
static float4 gridWeights(float4 w, int cell) {
    if (cell == 0) { return float4(w.y + 2 * w.x, w.z - w.x, w.w, 0); }
    if (cell == 1) { return w; }
    return float4(0, w.x, w.y - w.w, w.z + 2 * w.w);
}

/// Cubic blend between control points. At `softness` 0 the curve passes through
/// every point but flattens there. At 1 it is a B-spline. Weights are never
/// negative, so colors stay inside the palette without clipping.
static MeshBasis meshBasis(float t, float softness) {
    float s = saturate(t) * 3;
    int cell = min(int(s), 2);
    float f = s - cell;
    float g = 1 - f;

    float ease = f * f * (3 - 2 * f);
    float easeSlope = 6 * f * g;
    float4 passing = float4(0, 1 - ease, ease, 0);
    float4 passingSlope = float4(0, -easeSlope, easeSlope, 0);
    float4 spline = float4(g * g * g,
                           4 + f * f * (3 * f - 6),
                           1 + f * (3 + f * (3 - 3 * f)),
                           f * f * f) / 6;
    float4 splineSlope = float4(-g * g,
                                f * (3 * f - 4),
                                1 + f * (2 - 3 * f),
                                f * f) / 2;

    MeshBasis basis;
    basis.weight = gridWeights(mix(passing, spline, softness), cell);
    basis.slope = gridWeights(mix(passingSlope, splineSlope, softness), cell) * 3;
    return basis;
}

/// Finds the mesh coordinate that lands on `position`. The mesh stores where each
/// coordinate goes, so this runs the mapping backwards with Newton's method.
static float2 meshCoordinate(float2 position, constant GradientMeshUniforms &mesh) {
    // Soft enough that the mesh cannot fold over itself at full drift. Four
    // steps then settle far below one pixel.
    const float shapeSoftness = 0.7;
    float2 uv = position;
    for (int i = 0; i < 4; i++) {
        MeshBasis u = meshBasis(uv.x, shapeSoftness);
        MeshBasis v = meshBasis(uv.y, shapeSoftness);
        float4 rowX = mesh.offsetsX * v.weight;
        float4 rowY = mesh.offsetsY * v.weight;
        float2 error = position - uv - float2(dot(rowX, u.weight), dot(rowY, u.weight));

        float xu = 1 + dot(rowX, u.slope);
        float xv = dot(mesh.offsetsX * v.slope, u.weight);
        float yu = dot(rowY, u.slope);
        float yv = 1 + dot(mesh.offsetsY * v.slope, u.weight);
        float determinant = max(xu * yv - xv * yu, 0.1);
        uv = saturate(uv + float2(error.x * yv - error.y * xv,
                                  error.y * xu - error.x * yu) / determinant);
    }
    return uv;
}

/// Interleaved gradient noise reshaped to a triangular spread of -1 to 1.
static float triangularNoise(float2 pixel) {
    float noise = fract(52.9829189 * fract(dot(pixel, float2(0.06711056, 0.00583715))));
    float centered = noise * 2 - 1;
    return sign(centered) * (1 - sqrt(1 - abs(centered)));
}

fragment float4 gradientMeshFragment(GradientMeshVertex in [[stage_in]],
                                     constant GradientMeshUniforms &mesh [[buffer(0)]]) {
    const float colorSoftness = 0.4;
    float2 uv = meshCoordinate(in.uv, mesh);
    float4 u = meshBasis(uv.x, colorSoftness).weight;
    float4 v = meshBasis(uv.y, colorSoftness).weight;

    // Colors repeat along diagonals: point (row, column) uses color
    // (row + column) % 4, so its weights can be summed per color.
    float4 share = v.x * u.xyzw + v.y * u.wxyz + v.z * u.zwxy + v.w * u.yzwx;
    float3 color = (mesh.colors * share).rgb;

    // The target stores gamma-encoded values directly, so one 8-bit step of
    // noise hides banding evenly in dark and bright areas.
    float2 pixel = in.position.xy + 5.588238 * mesh.ditherFrame;
    float3 noise = float3(triangularNoise(pixel),
                          triangularNoise(pixel + float2(47, 17)),
                          triangularNoise(pixel + float2(113, 71)));
    return float4(saturate(color + noise / 255), 1);
}
