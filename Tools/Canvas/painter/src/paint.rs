//! Plans a painting: what to paint next, with which brush, and in what color.
use crate::brush::*;
use crate::format::{Chapter, Film};
use crate::picture::*;
use rayon::prelude::*;
use serde::Deserialize;

/// Working size. Strokes are stored in units, so this only limits the finest detail.
pub const W: usize = 1920;
pub const H: usize = 1080;
const Z: f32 = W as f32 / UNITS;

fn one() -> f32 { 1.0 }
fn follow() -> f32 { 0.75 }
fn fine() -> f32 { 1.0 }

#[derive(Deserialize, Clone)]
pub struct Passage {
    pub name: String,
    /// Outlines in pixels of a 1920-wide view of the whole artwork.
    pub area: Vec<Vec<[f32; 2]>>,
    /// Something painted over the finished surroundings, found inside a loose outline.
    #[serde(default)]
    pub object: bool,
    /// How different from its surroundings an object's pixels are.
    #[serde(default)]
    pub apart: Option<f32>,
    /// Lines of the underdrawing, each a single stroke through its points.
    #[serde(default)]
    pub sketch: Vec<Vec<[f32; 2]>>,
    /// The way the brush tends to move here, in degrees, and how far the picture overrules it.
    #[serde(default)]
    pub angle: f32,
    #[serde(default = "follow")]
    pub follow: f32,
    /// Brush length and size here compared with the usual.
    #[serde(default = "one")]
    pub long: f32,
    #[serde(default = "one")]
    pub size: f32,
    /// Share of time compared with other passages of this size.
    #[serde(default = "one")]
    pub time: f32,
    /// Above 1, more small strokes.
    #[serde(default = "fine")]
    pub detail: f32,
}

#[derive(Deserialize, Clone)]
pub struct Plan {
    pub id: String,
    pub image: String,
    pub ground: String,
    pub line: String,
    pub passages: Vec<Passage>,
    /// Order in which passages are finished; the listed order if left out.
    #[serde(default)]
    pub order: Vec<String>,
    #[serde(default)]
    pub seed: u64,
}

pub fn hex(s: &str) -> [f32; 3] {
    let v = u32::from_str_radix(s.trim_start_matches('#'), 16).expect("color");
    [(v >> 16) as f32 / 255.0, ((v >> 8) & 255) as f32 / 255.0, (v & 255) as f32 / 255.0]
}

#[derive(Clone)]
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Self { Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0x1234_5678_9ABC_DEF1) }
    pub fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17;
        ((self.0 >> 20) & 0xFF_FFFF) as f32 / 0x100_0000 as f32
    }
    pub fn between(&mut self, a: f32, b: f32) -> f32 { a + (b - a) * self.next() }
}

/// One kind of brushwork. The values live in Tools/Canvas/recipes.json.
#[derive(Clone, Copy, Deserialize)]
pub struct Recipe {
    kind: u8,
    hw: f32,
    long: (f32, f32),
    opacity: f32,
    load: f32,
    dry: f32,
    truth: f32,
    soft: f32,
    relief: f32,
    /// Smallest worthwhile improvement.
    worth: f32,
    spacing: f32,
    /// How firmly strokes keep to the color on the brush instead of matching the spot.
    loaded: f32,
    /// How much of the wet paint underneath is dragged along.
    pickup: f32,
    group: usize,
    /// Random difference between strokes from the same brushful.
    #[serde(default)]
    broken: f32,
    /// Goes over everything, not only what is still wrong.
    #[serde(default)]
    cover: bool,
}

#[derive(Deserialize)]
pub struct Step {
    /// Share of the evening, divided between the passages.
    share: f32,
    brushes: Vec<Recipe>,
}

#[derive(Deserialize)]
pub struct Recipes {
    block: Step,
    passage: Step,
    object: Step,
    whole: Vec<Step>,
    accent: Step,
}

const GROUND: u8 = 0;
const DRAWING: u8 = 1;
// Then 2 first layer, 3 building up, 4 shaping, 5 objects, 6 going over, 7 accents: see recipes.json.

struct Studio {
    tiles: Tiles,
    art: Picture,
    full: Picture,
    /// Which region each pixel belongs to, and which later object covers it (255: none).
    region: Vec<u8>,
    object: Vec<u8>,
    accent: Vec<bool>,
    canvas: Canvas,
    film: Film,
    rng: Rng,
    line: [f32; 3],
    /// Blurred views and directions, which neighboring passages share.
    views: Vec<(usize, u32, std::sync::Arc<(Picture, Vec<[f32; 3]>)>)>,
    targets: usize,
}

struct Target {
    id: usize,
    picture: Picture,
    /// Pixels where the artwork shows something that has not been painted yet.
    hidden: Vec<Veil>,
}

#[derive(Clone, Copy, PartialEq)]
enum Veil { None, Accent, Object }

#[derive(Clone)]
struct Candidate { k: Stroke, color: [f32; 3], at: [f32; 2] }

fn px(p: [f32; 2]) -> Option<usize> {
    let (x, y) = (p[0] * Z, p[1] * Z);
    (x >= 0.0 && y >= 0.0 && x < W as f32 && y < H as f32).then(|| y as usize * W + x as usize)
}

