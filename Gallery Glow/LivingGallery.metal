#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

// All angular rates are multiples of .01 radians/second. The CPU wraps
// at 100 turns. Translate particles by whole repeating tiles in that time.
constant float cycleSeconds = 200.0 * M_PI_F;

static float hashCell(float2 p) {
    float3 a = fract(p.xyx * float3(.1031, .1030, .0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
}

static float columnNoise(float x, float row) {
    float cell = floor(x), f = fract(x);
    return mix(hashCell(float2(cell, row)), hashCell(float2(cell + 1, row)), f * f * (3 - 2 * f));
}

// Falling water. Neighbouring columns get unrelated phases, so highlights run
// down in strands. A periodic phase across x would draw a zigzag instead.
static float strands(float2 uv, float t) {
    return .6 * sin(uv.y * 70 - t * 4 + 11 * columnNoise(uv.x * 420, 3))
         + .4 * sin(uv.y * 118 - t * 7 + 13 * columnNoise(uv.x * 230, 7));
}

static float pool(float2 uv, float2 center, float2 radius) {
    float2 d = (uv - center) / radius;
    return saturate(1.0 - dot(d,d));
}

// Sample a field of columns in coordinates moving with the precipitation.
// Cells vary in speed, length and density. Snow follows a slower sinuous path.
static float drops(float2 uv, float t, float depth, float wind, bool snow) {
    float speed = (.32 + depth * .74) * (snow ? .13 : 1.0);
    float2 p = uv;
    p.x -= p.y * wind * (snow ? .08 : .17);
    if (snow) p.x += .012 * sin(uv.y * 12 + t * .9 + depth);
    p *= float2(156 - 84 * depth, 40 - depth * 18);
    float stride = hashCell(float2(floor(p.x), depth));
    float turns = round(speed * (40 - depth * 18) * (.76 + stride * .42) * cycleSeconds / 64);
    p.y = fract(p.y / 64 - turns * (t / cycleSeconds)) * 64;
    float seed = hashCell(floor(p));
    float2 d = fract(p) - float2(.18 + .64 * seed, .5);
    float width = snow ? .15 : .062;
    float lengthY = snow ? .065 : .10 + .20 * stride;
    return max(0.0, 1.0 - abs(d.x) / width) * max(0.0, 1.0 - abs(d.y) / lengthY)
        * smoothstep(.47, .84, seed) * (.35 + depth * .65);
}

[[ stitchable ]] half4 livingGallery(float2 position, SwiftUI::Layer layer, float4 bounds,
                                    texture2d<half> flow, float4 profile, float4 state, float2 animation) {
    float wind = animation.x, fade = animation.y;
    constexpr sampler maskSampler(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 size = max(bounds.zw, float2(1.0));
    float2 uv = (position - bounds.xy) / size;
    int art = int(profile.x);
    float horizon = profile.y, t = state.x, phase = state.y;
    float cloud = state.z, rain = state.w;
    bool interior = art == 1 || art == 3 || art == 4;
    bool printArt = art == 12 || art == 15;
    bool falls = art == 8 || art == 13;
    bool snow = art == 9 || art == 11;
    float3 mask = float3(flow.sample(maskSampler, uv).rgb);
    float depth = saturate((uv.y - horizon) / max(.01, 1.0 - horizon));
    // The masks are sparse. Only water and waterfalls need the wave field.
    // Keep the soft, linearly sampled edges, even for very small weights.
    float wave = 0;
    float2 current = float2(0);
    if (mask.g != 0 || (falls && mask.b != 0)) {
        float wavePhase = 33 * log(.13 + depth) + sin(uv.x * 25 + t * .5);
        wave = sin(wavePhase - t * 2.7) + .47 * sin(wavePhase * 2.4 + uv.x * 49 - t * 4.1);
        current = float2(sin(wavePhase * .78 - t * 1.6), wave * .52)
            * (.36 + depth) * (art == 16 ? .004 : .0026) * (.85 + wind);
    }
    float2 delta = float2(0);
    if (any(mask != float3(0))) {
        float2 sky = float2(.0038 * sin(t * .24 + uv.y * 6), .0007 * sin(t * .28 + uv.x * 9));
        float2 foliage = float2(.0015, .0019) * sin(t * 1.6 + uv.x * 22 + uv.y * 7);
        if (falls && mask.b != 0) {
            // Move the paint in broad sections: per-strand offsets would shred it.
            float stream = sin(uv.y * 118 - t * 7 + 6 * columnNoise(uv.x * 60, 5));
            foliage = float2(.00023 * wave, .0012 * stream);
        }
        float2 offset = mask.r * sky + mask.g * current + mask.b * foliage;
        offset *= printArt ? .42 : 1.0;
        delta = clamp(offset * size, float2(-12), float2(12));
        // Both the destination and the source must belong to the same material.
        float3 source = float3(flow.sample(maskSampler, uv + delta / size, level(0)).rgb);
        delta *= saturate(dot(mask, source));
    }
    float2 point = clamp(position + delta, bounds.xy + .5, bounds.xy + size - .5);
    half4 sampleColor = layer.sample(point);
    float3 color = float3(sampleColor.rgb);
    float value = dot(color, float3(.25, .6, .15));

    float edge = min(phase, 1.0 - phase);
    float day = smoothstep(-.12, .12, edge);
    float warmth = (1.0 - smoothstep(.0, .21, abs(edge - .035))) * (1.0 - cloud * .85);
    float2 sun = float2(profile.z + profile.w * (.5 - phase),
                        horizon - .52 * sin(saturate(phase) * M_PI_F));
    float3 night = mix(float3(.34,.44,.64), float3(.24,.34,.52), uv.y);
    if (interior || art == 15) night = float3(.65,.70,.83);
    color *= mix(night, float3(1), day);
    color *= 1.0 - float3(.32,.25,.17) * cloud;
    color *= 1.0 - float3(.01,.10,.23) * warmth;

    // Displacement masks are deliberately inset around people, trees and
    // borders. Let atmospheric light follow the painted values instead.
    float atmosphere = value * value * (1.0 - smoothstep(horizon - .05, horizon + .19, uv.y));
    if (!interior && art != 15) {
        float2 d = (uv - sun) * float2(size.x / size.y, 1.0);
        float r2 = dot(d,d);
        float halo = warmth * .64 / (1.0 + r2 * 18.0);
        float glow = smoothstep(-.012,.014,edge) * (1.0 - cloud);
        color += atmosphere * (float3(1,.53,.23) * halo +
                 float3(1,.86,.57) * glow * .31 / (1 + r2 * 380));
        color += atmosphere * .028 * sin(uv.x * 15 + uv.y * 8 - t * .26);
        // Only draw a disc when it fits entirely in open sky. Test a
        // footprint around the sun, independent of the fragment position.
        if (art != 5 && !printArt && r2 < .00052 && glow > 0) {
            float2 ext = .025 * float2(size.y / size.x, 1.0);
            float openSky = float(flow.sample(maskSampler, sun, level(0)).r);
            for (int corner = 0; corner < 4; ++corner) {
                float2 side = float2((corner & 1) ? 1 : -1, (corner & 2) ? 1 : -1);
                openSky = min(openSky, float(flow.sample(maskSampler, sun + side * ext, level(0)).r));
            }
            float disc = glow * smoothstep(.1,.95,openSky) * (1 - smoothstep(.00018,.00052,r2));
            color += float3(1,.86,.57) * disc * (.25 + value * .55);
        }
    }
    if (mask.g > .001) {
        float dx = (uv.x - sun.x + .008 * wave) / (.017 + .06 * depth);
        float crest = smoothstep(.3, 1.6, wave + .53 * sin(uv.x * 116 + uv.y * 93 + t));
        float light = (art == 15 ? .61 : day * .25 + warmth * .68) / (1.0 + dx * dx);
        float3 tint = art == 15 ? float3(.69,.82,1) : float3(1,.82,.54);
        color += mask.g * (wave * .036 + tint * crest * light * (.31 + value * .38)) * (1.0 - cloud * .7);
        if (rain > .01 && !snow) {
            float2 cell = uv * float2(68, 108);
            float seed = hashCell(floor(cell));
            float age = fract(t * (1131 / cycleSeconds) + seed * 13);
            float radius = length((fract(cell) - .5) * float2(1, 2.1));
            float ring = 1 - smoothstep(.01,.065,abs(radius - age * .43));
            color += .28 * mask.g * rain * ring * (1 - age) * step(.66, seed);
        }
    }
    if (falls) {
        // The rapids at the foot of the Andes flow sideways, so soften strands there.
        float vertical = art == 8 ? 1 - .65 * smoothstep(.88, .91, uv.y) : 1;
        if (mask.b != 0) color += mask.b * .052 * vertical * strands(uv, t);
        float2 base = art == 8 ? float2(.59,.835) : float2(.457,.748);
        color += pool(uv, base, float2(.032,.021)) * (.045 + .016 * sin(t * 2));
    }
    if (art == 1 || art == 6 || art == 20) {
        float beam = sin(uv.x * 8 + uv.y * 3 - t * .32);
        color += float3(1,.81,.54) * (.064 * beam) * value;
    }
    if (art == 3) {
        color += float3(1,.74,.37) * pool(uv,float2(.386,.46),float2(.057,.077)) * (.11 + .09*sin(t*1.4));
    }
    if (art == 4) {
        float street = pool(uv, float2(fract(t * (51 / cycleSeconds)) * 1.6 - .3,.89),float2(.30,.066));
        color += float3(1,.78,.42) * street * .24;
        color += float3(1,.91,.57) * pool(uv,float2(.87,.30),float2(.21,.16)) * (.14 + .018*sin(t*3));
    }
    if (art == 15) color += pool(uv,float2(.573,.106),float2(.082,.14)) * (.08 + .015*sin(t));
    if (art == 5 || art == 18 || art == 1 || art == 20) {
        float2 p = uv * float2(12,8) + float2(sin(t*.71+uv.y*13)*.21, -t * (176 / cycleSeconds));
        p.y = fract(p.y / 16) * 16;
        float seed = hashCell(floor(p));
        float2 d = fract(p) - float2(.15+.7*seed,.5);
        float speck = (1-smoothstep(.006,.053,length(d * float2(1,2)))) * step(.76,seed);
        if (art == 5) speck *= 1 - smoothstep(.21,.39,uv.x);
        if (art == 20) speck *= smoothstep(.58,.8,uv.y);
        color = mix(color,art == 18 ? float3(.86,.42,.08) : float3(1,.85,.70),speck*.57);
    }
    if (art != 1 && art != 3 && (rain > .001 || snow)) {
        float amount = snow ? .21 + .79 * rain : rain;
        if (art == 4) amount *= max(1-smoothstep(.27,.32,uv.x),smoothstep(.81,.85,uv.y));
        float streaks = drops(uv,t,.2,wind,snow) + drops(uv,t,.61,wind,snow) + drops(uv,t,1,wind,snow);
        color = mix(color,float3(.80,.86,.91),saturate(streaks*amount*(printArt ? .31 : .54)));
        color += amount * .085 * atmosphere;
    }
    if (fade < 1) color = mix(float3(layer.sample(position).rgb), color, fade);
    return half4(half3(saturate(color)), sampleColor.a);
}
