//! Plans a painting: what to paint next, with which brush, and in what color.
use crate::begin::{edges, Coat, Line};
use crate::brush::*;
use crate::format::{Chapter, Film};
use crate::picture::*;
use rayon::prelude::*;
use serde::Deserialize;

/// Working size. Strokes are stored in units, so this only limits the finest detail.
pub const W: usize = 1920;
pub const H: usize = 1080;
pub const Z: f32 = W as f32 / UNITS;

pub fn one() -> f32 { 1.0 }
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
    /// Its lines in the underdrawing.
    #[serde(default)]
    pub sketch: Vec<Line>,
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
    /// Above 0, leaves and twigs get the finest brush of all.
    #[serde(default)]
    pub fine: f32,
}

#[derive(Deserialize, Clone)]
pub struct Plan {
    pub id: String,
    pub image: String,
    /// How the canvas is toned, coat by coat.
    pub ground: Vec<Coat>,
    pub line: String,
    /// The lines that place the big shapes. The passages add their own.
    #[serde(default)]
    pub drawing: Vec<Line>,
    /// Thinned paint over the drawing, to mass the darks.
    #[serde(default)]
    pub wash: Vec<Coat>,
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
    fine: Step,
    accent: Step,
    /// Soft, thin strokes in the artwork's own colors, a few rounds of them.
    glaze: Glaze,
    /// Stops after the drawing, to judge it.
    #[serde(default)]
    pub sketch_only: bool,
}

#[derive(Deserialize)]
pub struct Glaze { share: f32, hw: f32, long: f32, opacity: Vec<f32>, settle: f32 }

const GROUND: u8 = 0;
const DRAWING: u8 = 1;
// Then 2 first layer, 3 building up, 4 shaping, 5 objects, 6 going over, 7 accents: see recipes.json.

pub(crate) struct Studio {
    tiles: Tiles,
    art: Picture,
    full: Picture,
    /// Which region each pixel belongs to, and which later object covers it (255: none).
    region: Vec<u8>,
    object: Vec<u8>,
    /// The part of each object that is surely the object, without a rim of background.
    core: Vec<u8>,
    accent: Vec<bool>,
    canvas: Canvas,
    film: Film,
    pub(crate) rng: Rng,
    pub(crate) line: [f32; 3],
    /// How much of the picture each stroke changes, to pace the evening.
    seen: Vec<f32>,
    /// Blurred views and directions, which neighboring passages share.
    views: Vec<(usize, u32, std::sync::Arc<(Picture, Vec<[f32; 3]>)>)>,
    targets: usize,
}

struct Target {
    picture: Picture,
    /// Pixels where the artwork shows something that has not been painted yet.
    hidden: Vec<Veil>,
}

#[derive(Clone, Copy, PartialEq)]
enum Veil { None, Accent, Object }

#[derive(Clone)]
struct Candidate { k: Stroke, color: [f32; 3], at: [f32; 2] }

/// What a passage is painted from. Where the brush may run under something that comes
/// later, the passage's own colors go on, so it neither bends around the other shape
/// nor picks up its color.
struct Study {
    /// Views of the picture are kept as long as this stays the same.
    id: usize,
    /// Mine, or still to come.
    zone: Vec<bool>,
    own: Picture,
    flow: Picture,
}

pub(crate) fn place(p: [f32; 2]) -> Option<usize> { px(p) }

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

