# Stroke file, version 1

Little-endian. One unit is 1/3840 of the picture's width, on both axes; the picture is
16:9. Colors are sRGB values as they are in the artwork, and blending happens on them.

## Header, 16 bytes

| Offset | Type | Meaning |
|---|---|---|
| 0 | 4 bytes | `GGBC` |
| 4 | u16 | version, 1 |
| 6 | u16 | bytes per stroke, at least 36. Skip what you don't know. |
| 8 | u32 | number of strokes |
| 12 | u32 | length of the outline that follows |

## Outline

| Type | Meaning |
|---|---|
| text | painting id, as in `PaintingData.swift` |
| 4 × f32 | part of the artwork on screen: x, y, width, height as shares |
| f32 | `settle`: progress at which the last stroke is down |
| u8 | number of chapters |
| chapters | u8 stage, u32 first stroke, text subject |

A text is a length byte and UTF-8. Zeros fill the outline up to a multiple of four.
Stages: 0 ground, 1 drawing, 2 first layer, 3 building up, 4 shaping, 5 object,
6 going over, 7 accents. The subject completes a sentence: "Building up *the sea*".

## Stroke, 36 bytes

| Offset | Type | Meaning |
|---|---|---|
| 0 | 2 × u16 | start point; 0 to 65535 is −0.125 to 1.125 of the width |
| 4 | 6 × i16 | other three points of the Bézier curve, from the start; 32767 is one width |
| 16 | u16 | half width; 65535 is an eighth of the width |
| 18 | 2 × u8 | width at the start and end, as shares |
| 20 | 3 × u8, u8 | color at the start, opacity |
| 24 | 3 × u8, u8 | color at the end, paint on the brush |
| 28 | u8 | how fast it runs dry |
| 29 | u8 | `truth`: share of the artwork's own color |
| 30 | u8 | seed for the bristles |
| 31 | u8 | softness of the edge (high half, up to 0.6), relief (low half) |
| 32 | u16 | wait before it |
| 34 | u16 | time it takes |

Times are in ticks. All waits and strokes together are 4,000,000 ticks, which is the
session up to `settle`.

## End

CRC-32 (IEEE, as in zip) of everything before it, as u32.

## Playing

Progress runs from 0 to 1 over the chosen time, and the canvas at a moment depends on
nothing else. A stroke moves at the speed of a hand (0.35 s plus 1 s per 1400 units) and
never longer than its own time, so long sessions have longer pauses rather than slower
strokes. Draw every part of a stroke exactly once, because paint is translucent. To go back,
start again from the bare canvas, or from a copy of it. After `settle`, fade to the artwork.
A reader must reject a version it doesn't know.