/// Sample points across a stroke, with how far along each one is.
fn footprint(k: &Stroke, out: &mut Vec<([f32; 2], f32)>) {
    out.clear();
    let len = length(&k.p);
    let n = ((len / (k.hw * 0.55)).ceil() as usize).clamp(3, 18);
    for i in 0..n {
        let t = (i as f32 + 0.5) / n as f32;
        let (c, d) = (bezier(&k.p, t), tangent(&k.p, t));
        let w = k.hw * mix(mix(k.taper[0], k.taper[1], t), 1.0, 4.0 * t * (1.0 - t));
        for j in 0..5 {
            let v = (j as f32 - 2.0) * 0.42 * w;
            out.push(([c[0] - d[1] * v, c[1] + d[0] * v], t));
        }
    }
}

fn curve(points: &[[f32; 2]]) -> [[f32; 2]; 4] {
    let mut total = vec![0.0];
    for w in points.windows(2) { total.push(total.last().unwrap() + ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt()); }
    let len = *total.last().unwrap();
    let at = |t: f32| {
        let d = t * len;
        let i = total.partition_point(|v| *v < d).clamp(1, points.len() - 1);
        let f = ((d - total[i - 1]) / (total[i] - total[i - 1]).max(1e-6)).clamp(0.0, 1.0);
        [mix(points[i - 1][0], points[i][0], f), mix(points[i - 1][1], points[i][1], f)]
    };
    let (a, b, c, d) = (at(0.0), at(1.0 / 3.0), at(2.0 / 3.0), at(1.0));
    let mut p = [a, b, c, d];
    for k in 0..2 {
        p[1][k] = (-5.0 * a[k] + 18.0 * b[k] - 9.0 * c[k] + 2.0 * d[k]) / 6.0;
        p[2][k] = (2.0 * a[k] - 9.0 * b[k] + 18.0 * c[k] - 5.0 * d[k]) / 6.0;
    }
    p
}

impl Studio {
    fn sink(&mut self, k: Stroke) {
        let art = &self.art;
        let z = art.w as f32 / UNITS;
        self.canvas.draw(&self.tiles, &k, 0.0, 1.1, &|x, y| art.bilinear(x * z, y * z));
        self.film.strokes.push(k);
    }

    fn chapter(&mut self, kind: u8, name: &str) {
        let first = self.film.strokes.len() as u32;
        if let Some(last) = self.film.chapters.last_mut() {
            if last.first == first { last.kind = kind; last.name = name.into(); return; }
            if last.kind == kind && last.name == name && first - last.first < 400 { return; }
        }
        self.film.chapters.push(Chapter { kind, first, name: name.into() });
    }

    /// Scales the time taken since `from` to a share of the whole evening.
    fn budget(&mut self, from: usize, share: f32) {
        let total: f32 = self.film.strokes[from..].iter().map(|s| s.wait + s.work).sum();
        if total > 0.0 { for s in &mut self.film.strokes[from..] { s.wait *= share / total; s.work *= share / total; } }
    }

    /// The artwork as it would look before the hidden parts were painted.
    fn target(&mut self, painted: &[bool], accents: bool) -> Target {
        let hidden: Vec<Veil> = (0..W * H).map(|i| {
            if self.object[i] != 255 && !painted[self.object[i] as usize] { Veil::Object } else if !accents && self.accent[i] { Veil::Accent } else { Veil::None }
        }).collect();
        let accent: Vec<bool> = hidden.iter().map(|v| *v == Veil::Accent).collect();
        let object: Vec<bool> = hidden.iter().map(|v| *v == Veil::Object).collect();
        self.targets += 1;
        Target { id: self.targets, picture: paint_behind(&paint_out(&self.full, &accent), &object, &self.region), hidden }
    }

    /// Color for a stroke, and how much better the canvas gets with it.
    fn judge(&self, k: &Stroke, want: &Picture, hidden: &[Veil], cover: bool, fixed: Option<([f32; 3], f32)>, points: &mut Vec<([f32; 2], f32)>) -> Option<([f32; 3], f32, f32)> {
        footprint(k, points);
        let mut sum = [0f32; 3];
        let (mut n, mut veiled, mut kept, mut outside) = (0f32, 0f32, 0f32, 0f32);
        for (p, _) in points.iter() {
            let Some(i) = px(*p) else { outside += 1.0; continue };
            let c = want.px[i];
            for q in 0..3 { sum[q] += c[q]; }
            n += 1.0;
            if hidden[i] == Veil::Object { veiled += 1.0; }
            if hidden[i] == Veil::Accent { kept += 1.0; }
        }
        if n < 3.0 || outside > n { return None; }
        let mut color = sum.map(|c| c / n);
        if let Some((own, weight)) = fixed { for q in 0..3 { color[q] = mix(color[q], own[q], weight); } }
        // A broad covering stroke must not smear fine work around a light that is still to come.
        if cover && veiled == 0.0 && kept > n * 0.03 { return None; }
        // Behind something still to come, a painter leaves the first layers as they are.
        if veiled > n * 0.5 && (cover || k.hw < 34.0) { return None; }
        let truth = if veiled + kept > n * 0.03 { 0.0 } else { k.truth };
        let mut gain = 0f32;
        for (p, t) in points.iter() {
            let Some(i) = px(*p) else { continue };
            let (have, goal) = (&self.canvas.px[i], want.px[i]);
            let have = [have[0], have[1], have[2]];
            let load = k.load * (1.0 - k.dry * t);
            let a = k.opacity * smoothstep(0.15, 0.75, load);
            let after: [f32; 3] = std::array::from_fn(|q| mix(have[q], mix(color[q], self.full.px[i][q], truth), a));
            let d = difference(have, goal) - difference(after, goal);
            gain += if d < 0.0 { d * 1.7 } else { d };
        }
        Some((color, gain / n, truth))
    }

