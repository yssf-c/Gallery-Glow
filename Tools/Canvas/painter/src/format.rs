//! The stroke file. See Tools/Canvas/FORMAT.md. Little-endian throughout.
use crate::brush::{Stroke, UNITS};

pub const VERSION: u16 = 1;
pub const STRIDE: usize = 36;
/// Clock ticks in one whole painting.
pub const TICKS: f64 = 4_000_000.0;

#[derive(Clone, Debug)]
pub struct Chapter {
    pub kind: u8,
    pub first: u32,
    pub name: String,
}

pub struct Film {
    pub id: String,
    /// Part of the artwork the frame shows: x, y, width, height, 0 to 1.
    pub frame: [f32; 4],
    pub chapters: Vec<Chapter>,
    pub strokes: Vec<Stroke>,
    /// Share of the session after which the picture begins to settle into the artwork.
    pub settle: f32,
}

fn unit(v: f32) -> u8 { (v.clamp(0.0, 1.0) * 255.0).round() as u8 }

fn text(out: &mut Vec<u8>, s: &str) {
    out.push(u8::try_from(s.len()).expect("at most 255 bytes of text"));
    out.extend(s.as_bytes());
}

pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 { crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 }; }
    }
    !crc
}

pub fn encode(film: &Film) -> Vec<u8> {
    let mut head = vec![];
    text(&mut head, &film.id);
    for v in film.frame { head.extend(v.to_le_bytes()); }
    head.extend(film.settle.to_le_bytes());
    head.push(u8::try_from(film.chapters.len()).expect("at most 255 chapters"));
    for c in &film.chapters {
        head.push(c.kind);
        head.extend(c.first.to_le_bytes());
        text(&mut head, &c.name);
    }
    while (head.len() + 16) % 4 != 0 { head.push(0); }
    // What StrokeFilm.swift accepts.
    assert!(head.len() <= 65_536 && (1..=1_000_000).contains(&film.strokes.len()), "too large, or empty");
    let mut out = b"GGBC".to_vec();
    out.extend(VERSION.to_le_bytes());
    out.extend((STRIDE as u16).to_le_bytes());
    out.extend((film.strokes.len() as u32).to_le_bytes());
    out.extend((head.len() as u32).to_le_bytes());
    out.extend(head);
    let total: f64 = film.strokes.iter().map(|s| (s.wait + s.work) as f64).sum();
    let (mut spent, mut written) = (0f64, 0u64);
    for s in &film.strokes {
        let place = |v: f32| ((v / UNITS + 0.125) / 1.25 * 65535.0).round().clamp(0.0, 65535.0) as u16;
        out.extend(place(s.p[0][0]).to_le_bytes());
        out.extend(place(s.p[0][1]).to_le_bytes());
        for i in 1..4 {
            for k in 0..2 { out.extend((((s.p[i][k] - s.p[0][k]) / UNITS * 32767.0).round().clamp(-32767.0, 32767.0) as i16).to_le_bytes()); }
        }
        out.extend(((s.hw / UNITS * 8.0 * 65535.0).round().clamp(1.0, 65535.0) as u16).to_le_bytes());
        out.extend([unit(s.taper[0]), unit(s.taper[1])]);
        out.extend(s.c0.map(unit)); out.push(unit(s.opacity));
        out.extend(s.c1.map(unit)); out.push(unit(s.load));
        let nibble = |v: f32, top: f32| (v / top * 15.0).round().clamp(0.0, 15.0) as u8;
        out.extend([unit(s.dry), unit(s.truth), s.seed, nibble(s.soft, 0.6) << 4 | nibble(s.relief, 1.0)]);
        // Rounding is carried forward so the clock never drifts.
        for d in [s.wait, s.work] {
            spent += d as f64;
            let target = (spent / total * TICKS).round() as u64;
            let ticks = (target - written).min(65535);
            written += ticks;
            out.extend((ticks as u16).to_le_bytes());
        }
    }
    assert_eq!(written, TICKS as u64, "a pause is too long to write down");
    let crc = crc32(&out);
    out.extend(crc.to_le_bytes());
    out
}

pub fn decode(bytes: &[u8]) -> Film {
    assert_eq!(&bytes[..4], b"GGBC");
    let u16_at = |i: usize| u16::from_le_bytes([bytes[i], bytes[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
    let f32_at = |i: usize| f32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
    assert_eq!(u16_at(4), VERSION);
    assert_eq!(crc32(&bytes[..bytes.len() - 4]), u32_at(bytes.len() - 4), "damaged file");
    let (stride, count, head) = (u16_at(6) as usize, u32_at(8) as usize, u32_at(12) as usize);
    let mut at = 16;
    let text = |at: &mut usize| { let n = bytes[*at] as usize; let s = String::from_utf8(bytes[*at + 1..*at + 1 + n].to_vec()).unwrap(); *at += 1 + n; s };
    let id = text(&mut at);
    let frame = std::array::from_fn(|i| f32_at(at + 4 * i));
    let settle = f32_at(at + 16);
    let n = bytes[at + 20];
    at += 21;
    let chapters = (0..n).map(|_| { let kind = bytes[at]; let first = u32_at(at + 1); at += 5; Chapter { kind, first, name: text(&mut at) } }).collect();
    let strokes = (0..count).map(|i| {
        let b = &bytes[16 + head + i * stride..];
        let u = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]) as f32;
        let s = |i: usize| i16::from_le_bytes([b[i], b[i + 1]]) as f32 / 32767.0 * UNITS;
        let f = |i: usize| b[i] as f32 / 255.0;
        let place = |v: f32| (v / 65535.0 * 1.25 - 0.125) * UNITS;
        let o = [place(u(0)), place(u(2))];
        Stroke {
            p: [o, [o[0] + s(4), o[1] + s(6)], [o[0] + s(8), o[1] + s(10)], [o[0] + s(12), o[1] + s(14)]],
            hw: u(16) / 65535.0 / 8.0 * UNITS, taper: [f(18), f(19)],
            c0: [f(20), f(21), f(22)], opacity: f(23), c1: [f(24), f(25), f(26)], load: f(27),
            dry: f(28), truth: f(29), seed: b[30], soft: (b[31] >> 4) as f32 / 15.0 * 0.6, relief: (b[31] & 15) as f32 / 15.0,
            wait: u(32), work: u(34),
        }
    }).collect();
    Film { id, frame, chapters, strokes, settle }
}