pub(crate) fn curve(points: &[[f32; 2]]) -> [[f32; 2]; 4] {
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
    pub(crate) fn sink(&mut self, k: Stroke) {
        let art = &self.art;
        let z = art.w as f32 / UNITS;
        let ends = |axis: usize, most: usize| {
            let (low, high) = k.p.iter().map(|p| p[axis]).fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(v), b.max(v)));
            ((((low - k.hw * 1.6) * Z).max(0.0) as usize).min(most), (((high + k.hw * 1.6) * Z).max(0.0) as usize + 1).min(most))
        };
        let ((x0, x1), (y0, y1)) = (ends(0, W), ends(1, H));
        let before: Vec<[f32; 5]> = (y0..y1).flat_map(|y| self.canvas.px[y * W + x0..y * W + x1.max(x0)].iter().copied()).collect();
        self.canvas.draw(&self.tiles, &k, 0.0, 1.1, &|x, y| art.bilinear(x * z, y * z));
        let mut seen = 0.0;
        if x1 > x0 { for (n, old) in before.iter().enumerate() {
            let new = &self.canvas.px[(y0 + n / (x1 - x0)) * W + x0 + n % (x1 - x0)];
            // From a sofa a faint change does not count, and a strong one only once.
            seen += ((difference([old[0], old[1], old[2]], [new[0], new[1], new[2]]).sqrt() - 0.012) / 0.05).clamp(0.0, 1.0);
        } }
        self.seen.push(seen / (W * H) as f32);
        self.film.strokes.push(k);
    }

    pub(crate) fn chapter(&mut self, kind: u8, name: &str) {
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
        Target { picture: continue_behind(&paint_out(&self.full, &accent), &object, &self.region), hidden }
    }

    fn study(&mut self, target: &Target, mine: &dyn Fn(usize) -> bool, later: &dyn Fn(usize) -> bool) -> Study {
        let other: Vec<bool> = (0..W * H).map(|i| !mine(i)).collect();
        let zone: Vec<bool> = (0..W * H).map(|i| mine(i) || later(i)).collect();
        let own = paint_out(&target.picture, &other);
        let mut flow = target.picture.clone();
        for i in 0..W * H { if zone[i] { flow.px[i] = own.px[i]; } }
        self.targets += 1;
        Study { id: self.targets, zone, own, flow }
    }

    /// The picture as it is, for work that belongs to no single passage.
    fn plain(&mut self, target: &Target) -> Study {
        self.targets += 1;
        Study { id: self.targets, zone: vec![false; W * H], own: Picture { w: 0, h: 0, px: vec![] }, flow: target.picture.clone() }
    }

    /// Color for a stroke, and how much better the canvas gets with it.
    fn judge(&self, k: &Stroke, want: &Picture, hidden: &[Veil], cover: bool, tight: Option<&(dyn Fn(usize) -> bool + Sync)>, spare: Option<&(dyn Fn(usize) -> bool + Sync)>, fixed: Option<([f32; 3], f32)>, points: &mut Vec<([f32; 2], f32)>) -> Option<([f32; 3], f32, f32)> {
        footprint(k, points);
        let mut sum = [0f32; 3];
        let (mut n, mut veiled, mut kept, mut outside, mut loose) = (0f32, 0f32, 0f32, 0f32, 0f32);
        for (p, _) in points.iter() {
            let Some(i) = px(*p) else { outside += 1.0; continue };
            let c = want.px[i];
            for q in 0..3 { sum[q] += c[q]; }
            n += 1.0;
            if tight.is_some_and(|t| !t(i)) { loose += 1.0; }
            if hidden[i] == Veil::Object { veiled += 1.0; }
            if hidden[i] == Veil::Accent { kept += 1.0; }
        }
        if n < 3.0 || outside > n { return None; }
        let mut color = sum.map(|c| c / n);
        if let Some((own, weight)) = fixed { for q in 0..3 { color[q] = mix(color[q], own[q], weight); } }
        // A broad covering stroke must not smear fine work around a light that is still to come.
        if cover && veiled == 0.0 && kept > n * 0.03 { return None; }
        if veiled > n * 0.5 && cover { return None; }
        // A brush for a boat is no wider than the boat.
        if loose > n * 0.12 { return None; }
        let truth = if veiled + kept > n * 0.03 { 0.0 } else { k.truth };
        let mut gain = 0f32;
        for (p, t) in points.iter() {
            let Some(i) = px(*p) else { continue };
            let (have, goal) = (&self.canvas.px[i], want.px[i]);
            let have = [have[0], have[1], have[2]];
            let load = k.load * (1.0 - k.dry * t);
            let a = k.opacity * smoothstep(0.15, 0.75, load);
            let after: [f32; 3] = std::array::from_fn(|q| mix(have[q], mix(color[q], self.full.px[i][q], truth), a));
            // What waits its turn next door already has its first layer. Leave it alone.
            let d = if spare.is_some_and(|s| s(i)) { -difference(have, after) } else { difference(have, goal) - difference(after, goal) };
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
    fn work(&mut self, r: Recipe, mask: &(dyn Fn(usize) -> bool + Sync), under: f32, study: &Study, passage: &Passage, target: &Target, name: &str) {
        let z = Z;
        let key = (study.id, (r.hw * 2.0) as u32);
        let view = match self.views.iter().find(|v| (v.0, v.1) == key) {
            Some(v) => v.2.clone(),
            None => {
                let mut want = target.picture.blur(r.hw * z * 0.42);
                if !study.own.px.is_empty() {
                    let own = study.own.blur(r.hw * z * 0.42);
                    for i in 0..W * H { if study.zone[i] { want.px[i] = own.px[i]; } }
                }
                let v = std::sync::Arc::new((want, tensor(&study.flow, (r.hw * z * 0.22).clamp(1.0, 7.0), (r.hw * z * 0.9).clamp(3.0, 40.0))));
                self.views.retain(|v| v.0 == study.id);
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
        let reach: Vec<bool> = if under > 0.0 {
            let mine: Vec<bool> = (0..W * H).map(mask).collect();
            grow(&mine, W, H, under).iter().zip(&study.zone).map(|(g, z)| *g && *z).collect()
        } else { vec![] };
        let tight = passage.object.then_some(mask);
        // Under what comes later the first layer has to be complete.
        let begin = |i: usize| mask(i) || (r.kind == 2 && !reach.is_empty() && reach[i]);
        let waits = |i: usize| study.zone[i] && !mask(i) && !reach.get(i).is_some_and(|r| *r);
        let spare: Option<&(dyn Fn(usize) -> bool + Sync)> = (r.kind != 2 && !passage.object && !study.own.px.is_empty()).then_some(&waits);
        let over = |i: usize| mask(i) || (!reach.is_empty() && reach[i]) || (r.truth >= 0.5 && [6, 6 * W].iter().any(|d| (i >= *d && mask(i - d)) || (i + d < W * H && mask(i + d))));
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
                if !begin(i) { continue; }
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
                let Some((color, gain, truth)) = me.judge(&k, want, &target.hidden, r.cover, tight, spare, None, &mut points) else { continue };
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
                    let Some((color, gain, truth)) = self.judge(&k, want, &target.hidden, r.cover, tight, spare, Some((pot, r.loaded)), &mut points) else { continue };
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

    /// Lets the picture come into focus a little here and a little there: thin strokes
    /// in the artwork's own colors, spot by spot, instead of all of it at once at the end.
    fn glaze(&mut self, g: &Glaze) {
        let field = tensor(&self.full, 1.5, 9.0);
        for (round, opacity) in g.opacity.iter().enumerate() {
            let cell = g.hw * 1.05;
            let (nx, ny) = ((UNITS / cell) as usize + 1, (2160.0 / cell) as usize + 1);
            let mut found = vec![];
            for n in 0..nx * ny {
                // Strokes are longer than they are wide, so every third place will do.
                if (n % nx + 2 * (n / nx) + round) % 3 != 0 { continue; }
                let at = [((n % nx) as f32 + self.rng.between(0.1, 0.9)) * cell, ((n / nx) as f32 + self.rng.between(0.1, 0.9)) * cell];
                let at = [at[0].min(UNITS - 1.0), at[1].min(2159.0)];
                let (d, _) = along(field[px(at).unwrap()]);
                let half = g.hw * g.long * self.rng.between(0.8, 1.2) / 2.0;
                let hw = g.hw * self.rng.between(0.85, 1.2);
                let bow = self.rng.between(-0.12, 0.12) * half;
                let p = [[at[0] - d[0] * half, at[1] - d[1] * half], [at[0] - d[1] * bow, at[1] + d[0] * bow], [at[0] + d[0] * half, at[1] + d[1] * half]];
                let k = Stroke {
                    p: curve(&p), hw, taper: [0.8, 0.7], opacity: *opacity, load: 0.98, dry: 0.12, truth: 1.0,
                    seed: (self.rng.next() * 256.0) as u8, soft: 0.5, relief: 0.0, wait: 0.2, work: 0.35 + 2.0 * half / 1100.0, ..Default::default()
                };
                found.push(Candidate { k, color: self.full.px[px(at).unwrap()], at });
            }
            for area in self.areas(&mut found, 30) {
                self.chapter(6, "");
                for mut c in area { c.k.c0 = c.color; c.k.c1 = c.color; self.sink(c.k); }
            }
        }
    }

    /// The file counts its chapters in one byte. A long stay in one place is split for the
    /// sake of Reduce Motion; join the shortest of those pieces again until they fit.
    fn fit_chapters(&mut self) {
        let chapters = &mut self.film.chapters;
        while chapters.len() > 250 {
            let end = self.film.strokes.len() as u32;
            let at = (1..chapters.len()).filter(|i| chapters[*i].kind == chapters[i - 1].kind && chapters[*i].name == chapters[i - 1].name)
                .min_by_key(|i| chapters.get(i + 1).map_or(end, |c| c.first) - chapters[i - 1].first).expect("too many different chapters");
            chapters.remove(at);
        }
    }

    /// Moves time from the busiest stretches to the quiet ones. Someone who looks up every
    /// few minutes should find a difference, and never a different painting.
    fn pace(&mut self, finish: usize, glaze: usize) {
        const BINS: usize = 240;
        // The ground goes on briskly and the drawing gets time to be looked at. The last fine
        // strokes and glazes hardly show one by one, but squeezed together they would look
        // like a lens being focused, so they keep a good part of the evening too.
        const GROUND: f32 = 0.035;
        const DRAWING: f32 = 0.05;
        const FINISH: f32 = 0.12;
        const GLAZE: f32 = 0.10;
        let first = self.film.strokes.len().min(self.film.chapters.iter().find(|c| c.kind > 1).map_or(0, |c| c.first as usize));
        let drawing = self.film.chapters.iter().find(|c| c.kind == 1).map_or(first, |c| c.first as usize).min(first);
        let parts = [(0..drawing, GROUND), (drawing..first, DRAWING), (first..finish, 1.0 - GROUND - DRAWING - FINISH - GLAZE), (finish..glaze, FINISH), (glaze..self.film.strokes.len(), GLAZE)];
        let settle = |strokes: &mut [Stroke]| for (part, share) in &parts {
            let total: f32 = strokes[part.clone()].iter().map(|s| s.wait + s.work).sum();
            for s in &mut strokes[part.clone()] { s.wait *= share / total; s.work *= share / total; }
        };
        // In both, a stroke takes the longer the more of the canvas it changes.
        for (part, _) in &parts[..2] {
            let strokes = &mut self.film.strokes[part.clone()];
            let (time, seen): (f32, f32) = (strokes.iter().map(|s| s.wait + s.work).sum(), self.seen[part.clone()].iter().sum());
            for (s, saw) in strokes.iter_mut().zip(&self.seen[part.clone()]) {
                let now = (s.wait + s.work) / time;
                let k = (0.2 * now + 0.8 * saw / seen.max(1e-6)) / now.max(1e-9);
                s.wait *= k;
                s.work *= k;
            }
        }
        settle(&mut self.film.strokes);
        for _ in 0..60 {
            let mut news = [[0f32; 1]; BINS];
            let mut now = 0f32;
            let mut bin = Vec::with_capacity(self.seen.len());
            for (s, seen) in self.film.strokes.iter().zip(&self.seen) {
                now += s.wait + s.work;
                let b = ((now * BINS as f32) as usize).min(BINS - 1);
                news[b][0] += seen;
                bin.push(b);
            }
            let calm = blur(&news, BINS, 1, 1.2);
            // Broad work early, slower toward the end; the limits follow that.
            let factor: Vec<f32> = (0..BINS).map(|b| {
                let t = b as f32 / BINS as f32;
                let goal = 0.065 * (1.0 - t).powi(4) + 0.012 * (1.0 - t) + 0.0032;
                let r = calm[b][0].max(1e-6) / goal;
                if r > 1.5 { (r / 1.5).powf(0.3).min(1.35) } else if r < 0.75 { (r / 0.75).powf(0.3).max(0.7) } else { 1.0 }
            }).collect();
            for (s, b) in self.film.strokes[first..].iter_mut().zip(&bin[first..]) { s.wait *= factor[*b]; s.work *= factor[*b]; }
            settle(&mut self.film.strokes);
        }
    }
}

pub fn regions(plan: &Plan, full: &Picture, frame: [f32; 4], whole: f32) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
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
    let mut core = vec![255u8; W * H];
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
        for (i, m) in mask.iter().enumerate() { if *m { core[i] = n as u8; } }
        for (i, m) in fill_holes(grow(&mask, W, H, 4.0), W, H).into_iter().enumerate() { if m { object[i] = n as u8; } }
    }
    // Where two of them touch, the line between them follows the picture, not the outlines.
    let settled = settle_borders(full, &object, 34);
    // A small one, like a dog in front of a crowd, keeps its own outline.
    let mut size = [0usize; 256];
    for o in &object { size[*o as usize] += 1; }
    for (o, s) in object.iter_mut().zip(settled) { if *o != 255 && s != 255 && size[*o as usize] > W * H / 100 { *o = s; } }
    for (c, o) in core.iter_mut().zip(&object) { if *c != 255 { *c = *o; } }
    (region, object, core)
}

pub fn paint(plan: &Plan, recipes: &Recipes, source: &Picture, brush: &[u8]) -> Film {
    let frame = Picture::frame(source.w, source.h);
    let art = source.resample(frame, 3840, 2160);
    let full = source.resample(frame, W, H);
    let (region, object, core) = regions(plan, &full, frame, source.w as f32);
    // Small brilliant lights and deep darks are kept back for the end.
    let (near, wide) = (full.blur(0.8), full.blur(9.0));
    let mut sharpness: Vec<f32> = (0..W * H).map(|i| difference(near.px[i], wide.px[i]) * if luma(near.px[i]) > luma(wide.px[i]) { 1.3 } else { 0.8 }).collect();
    // A dark hat against the sky is the shape itself, not an accent on it.
    let shape: Vec<bool> = core.iter().map(|c| *c != 255).collect();
    let (near_shape, near_rest) = (grow(&shape, W, H, 7.0), grow(&shape.iter().map(|s| !s).collect::<Vec<_>>(), W, H, 7.0));
    for i in 0..W * H {
        let edge = near_shape[i] && near_rest[i];
        if edge || (shape[i] && luma(near.px[i]) < luma(wide.px[i])) { sharpness[i] = 0.0; }
    }
    let scores = sharpness.clone();
    let cut = (W * H) * 988 / 1000;
    let limit = *sharpness.select_nth_unstable_by(cut, f32::total_cmp).1;
    let accent = grow(&scores.iter().map(|s| *s > limit.max(0.004)).collect::<Vec<_>>(), W, H, 1.0);

    let rel = [frame[0] / source.w as f32, frame[1] / source.h as f32, frame[2] / source.w as f32, frame[3] / source.h as f32];
    let mut studio = Studio {
        tiles: Tiles::from_bytes(brush), art, full, region, object, core, accent,
        canvas: Canvas::new(W, H, 0),
        film: Film { id: plan.id.clone(), frame: rel, chapters: vec![], strokes: vec![], settle: recipes.glaze.settle },
        rng: Rng::new(plan.seed + 77), line: hex(&plan.line), seen: vec![], views: vec![], targets: 0,
    };
    for _ in 0..5 { studio.rng.next(); }
    let mut painted = vec![false; plan.passages.len()];
    let bare = studio.target(&painted, false);
    let k = source.w as f32 / 1920.0;
    let units = |line: &Line| -> Vec<[f32; 2]> { line.points().iter().map(|p| [(p[0] * k - frame[0]) / frame[2] * UNITS, (p[1] * k - frame[1]) / frame[3] * 2160.0]).collect() };
    let contours = edges(&studio.full);

    for coat in &plan.ground { let picture = studio.full.clone(); studio.coat(coat, &picture, GROUND); }
    studio.film.strokes[0].wait = 4.0;
    studio.budget(0, 0.02);
    let from = studio.film.strokes.len();
    studio.chapter(DRAWING, "");
    for line in plan.drawing.iter().chain(plan.passages.iter().flat_map(|p| &p.sketch)) { studio.line(line, &units(line), &contours, 1.0); }
    for coat in &plan.wash { let picture = studio.full.clone(); studio.coat(coat, &picture, DRAWING); }
    studio.budget(from, 0.05);
    if recipes.sketch_only { return studio.film; }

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
        let study = studio.study(&bare, &mask, &|n| regions[n] as usize > i);
        for r in &recipes.block.brushes { studio.work(Recipe { hw: r.hw * p.size, ..*r }, &mask, r.hw * p.size * Z * 1.1, &study, p, &bare, &p.name); }
        studio.budget(from, recipes.block.share * share(&base, i));
    }

    let order: Vec<usize> = if plan.order.is_empty() { (0..plan.passages.len()).collect() } else {
        plan.order.iter().map(|name| plan.passages.iter().position(|p| &p.name == name).unwrap_or_else(|| panic!("no passage called {name}"))).collect()
    };
    let (object_map, cores) = (studio.object.clone(), studio.core.clone());
    let mut rank = vec![0usize; plan.passages.len()];
    for (n, i) in order.iter().enumerate() { rank[*i] = n; }
    let middle = recipes.passage.share + recipes.object.share;
    let mut current: Option<Target> = Some(bare);
    for &i in &order {
        let p = &plan.passages[i];
        let from = studio.film.strokes.len();
        if p.object {
            painted[i] = true;
            let target = studio.target(&painted, false);
            current = None;
            // Found once more with a few thin lines, now that it stands on something.
            studio.chapter(5, &p.name);
            for line in &p.sketch { studio.line(line, &units(line), &contours, 0.62); }
            let all = |n: usize| object_map[n] as usize == i;
            let sure = |n: usize| cores[n] as usize == i;
            let study = studio.study(&target, &sure, &|_| false);
            for r in &recipes.object.brushes {
                // The edge is cut in last, in true color. A mixed one there would glow.
                let mask: &(dyn Fn(usize) -> bool + Sync) = if r.truth >= 0.8 { &all } else { &sure };
                studio.work(Recipe { hw: r.hw * p.size, worth: r.worth / p.detail, ..*r }, mask, 0.0, &study, p, &target, &p.name);
            }
            studio.budget(from, middle * share(&order, i));
        } else {
            let target = current.take().unwrap_or_else(|| studio.target(&painted, false));
            let mask = |n: usize| regions[n] as usize == i;
            let study = studio.study(&target, &mask, &|n| rank[regions[n] as usize] > rank[i]);
            for r in &recipes.passage.brushes { studio.work(Recipe { hw: r.hw * p.size, worth: r.worth / p.detail, ..*r }, &mask, 2.5, &study, p, &target, &p.name); }
            studio.budget(from, middle * share(&order, i));
            current = Some(target);
        }
    }

    // Then the whole picture together, a little everywhere.
    let finish_from = studio.film.strokes.len();
    let whole = studio.target(&painted, false);
    let study = studio.plain(&whole);
    for (step, all) in recipes.whole.iter().map(|s| (s, base.clone())).chain([(&recipes.fine, order.iter().copied().filter(|i| plan.passages[*i].fine > 0.0).collect())]) {
        for &i in &all {
            let p = &plan.passages[i];
            let from = studio.film.strokes.len();
            let mask = |n: usize| (if p.object { object_map[n] } else { regions[n] }) as usize == i;
            // Leaves and branches are gone over twice.
            let times = if p.fine > 1.5 && std::ptr::eq(step, &recipes.fine) { 2 } else { 1 };
            for r in step.brushes.iter().cycle().take(times * step.brushes.len()) { studio.work(Recipe { hw: r.hw * p.size.min(1.2), worth: r.worth / p.detail.max(p.fine), ..*r }, &mask, 0.0, &study, p, &whole, &p.name); }
            studio.budget(from, step.share * share(&all, i));
        }
    }

    let from = studio.film.strokes.len();
    let accents = studio.accent.clone();
    let rim = grow(&accents, W, H, 2.0);
    let finish = Target { picture: studio.full.clone(), hidden: vec![Veil::None; W * H] };
    let free = Passage { name: String::new(), area: vec![], object: false, apart: None, sketch: vec![], angle: 0.0, follow: 0.98, long: 1.0, size: 1.0, time: 1.0, detail: 1.0, fine: 0.0 };
    let study = studio.plain(&finish);
    for r in &recipes.accent.brushes { studio.work(*r, &|n| rim[n], 0.0, &study, &free, &finish, ""); }
    studio.budget(from, recipes.accent.share);
    let from = studio.film.strokes.len();
    studio.glaze(&recipes.glaze);
    studio.budget(from, recipes.glaze.share);
    studio.fit_chapters();
    studio.pace(finish_from, from);
    studio.film
}