    /// Follows the forms from a point, both ways, until the color stops being right.
    fn trace(&self, at: [f32; 2], hw: f32, reach: f32, field: &[[f32; 3]], want: &Picture, allowed: &dyn Fn(usize) -> bool, flip: bool) -> Vec<[f32; 2]> {
        let color = want.px[px(at).unwrap()];
        let step = (hw * 0.5).max(2.5);
        let mut arms: [Vec<[f32; 2]>; 2] = [vec![], vec![]];
        for (side, arm) in arms.iter_mut().enumerate() {
            let mut p = at;
            let (d, _) = along(field[px(at).unwrap()]);
            let sign = if (side == 0) != flip { 1.0 } else { -1.0 };
            let mut dir = [d[0] * sign, d[1] * sign];
            let mut gone = 0.0;
            while gone < reach / 2.0 {
                let q = [p[0] + dir[0] * step, p[1] + dir[1] * step];
                let Some(i) = px(q) else {
                    // Carry on over the edge of the canvas, as a hand would.
                    arm.push([p[0] + dir[0] * hw * 0.9, p[1] + dir[1] * hw * 0.9]);
                    break;
                };
                if !allowed(i) { break; }
                let have = &self.canvas.px[i];
                let off = difference(want.px[i], color);
                if off > 0.0018 && off > difference(want.px[i], [have[0], have[1], have[2]]) * 0.8 { break; }
                if off > 0.02 { break; }
                let (mut e, _) = along(field[i]);
                if e[0] * dir[0] + e[1] * dir[1] < 0.0 { e = [-e[0], -e[1]]; }
                if e[0] * dir[0] + e[1] * dir[1] < 0.35 { break; }
                // A wrist cannot turn a wide brush sharply.
                let keep = 0.62;
                let n = [dir[0] * keep + e[0] * (1.0 - keep), dir[1] * keep + e[1] * (1.0 - keep)];
                let m = (n[0] * n[0] + n[1] * n[1]).sqrt();
                dir = [n[0] / m, n[1] / m];
                p = q;
                arm.push(p);
                gone += step;
            }
        }
        let mut path: Vec<[f32; 2]> = arms[1].iter().rev().copied().collect();
        path.push(at);
        path.extend(&arms[0]);
        path
    }

    /// One session with one kind of brush in one area.
    fn work(&mut self, r: Recipe, mask: &(dyn Fn(usize) -> bool + Sync), passage: &Passage, target: &Target, name: &str) {
        let z = Z;
        let key = (target.id, (r.hw * 2.0) as u32);
        let view = match self.views.iter().find(|v| (v.0, v.1) == key) {
            Some(v) => v.2.clone(),
            None => {
                let v = std::sync::Arc::new((target.picture.blur(r.hw * z * 0.42), tensor(&target.picture, (r.hw * z * 0.22).clamp(1.0, 7.0), (r.hw * z * 0.9).clamp(3.0, 40.0))));
                self.views.retain(|v| v.0 == target.id);
                self.views.push((key.0, key.1, v.clone()));
                v
            }
        };
        let want = &view.0;
        // Forms, with the passage's own habit where the picture has no opinion.
        let mut field = view.1.clone();
        let (mut weight, mut count) = (0f32, 0f32);
        for i in (0..W * H).step_by(7) { if mask(i) { weight += field[i][0] + field[i][2]; count += 1.0; } }
        if count == 0.0 { return; }
        let habit = weight / count * (1.0 - passage.follow) * 2.5 + 1e-7;
        let normal = { let a = passage.angle.to_radians(); [-a.sin(), a.cos()] };
        let (px0, px1, turn) = (self.rng.between(0.0, 6.0), self.rng.between(0.0, 6.0), if passage.angle == 0.0 { 0.10 } else { 0.38 });
        let _ = normal;
        for (i, t) in field.iter_mut().enumerate() {
            // The hand never keeps quite the same slant.
            let (x, y) = ((i % W) as f32 / 330.0, (i / W) as f32 / 260.0);
            let lean = turn * ((x + px0 + 0.8 * (y * 1.3 + px1).sin()).sin() * 0.6 + (y * 1.7 + px1 + 0.7 * (x * 1.1).cos()).sin() * 0.5);
            let a = passage.angle.to_radians() + lean;
            let n = [-a.sin(), a.cos()];
            t[0] += habit * n[0] * n[0]; t[1] += habit * n[0] * n[1]; t[2] += habit * n[1] * n[1];
        }

        let cell = (r.hw * r.spacing * z).max(2.0);
        let (nx, ny) = ((W as f32 / cell) as usize, (H as f32 / cell) as usize);
        let salt = (self.rng.next() * 1e6) as u64;
        // Strokes that take their color from the artwork may cross into the next passage.
        let over = |i: usize| mask(i) || (r.truth >= 0.5 && [6, 6 * W].iter().any(|d| (i >= *d && mask(i - d)) || (i + d < W * H && mask(i + d))));
        let me = &*self;
        let mut found: Vec<Candidate> = (0..nx * ny).into_par_iter().filter_map(|n| {
            let (cx, cy) = ((n % nx) as f32 * cell, (n / nx) as f32 * cell);
            let mut rng = Rng::new(salt * 7919 + n as u64);
            for _ in 0..4 { rng.next(); }
            // Start where the canvas is most wrong.
            let mut best = (0.0, [0f32; 2]);
            for _ in 0..7 {
                let p = [(cx + rng.next() * cell).min(W as f32 - 1.0), (cy + rng.next() * cell).min(H as f32 - 1.0)];
                let i = p[1] as usize * W + p[0] as usize;
                if !mask(i) { continue; }
                let c = &me.canvas.px[i];
                let e = difference([c[0], c[1], c[2]], want.px[i]);
                if e > best.0 { best = (e, [p[0] / z, p[1] / z]); }
            }
            if r.cover {
                let p = [(cx + rng.next() * cell).min(W as f32 - 1.0), (cy + rng.next() * cell).min(H as f32 - 1.0)];
                if !over(p[1] as usize * W + p[0] as usize) { return None; }
                best.1 = [p[0] / z, p[1] / z];
            } else if best.0 < r.worth * 1.2 { return None; }
            let mut points = vec![];
            let mut choice: Option<(f32, Candidate)> = None;
            let hold = rng.next();
            for (size, share) in [(1.12f32, 1.0f32), (0.92, 0.7), (0.70, 1.0), (0.50, 0.8)] {
                let hw = r.hw * size * rng.between(0.86, 1.14);
                let reach = hw * rng.between(r.long.0, r.long.1) * share * passage.long;
                let path = me.trace(best.1, hw, reach, &field, want, &over, hold < 0.22);
                if path.len() < 3 { continue; }
                let mut k = Stroke {
                    p: curve(&path), hw,
                    taper: [rng.between(0.62, 0.95), rng.between(0.40, 0.88)],
                    opacity: (r.opacity * rng.between(0.90, 1.06)).min(1.0),
                    load: (r.load * rng.between(0.84, 1.12)).min(1.0),
                    dry: (r.dry * rng.between(0.5, 1.4)).min(1.0),
                    truth: r.truth, seed: (rng.next() * 256.0) as u8, soft: r.soft, relief: r.relief,
                    ..Default::default()
                };
                let len = length(&k.p);
                if len < hw * 1.1 { continue; }
                let Some((color, gain, truth)) = me.judge(&k, want, &target.hidden, r.cover, None, &mut points) else { continue };
                if if r.cover { gain < -r.worth } else { gain < r.worth } { continue; }
                k.truth = truth;
                let score = if r.cover { gain.max(0.0) + 1e-9 * len * hw } else { gain * (len * hw).powf(0.62) };
                if choice.as_ref().is_none_or(|c| score > c.0) { choice = Some((score, Candidate { k, color, at: best.1 })); }
            }
            choice.map(|c| c.1)
        }).collect();
        if found.is_empty() { return; }

        let mut points = vec![];
        for (area_index, area) in self.areas(&mut found, r.group * 3).into_iter().enumerate() {
            self.chapter(r.kind, name);
            for (load_index, load) in self.palette(area, r.group).into_iter().enumerate() {
                let n = load.len() as f32;
                let mut pot = [0f32; 3];
                for c in &load { for q in 0..3 { pot[q] += c.color[q] / n; } }
                for q in &mut pot { *q = (*q + (self.rng.next() - 0.5) * 0.012).clamp(0.0, 1.0); }
                let mut first = true;
                let mut count = 0.0;
                let size = load.len() as f32;
                for c in load {
                    let mut k = c.k;
                    let Some((color, gain, truth)) = self.judge(&k, want, &target.hidden, r.cover, Some((pot, r.loaded)), &mut points) else { continue };
                    if if r.cover { gain < -r.worth } else { gain < r.worth * 0.75 } { continue; }
                    if truth < k.truth { k.relief *= 0.35; }
                    k.truth = truth;
                    // The brush empties over a few strokes and is loaded again.
                    let since = (count % 6.0) / 6.0;
                    k.load = (k.load * (1.06 - 0.20 * since)).min(1.0);
                    let (light, warm) = ((self.rng.next() - 0.5) * r.broken, (self.rng.next() - 0.5) * r.broken * 0.8);
                    k.c0 = std::array::from_fn(|q| (color[q] + light + warm * [1.0, 0.1, -1.0][q]).clamp(0.0, 1.0));
                    let end = px(k.p[3]).map(|i| self.canvas.px[i]).map(|p| [p[0], p[1], p[2]]).unwrap_or(k.c0);
                    k.c1 = std::array::from_fn(|q| mix(k.c0[q], end[q], r.pickup).clamp(0.0, 1.0));
                    k.work = 0.35 + length(&k.p) / 1100.0;
                    k.wait = if first { if load_index == 0 { if area_index == 0 { 22.0 } else { 9.0 } } else { 3.5 } } else if count as usize % 6 == 0 { 1.3 } else { self.rng.between(0.05, 0.35) };
                    if first && size < 6.0 { k.wait *= 0.4; }
                    first = false;
                    count += 1.0;
                    self.sink(k);
                }
            }
        }
    }

    /// Splits strokes into neighborhoods and walks from one to the next.
    fn areas(&mut self, found: &mut Vec<Candidate>, size: usize) -> Vec<Vec<Candidate>> {
        let k = found.len().div_ceil(size.max(1)).clamp(1, 400);
        let mut centers: Vec<[f32; 2]> = (0..k).map(|i| found[i * found.len() / k].at).collect();
        let mut home = vec![0usize; found.len()];
        for _ in 0..8 {
            home = found.par_iter().map(|c| (0..k).min_by(|&a, &b| {
                let d = |i: usize| (centers[i][0] - c.at[0]).powi(2) + 1.9 * (centers[i][1] - c.at[1]).powi(2);
                d(a).total_cmp(&d(b))
            }).unwrap()).collect();
            let mut sum = vec![[0f32; 3]; k];
            for (c, h) in found.iter().zip(&home) { sum[*h][0] += c.at[0]; sum[*h][1] += c.at[1]; sum[*h][2] += 1.0; }
            for i in 0..k { if sum[i][2] > 0.0 { centers[i] = [sum[i][0] / sum[i][2], sum[i][1] / sum[i][2]]; } }
        }
        let mut groups: Vec<Vec<Candidate>> = vec![vec![]; k];
        for (c, h) in found.drain(..).zip(home) { groups[h].push(c); }
        // Begin high up, then mostly move to the nearest unfinished neighborhood, now and then across the canvas.
        let mut left: Vec<usize> = (0..k).filter(|i| !groups[*i].is_empty()).collect();
        let mut here = [UNITS * self.rng.between(0.1, 0.9), 0.0];
        let mut out = vec![];
        while !left.is_empty() {
            let leap = self.rng.next() < 0.07;
            let next = if leap { (self.rng.next() * left.len() as f32) as usize } else {
                (0..left.len()).min_by(|&a, &b| {
                    let d = |i: usize| { let c = centers[left[i]]; ((c[0] - here[0]).powi(2) + (c[1] - here[1]).powi(2)).sqrt() + c[1] * 0.35 };
                    d(a).total_cmp(&d(b))
                }).unwrap()
            };
            let i = left.swap_remove(next);
            here = centers[i];
            out.push(std::mem::take(&mut groups[i]));
        }
        out
    }

    /// Sorts a neighborhood into a few mixed colors, darks first, each laid down in one go.
    fn palette(&mut self, mut found: Vec<Candidate>, size: usize) -> Vec<Vec<Candidate>> {
        let k = found.len().div_ceil(size).clamp(1, 5);
        found.sort_by(|a, b| luma(a.color).total_cmp(&luma(b.color)));
        let mut centers: Vec<[f32; 3]> = (0..k).map(|i| found[(2 * i + 1) * found.len() / (2 * k)].color).collect();
        let mut home = vec![0; found.len()];
        for _ in 0..6 {
            for (h, c) in home.iter_mut().zip(&found) { *h = (0..k).min_by(|&a, &b| difference(centers[a], c.color).total_cmp(&difference(centers[b], c.color))).unwrap(); }
            for i in 0..k {
                let mine: Vec<_> = found.iter().zip(&home).filter(|(_, h)| **h == i).map(|(c, _)| c.color).collect();
                if !mine.is_empty() { centers[i] = std::array::from_fn(|q| mine.iter().map(|c| c[q]).sum::<f32>() / mine.len() as f32); }
            }
        }
        let mut groups: Vec<Vec<Candidate>> = vec![vec![]; k];
        for (c, h) in found.into_iter().zip(home) { groups[h].push(c); }
        groups.retain(|g| !g.is_empty());
        for g in &mut groups {
            // Walk through the group without lifting the hand far.
            let mut here = g.iter().map(|c| c.at).min_by(|a, b| (a[0] + 2.0 * a[1]).total_cmp(&(b[0] + 2.0 * b[1]))).unwrap();
            for i in 0..g.len() {
                let j = (i..g.len()).min_by(|&a, &b| {
                    let d = |j: usize| (g[j].at[0] - here[0]).powi(2) + (g[j].at[1] - here[1]).powi(2);
                    d(a).total_cmp(&d(b))
                }).unwrap();
                g.swap(i, j);
                here = g[i].at;
            }
        }
        groups
    }

    fn ground(&mut self, color: [f32; 3]) {
        let from = self.film.strokes.len();
        self.chapter(GROUND, "");
        for layer in 0..2 {
            let (columns, rows) = if layer == 0 { (6, 4) } else { (5, 4) };
            for n in 0..columns * rows {
                let row = n / columns;
                let column = if row % 2 == 0 { n % columns } else { columns - 1 - n % columns };
                let hw = self.rng.between(210.0, 285.0);
                let x = (column as f32 + 0.5 + self.rng.between(-0.2, 0.2)) * UNITS / columns as f32;
                let y = (row as f32 + 0.5 + self.rng.between(-0.2, 0.2)) * 2160.0 / rows as f32;
                let lean = if layer == 0 { -0.28 } else { 0.55 } + self.rng.between(-0.35, 0.35);
                let half = self.rng.between(430.0, 620.0);
                let turn = if self.rng.next() < 0.5 { 1.0 } else { -1.0 };
                let (dx, dy) = (lean.cos() * half * turn, lean.sin() * half * turn);
                let bow = self.rng.between(-90.0, 90.0);
                let path = [[x - dx, y - dy], [x - dx * 0.33 - lean.sin() * bow, y - dy * 0.33 + lean.cos() * bow], [x + dx * 0.33 - lean.sin() * bow, y + dy * 0.33 + lean.cos() * bow], [x + dx, y + dy]];
                let shade = self.rng.between(-0.022, 0.022);
                let c = color.map(|v| v + shade);
                let k = Stroke {
                    p: curve(&path), hw, taper: [0.95, 0.9], c0: c, c1: c.map(|v| v + 0.02), opacity: if layer == 0 { 0.74 } else { 0.5 },
                    load: self.rng.between(0.66, 0.84), dry: self.rng.between(0.25, 0.5), truth: 0.0, seed: (self.rng.next() * 256.0) as u8, soft: 0.22, relief: 0.10,
                    wait: if n == 0 { 3.0 } else { 0.35 }, work: 1.6,
                };
                self.sink(k);
            }
        }
        self.budget(from, 0.018);
    }

    /// Finds the main contours and draws them the way one finds a composition:
    /// long lines first, searched for, not quite joined.
    fn drawing(&mut self, target: &Picture, sketches: &[Vec<[f32; 2]>]) {
        let from = self.film.strokes.len();
        let mut lines: Vec<(f32, Vec<[f32; 2]>)> = vec![];
        let border: Vec<[f32; 1]> = (0..W * H).map(|i| {
            let (x, y) = (i % W, i / W);
            [if (x + 1 < W && self.region[i] != self.region[i + 1]) || (y + 1 < H && self.region[i] != self.region[i + W]) { 1.0 } else { 0.0 }]
        }).collect();
        let border = blur(&border, W, H, 4.0);
        {
            let (picture, sigma) = (target, 6.0);
            let soft = picture.blur(sigma);
            let field = tensor(picture, sigma, sigma * 1.6);
            let strength: Vec<f32> = (0..W * H).into_par_iter().map(|i| {
                let (x, y) = (i % W, i / W);
                if x < 6 || y < 6 || x > W - 7 || y > H - 7 { return 0.0; }
                let g = difference(soft.px[i - 3], soft.px[i + 3]) + difference(soft.px[i - 3 * W], soft.px[i + 3 * W]);
                                g.sqrt() + border[i][0] * 1.2
            }).collect();
            let mut order: Vec<usize> = (0..W * H).filter(|&i| {
                let s = strength[i];
                if s < 0.05 { return false; }
                let (d, _) = along(field[i]);
                let o = (d[1].round() as isize, -d[0].round() as isize);
                let j = |m: isize| (i as isize + m * (o.0 + o.1 * W as isize)).clamp(0, (W * H) as isize - 1) as usize;
                s >= strength[j(1)] && s >= strength[j(-1)]
            }).collect();
            order.sort_by(|a, b| strength[*b].total_cmp(&strength[*a]));
            let mut used = vec![false; W * H];
            let apart = 9isize;
            for seed in order {
                if used[seed] { continue; }
                let mut arms: [Vec<[f32; 2]>; 2] = [vec![], vec![]];
                let mut total = 0.0;
                for (side, arm) in arms.iter_mut().enumerate() {
                    let mut p = [(seed % W) as f32 + 0.5, (seed / W) as f32 + 0.5];
                    let (d, _) = along(field[seed]);
                    let mut dir = if side == 0 { d } else { [-d[0], -d[1]] };
                    for _ in 0..500 {
                        let q = [p[0] + dir[0] * 2.0, p[1] + dir[1] * 2.0];
                        if q[0] < 0.0 || q[1] < 0.0 || q[0] >= W as f32 || q[1] >= H as f32 { break; }
                        let i = q[1] as usize * W + q[0] as usize;
                        if used[i] || strength[i] < 0.026 { break; }
                        let (mut e, _) = along(field[i]);
                        if e[0] * dir[0] + e[1] * dir[1] < 0.0 { e = [-e[0], -e[1]]; }
                        if e[0] * dir[0] + e[1] * dir[1] < 0.55 { break; }
                        dir = e;
                        p = q;
                        total += strength[i];
                        arm.push([p[0] / Z, p[1] / Z]);
                    }
                }
                let mut path: Vec<[f32; 2]> = arms[1].iter().rev().copied().collect();
                path.push([(seed % W) as f32 / Z, (seed / W) as f32 / Z]);
                path.extend(&arms[0]);
                for p in &path {
                    let (x, y) = ((p[0] * Z) as isize, (p[1] * Z) as isize);
                    for b in -apart..=apart { for a in -apart..=apart {
                        let (i, j) = (x + a, y + b);
                        if i >= 0 && j >= 0 && i < W as isize && j < H as isize { used[j as usize * W + i as usize] = true; }
                    } }
                }
                if path.len() > 34 { lines.push((total, path)); }
            }
        }
        lines.sort_by(|a, b| b.0.total_cmp(&a.0));
        lines.truncate(80);
        let long = lines.len();
        for sketch in sketches {
            let mut path = vec![];
            for w in sketch.windows(2) { for n in 0..12 { let t = n as f32 / 12.0; path.push([mix(w[0][0], w[1][0], t), mix(w[0][1], w[1][1], t)]); } }
            path.push(*sketch.last().unwrap());
            lines.push((0.0, path));
        }
        self.chapter(DRAWING, "");
        for (n, (_, path)) in lines.into_iter().enumerate() {
            // Break long contours into strokes a hand can make, overlapping a little.
            let reach = if n < long { self.rng.between(150.0, 260.0) } else { 1e6 } as usize;
            let mut start = 0;
            let mut first = true;
            while start + 5 < path.len() {
                let end = (start + reach).min(path.len());
                let piece = &path[start..end];
                let (ox, oy, tilt) = (self.rng.between(-5.0, 5.0), self.rng.between(-5.0, 5.0), self.rng.between(-0.012, 0.012));
                let q: Vec<[f32; 2]> = piece.iter().map(|p| [p[0] + ox - (p[1] - piece[0][1]) * tilt, p[1] + oy + (p[0] - piece[0][0]) * tilt]).collect();
                let c = self.line.map(|v| v + 0.05 * (self.rng.next() - 0.5));
                let hw = self.rng.between(4.2, 7.0) * if n < 14 { 1.35 } else if n < long { 1.0 } else { 0.8 };
                let k = Stroke {
                    p: curve(&q), hw, taper: [0.75, 0.4], c0: c, c1: c.map(|v| v + 0.05), opacity: 0.72, load: self.rng.between(0.6, 0.85), dry: self.rng.between(0.35, 0.8),
                    truth: 0.0, seed: (self.rng.next() * 256.0) as u8, soft: 0.2, relief: 0.12, wait: if first { 1.6 } else { 0.3 }, work: 0.5 + q.len() as f32 / 110.0,
                };
                self.sink(k);
                first = false;
                start = end.saturating_sub(self.rng.between(4.0, 16.0) as usize).max(start + 5);
                if end == path.len() { break; }
            }
        }
        self.budget(from, 0.045);
    }
}

pub fn regions(plan: &Plan, full: &Picture, frame: [f32; 4], whole: f32) -> (Vec<u8>, Vec<u8>) {
    // Outlines are in pixels of a 1920-wide view of the whole artwork.
    let k = whole / 1920.0;
    let to_plan = |x: usize, y: usize| [(frame[0] + (x as f32 + 0.5) / W as f32 * frame[2]) / k, (frame[1] + (y as f32 + 0.5) / H as f32 * frame[3]) / k];
    let mut region = vec![0u8; W * H];
    region.par_iter_mut().enumerate().for_each(|(i, r)| {
        let p = to_plan(i % W, i / W);
        for (n, passage) in plan.passages.iter().enumerate() {
            if !passage.object && passage.area.iter().any(|a| inside(a, p[0], p[1])) { *r = n as u8; }
        }
    });
    let within = |passage: &Passage| -> Vec<bool> {
        (0..W * H).into_par_iter().map(|i| { let p = to_plan(i % W, i / W); passage.area.iter().any(|a| inside(a, p[0], p[1])) }).collect()
    };
    // The place without anything in it: one figure must not count as the background of the next.
    let mut anything = vec![false; W * H];
    for passage in plan.passages.iter().filter(|p| p.object) { for (a, l) in anything.iter_mut().zip(within(passage)) { *a |= l; } }
    let empty = paint_behind(full, &anything, &region);
    let region = settle_borders(&empty, &region, 13);
    let behind = paint_behind(full, &anything, &region).blur(2.0);
    let mut object = vec![255u8; W * H];
    for (n, passage) in plan.passages.iter().enumerate() {
        if !passage.object { continue; }
        let loose = within(passage);
        let limit = passage.apart.unwrap_or(0.0042);
        let sharp = full.blur(0.7);
        let mask: Vec<bool> = if limit > 0.0 {
            (0..W * H).map(|i| loose[i] && difference(sharp.px[i], behind.px[i]) > limit).collect()
        } else {
            // The outline itself, moved onto the nearest edges.
            settle_borders(full, &loose.iter().map(|l| *l as u8).collect::<Vec<_>>(), 9).into_iter().map(|l| l == 1).collect()
        };
        // Drop specks, then take in the soft rim.
        let spread = blur(&mask.iter().map(|m| [if *m { 1.0 } else { 0.0 }]).collect::<Vec<[f32; 1]>>(), W, H, 1.6);
        let mask: Vec<bool> = spread.iter().zip(&loose).map(|(s, l)| (*l || limit == 0.0) && s[0] > 0.42).collect();
        for (i, m) in fill_holes(grow(&mask, W, H, 4.0), W, H).into_iter().enumerate() { if m { object[i] = n as u8; } }
    }
    // Where two of them touch, the line between them follows the picture, not the outlines.
    let settled = settle_borders(full, &object, 34);
    // A small one, like a dog in front of a crowd, keeps its own outline.
    let mut size = [0usize; 256];
    for o in &object { size[*o as usize] += 1; }
    for (o, s) in object.iter_mut().zip(settled) { if *o != 255 && s != 255 && size[*o as usize] > W * H / 100 { *o = s; } }
    (region, object)
}

pub fn paint(plan: &Plan, recipes: &Recipes, source: &Picture, brush: &[u8]) -> Film {
    let frame = Picture::frame(source.w, source.h);
    let art = source.resample(frame, 3840, 2160);
    let full = source.resample(frame, W, H);
    let (region, object) = regions(plan, &full, frame, source.w as f32);
    // Small brilliant lights and deep darks are kept back for the end.
    let (near, wide) = (full.blur(0.8), full.blur(9.0));
    let mut sharpness: Vec<f32> = (0..W * H).map(|i| difference(near.px[i], wide.px[i]) * if luma(near.px[i]) > luma(wide.px[i]) { 1.3 } else { 0.8 }).collect();
    let scores = sharpness.clone();
    let cut = (W * H) * 988 / 1000;
    let limit = *sharpness.select_nth_unstable_by(cut, f32::total_cmp).1;
    let accent = grow(&scores.iter().map(|s| *s > limit.max(0.004)).collect::<Vec<_>>(), W, H, 1.0);

    let rel = [frame[0] / source.w as f32, frame[1] / source.h as f32, frame[2] / source.w as f32, frame[3] / source.h as f32];
    let mut studio = Studio {
        tiles: Tiles::from_bytes(brush), art, full, region, object, accent,
        canvas: Canvas::new(W, H, 0),
        film: Film { id: plan.id.clone(), frame: rel, chapters: vec![], strokes: vec![], settle: 0.965 },
        rng: Rng::new(plan.seed + 77), line: hex(&plan.line), views: vec![], targets: 0,
    };
    for _ in 0..5 { studio.rng.next(); }
    let mut painted = vec![false; plan.passages.len()];
    let bare = studio.target(&painted, false);
    let k = source.w as f32 / 1920.0;
    let sketches: Vec<Vec<[f32; 2]>> = plan.passages.iter().flat_map(|p| &p.sketch).map(|line| {
        line.iter().map(|p| [(p[0] * k - frame[0]) / frame[2] * UNITS, (p[1] * k - frame[1]) / frame[3] * 2160.0]).collect()
    }).collect();

    studio.ground(hex(&plan.ground));
    studio.drawing(&bare.picture, &sketches);

    let base: Vec<usize> = (0..plan.passages.len()).filter(|i| !plan.passages[*i].object).collect();
    let mut size = vec![0f32; plan.passages.len()];
    for i in 0..W * H { size[studio.region[i] as usize] += 1.0 / (W * H) as f32; if studio.object[i] != 255 { size[studio.object[i] as usize] += 1.0 / (W * H) as f32; } }
    let effort: Vec<f32> = (0..size.len()).map(|i| plan.passages[i].time * (size[i].powf(0.55) + 0.04) * if plan.passages[i].object { 1.6 } else { 1.0 }).collect();
    let share = |set: &[usize], i: usize| effort[i] / set.iter().map(|j| effort[*j]).sum::<f32>();

    // Everything gets a first thin layer before anything is finished.
    let regions = studio.region.clone();
    for &i in &base {
        let p = &plan.passages[i];
        let from = studio.film.strokes.len();
        let mask = |n: usize| regions[n] as usize == i;
        for r in &recipes.block.brushes { studio.work(Recipe { hw: r.hw * p.size, ..*r }, &mask, p, &bare, &p.name); }
        studio.budget(from, recipes.block.share * share(&base, i));
    }

    let order: Vec<usize> = if plan.order.is_empty() { (0..plan.passages.len()).collect() } else {
        plan.order.iter().map(|name| plan.passages.iter().position(|p| &p.name == name).unwrap_or_else(|| panic!("no passage called {name}"))).collect()
    };
    let object_map = studio.object.clone();
    let middle = recipes.passage.share + recipes.object.share;
    let mut current: Option<Target> = Some(bare);
    for &i in &order {
        let p = &plan.passages[i];
        let from = studio.film.strokes.len();
        if p.object {
            painted[i] = true;
            let target = studio.target(&painted, false);
            current = None;
            let mask = |n: usize| object_map[n] as usize == i;
            for r in &recipes.object.brushes { studio.work(Recipe { hw: r.hw * p.size, worth: r.worth / p.detail, ..*r }, &mask, p, &target, &p.name); }
            studio.budget(from, middle * share(&order, i));
        } else {
            let target = current.take().unwrap_or_else(|| studio.target(&painted, false));
            let mask = |n: usize| regions[n] as usize == i;
            for r in &recipes.passage.brushes { studio.work(Recipe { hw: r.hw * p.size, worth: r.worth / p.detail, ..*r }, &mask, p, &target, &p.name); }
            studio.budget(from, middle * share(&order, i));
            current = Some(target);
        }
    }

    // Then the whole picture together, a little everywhere.
    let whole = studio.target(&painted, false);
    let all: Vec<usize> = base.clone();
    for step in &recipes.whole {
        for &i in &all {
            let p = &plan.passages[i];
            let from = studio.film.strokes.len();
            let mask = |n: usize| regions[n] as usize == i;
            for r in &step.brushes { studio.work(Recipe { hw: r.hw * p.size.min(1.2), worth: r.worth / p.detail, ..*r }, &mask, p, &whole, &p.name); }
            studio.budget(from, step.share * share(&all, i));
        }
    }

    let from = studio.film.strokes.len();
    let accents = studio.accent.clone();
    let rim = grow(&accents, W, H, 2.0);
    let finish = Target { id: usize::MAX, picture: studio.full.clone(), hidden: vec![Veil::None; W * H] };
    let free = Passage { name: String::new(), area: vec![], object: false, apart: None, sketch: vec![], angle: 0.0, follow: 0.98, long: 1.0, size: 1.0, time: 1.0, detail: 1.0 };
    for r in &recipes.accent.brushes { studio.work(*r, &|n| rim[n], &free, &finish, ""); }
    studio.budget(from, recipes.accent.share);
    studio.film
}
