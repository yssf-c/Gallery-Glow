//! The brush. This is the reference for the two GPU ports: `docs/canvas-shaders.js`
//! and `Gallery Glow/BlankCanvas.metal` must stay in step with `fragment`,
//! `vertex` and `composite` below.
//!
//! All lengths are in "units": 3840 units span the width of the picture, so a unit
//! is one pixel on a 4K television.

pub const UNITS: f32 = 3840.0;
pub const SEGMENTS: usize = 24;
pub const TILE: usize = 512;

#[derive(Clone, Copy, Debug, Default)]
pub struct Stroke {
    pub p: [[f32; 2]; 4],
    pub hw: f32,
    /// Width at the start and end of the stroke, as a share of `hw`.
    pub taper: [f32; 2],
    pub c0: [f32; 3],
    pub c1: [f32; 3],
    pub opacity: f32,
    /// How full the brush is, and how much of that is gone by the end.
    pub load: f32,
    pub dry: f32,
    /// Share of the color taken from the artwork itself. Only small, late strokes use it.
    pub truth: f32,
    pub seed: u8,
    pub soft: f32,
    pub relief: f32,
    /// Pause before the stroke and time spent making it, in arbitrary units.
    pub wait: f32,
    pub work: f32,
}

/// Four tiling channels: bristle streaks, a second set of streaks, slow noise for
/// ragged edges, and the linen weave.
pub struct Tiles {
    pub levels: Vec<(usize, Vec<[f32; 4]>)>,
}

fn hash(x: u32, y: u32, z: u32) -> f32 {
    let mut h = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77) ^ z.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    (h & 0xFF_FFFF) as f32 / 0xFF_FFFF as f32
}

/// Tiling value noise with `nx` by `ny` cells over the tile.
fn noise(x: f32, y: f32, nx: u32, ny: u32, seed: u32) -> f32 {
    let (fx, fy) = (x * nx as f32, y * ny as f32);
    let (ix, iy) = (fx.floor(), fy.floor());
    let (tx, ty) = (fx - ix, fy - iy);
    let (sx, sy) = (tx * tx * (3.0 - 2.0 * tx), ty * ty * (3.0 - 2.0 * ty));
    let at = |a: i32, b: i32| hash((ix as i32 + a).rem_euclid(nx as i32) as u32, (iy as i32 + b).rem_euclid(ny as i32) as u32, seed);
    let top = at(0, 0) + (at(1, 0) - at(0, 0)) * sx;
    let low = at(0, 1) + (at(1, 1) - at(0, 1)) * sx;
    top + (low - top) * sy
}

fn equalize(values: &mut [f32]) {
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|&a, &b| values[a].total_cmp(&values[b]));
    let n = values.len() as f32;
    for (rank, index) in order.into_iter().enumerate() {
        values[index] = rank as f32 / n;
    }
}

impl Tiles {
    /// Bytes for the shared `Brush.bin`: 512 x 512, four channels.
    pub fn generate() -> Vec<u8> {
        let mut channels = vec![vec![0f32; TILE * TILE]; 4];
        for y in 0..TILE {
            for x in 0..TILE {
                let (u, v) = (x as f32 / TILE as f32, y as f32 / TILE as f32);
                let i = y * TILE + x;
                // Hairs: long along x, thin across y, at three thicknesses, with a slow wander.
                let wander = (noise(u, v, 3, 5, 11) - 0.5) * 0.02;
                let w = (v + wander).rem_euclid(1.0);
                channels[0][i] = 0.40 * noise(u, w, 4, 150, 1) + 0.36 * noise(u, w, 3, 62, 2) + 0.24 * noise(u, w, 9, 26, 3) + 0.12 * noise(u, v, 80, 190, 4);
                channels[1][i] = 0.55 * noise(u, w, 3, 40, 5) + 0.30 * noise(u, w, 6, 110, 6) + 0.15 * noise(u, v, 24, 60, 7);
                channels[2][i] = 0.60 * noise(u, v, 40, 40, 8) + 0.40 * noise(u, v, 110, 110, 9);
                // Plain weave: threads pass over and under, with slubs and uneven spacing.
                let threads = 76.0;
                let ox = (noise(u, v, 6, 9, 21) - 0.5) * 0.010 + (noise(u, v, 23, 3, 22) - 0.5) * 0.004;
                let oy = (noise(u, v, 9, 6, 23) - 0.5) * 0.010 + (noise(u, v, 3, 23, 24) - 0.5) * 0.004;
                let (a, b) = ((u + ox) * threads, (v + oy) * threads);
                let (ca, cb) = (a.rem_euclid(1.0) - 0.5, b.rem_euclid(1.0) - 0.5);
                let over = (a.floor() as i32 + b.floor() as i32).rem_euclid(2) == 0;
                let warp = (1.0 - 4.0 * ca * ca).max(0.0) * if over { 1.0 } else { 0.55 };
                let weft = (1.0 - 4.0 * cb * cb).max(0.0) * if over { 0.55 } else { 1.0 };
                let slub = 0.75 + 0.5 * noise(u, v, 76, 5, 25) * noise(u, v, 5, 76, 26);
                channels[3][i] = warp.max(weft) * slub + 0.12 * noise(u, v, 170, 170, 27);
            }
        }
        for channel in channels.iter_mut() {
            equalize(channel);
        }
        let mut bytes = Vec::with_capacity(TILE * TILE * 4);
        for i in 0..TILE * TILE {
            for channel in &channels {
                bytes.push((channel[i] * 255.0).round() as u8);
            }
        }
        bytes
    }

    pub fn from_bytes(bytes: &[u8]) -> Self {
        let mut size = TILE;
        let mut level: Vec<[f32; 4]> = bytes.chunks_exact(4).map(|c| [c[0] as f32 / 255.0, c[1] as f32 / 255.0, c[2] as f32 / 255.0, c[3] as f32 / 255.0]).collect();
        let mut levels = vec![];
        while size > 8 {
            let half = size / 2;
            let mut next = vec![[0f32; 4]; half * half];
            for y in 0..half {
                for x in 0..half {
                    for c in 0..4 {
                        next[y * half + x][c] = 0.25 * (level[2 * y * size + 2 * x][c] + level[2 * y * size + 2 * x + 1][c] + level[(2 * y + 1) * size + 2 * x][c] + level[(2 * y + 1) * size + 2 * x + 1][c]);
                    }
                }
            }
            levels.push((size, std::mem::replace(&mut level, next)));
            size = half;
        }
        levels.push((size, level));
        Tiles { levels }
    }

    /// Bilinear, repeating, from the nearest mip level.
    #[inline]
    pub fn sample(&self, u: f32, v: f32, lod: f32) -> [f32; 4] {
        let (size, level) = &self.levels[(lod + 0.5).max(0.0).min((self.levels.len() - 1) as f32) as usize];
        let n = *size;
        let (x, y) = (u * n as f32 - 0.5, v * n as f32 - 0.5);
        let (fx, fy) = (x.floor(), y.floor());
        let (tx, ty) = (x - fx, y - fy);
        let mask = n - 1;
        let (x0, y0) = (fx as i32 as usize & mask, fy as i32 as usize & mask);
        let (x1, y1) = ((x0 + 1) & mask, (y0 + 1) & mask);
        let (a, b, c, d) = (level[y0 * n + x0], level[y0 * n + x1], level[y1 * n + x0], level[y1 * n + x1]);
        let mut out = [0f32; 4];
        for i in 0..4 {
            let top = a[i] + (b[i] - a[i]) * tx;
            let low = c[i] + (d[i] - c[i]) * tx;
            out[i] = top + (low - top) * ty;
        }
        out
    }
}

#[inline]
pub fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
pub fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

pub fn bezier(p: &[[f32; 2]; 4], t: f32) -> [f32; 2] {
    let u = 1.0 - t;
    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
    [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]]
}

pub fn tangent(p: &[[f32; 2]; 4], t: f32) -> [f32; 2] {
    let u = 1.0 - t;
    let mut d = [0f32; 2];
    for k in 0..2 {
        d[k] = u * u * (p[1][k] - p[0][k]) + 2.0 * u * t * (p[2][k] - p[1][k]) + t * t * (p[3][k] - p[2][k]);
    }
    let n = (d[0] * d[0] + d[1] * d[1]).sqrt();
    if n > 1e-4 { [d[0] / n, d[1] / n] } else {
        let e = [p[3][0] - p[0][0], p[3][1] - p[0][1]];
        let m = (e[0] * e[0] + e[1] * e[1]).sqrt();
        if m > 1e-4 { [e[0] / m, e[1] / m] } else { [1.0, 0.0] }
    }
}

pub fn length(p: &[[f32; 2]; 4]) -> f32 {
    let mut total = 0.0;
    let mut last = p[0];
    for i in 1..=SEGMENTS {
        let q = bezier(p, i as f32 / SEGMENTS as f32);
        total += ((q[0] - last[0]).powi(2) + (q[1] - last[1]).powi(2)).sqrt();
        last = q;
    }
    total.max(1.0)
}

#[derive(Clone, Copy, Default)]
pub struct Vertex {
    pub x: f32,
    pub y: f32,
    pub s: f32,
    pub v: f32,
}

/// Row `i` of the ribbon, both sides. The ribbon runs past each end so the caps
/// can be ragged, and a little past each side for the same reason.
pub fn vertex(k: &Stroke, len: f32, i: usize) -> [Vertex; 2] {
    let r = i as f32 / SEGMENTS as f32;
    let cap = k.hw;
    let s = r * (len + 2.0 * cap) - cap;
    let t = (s / len).clamp(0.0, 1.0);
    let q = bezier(&k.p, t);
    let d = tangent(&k.p, t);
    let over = s - t * len;
    let c = [q[0] + d[0] * over, q[1] + d[1] * over];
    let belly = 4.0 * t * (1.0 - t);
    let w = k.hw * mix(mix(k.taper[0], k.taper[1], t), 1.0, belly) * 1.12;
    [
        Vertex { x: c[0] - d[1] * w, y: c[1] + d[0] * w, s, v: 1.12 },
        Vertex { x: c[0] + d[1] * w, y: c[1] - d[0] * w, s, v: -1.12 },
    ]
}

pub struct Fragment {
    pub rgb: [f32; 3],
    pub alpha: f32,
    pub height: f32,
    pub body: f32,
}

pub struct Shade {
    pub k: Stroke,
    pub len: f32,
    q: f32,
    lod: f32,
    seed: [f32; 2],
    aa: f32,
    weave_lod: f32,
}

impl Shade {
    /// `scale` is output pixels per unit.
    pub fn new(k: &Stroke, scale: f32) -> Self {
        let q = (24.0 / k.hw).powf(0.35).clamp(0.45, 2.2);
        let s = k.seed as f32;
        Shade {
            k: *k,
            len: length(&k.p),
            q,
            lod: (q / scale).log2().max(0.0),
            seed: [(s * 0.6180340).fract(), (s * 0.7548777).fract()],
            aa: 1.0 / (k.hw * scale).max(1.0),
            weave_lod: (1.0 / scale).log2().max(0.0),
        }
    }

    #[inline]
    pub fn fragment(&self, tiles: &Tiles, s: f32, v: f32, x: f32, y: f32, art: impl Fn() -> [f32; 3]) -> Option<Fragment> {
        let k = &self.k;
        let n = TILE as f32;
        let t = (s / self.len).clamp(0.0, 1.0);
        let across = self.seed[1] + v * k.hw * self.q / n;
        // Ragged sides.
        let wob = tiles.sample(self.seed[1] + s * self.q * 0.11 / n, if v > 0.0 { 0.13 } else { 0.63 }, self.lod)[2] - 0.5;
        let edge = v.abs() + wob * 0.17;
        let side = 1.0 - smoothstep(0.94 - k.soft - self.aa, 1.0 + self.aa * 0.5, edge);
        if side <= 0.0 {
            return None;
        }
        // Each hair starts and leaves the canvas at its own moment.
        let lane = tiles.sample(self.seed[0] + 0.37, across, self.lod)[1];
        let round = (1.0 - (v * v).min(1.0)).sqrt();
        let e = s / k.hw;
        let start = smoothstep(-0.16 - self.aa, 0.16 + self.aa + k.soft, e + 0.72 * round - 0.42 * lane);
        let left = (self.len - s) / k.hw;
        let end = smoothstep(-0.20 - self.aa, 0.20 + self.aa + k.soft * 1.8, left + 0.80 * round - (0.50 + 1.3 * k.dry) * lane);
        let shape = side * start * end;
        if shape <= 0.002 {
            return None;
        }
        let hair = tiles.sample(self.seed[0] + s * self.q * 0.45 / n, across, self.lod);
        let tooth = tiles.sample(x / n, y / n, self.weave_lod)[3];
        // Paint runs out: hairs and the tops of the weave are the last to mark.
        let load = k.load * (1.0 - k.dry * t * t.sqrt());
        let grip = 0.66 * hair[0] + 0.34 * tooth;
        let gate = 1.12 - 1.30 * load;
        let paint = smoothstep(gate - 0.16, gate + 0.16, grip);
        let alpha = shape * paint * k.opacity;
        if alpha <= 0.002 {
            return None;
        }
        let ridge = smoothstep(0.55, 0.86, edge) * (1.0 - smoothstep(0.88, 1.02, edge));
        let height = k.relief * (1.0 - k.truth) * load.max(0.15) * (0.30 + 0.34 * hair[0] * (0.45 + 1.1 * hair[2]) + 0.40 * ridge);
        // Hairs carry slightly different amounts of each pigment.
        let tint = (hair[1] - 0.5) * (0.105 - 0.075 * k.truth);
        let mut rgb = [0f32; 3];
        let a = if k.truth > 0.0 { art() } else { [0.0; 3] };
        for c in 0..3 {
            let own = mix(k.c0[c], k.c1[c], t) * (1.0 + tint) + tint * [0.25, 0.10, -0.20][c];
            rgb[c] = mix(own, a[c], k.truth);
        }
        Some(Fragment { rgb, alpha, height, body: mix((0.25 + 0.75 * load) * k.opacity, 1.0, k.truth) })
    }
}

/// A canvas with room for a view of part of the picture, so close crops can be
/// rendered at full resolution.
pub struct Canvas {
    pub w: usize,
    pub h: usize,
    pub scale: f32,
    pub y0: usize,
    /// Color, then relief and body.
    pub px: Vec<[f32; 5]>,
}

pub const PRIMED: [f32; 3] = [0.905, 0.880, 0.825];

impl Canvas {
    pub fn new(w: usize, h: usize, y0: usize) -> Self {
        Canvas { w, h, y0, scale: w as f32 / UNITS, px: vec![[PRIMED[0], PRIMED[1], PRIMED[2], 0.0, 0.0]; w * h] }
    }

    /// Draws the part of a stroke whose progress is in `from..to`.
    pub fn draw(&mut self, tiles: &Tiles, k: &Stroke, from: f32, to: f32, art: &dyn Fn(f32, f32) -> [f32; 3]) {
        let shade = Shade::new(k, self.scale);
        let total = shade.len + 2.0 * k.hw;
        let mut previous = vertex(k, shade.len, 0);
        for i in 1..=SEGMENTS {
            let next = vertex(k, shade.len, i);
            if i as f32 / SEGMENTS as f32 >= from && (i - 1) as f32 / SEGMENTS as f32 <= to {
                self.triangle(tiles, &shade, [previous[0], previous[1], next[0]], (from, to, total), art);
                self.triangle(tiles, &shade, [previous[1], next[1], next[0]], (from, to, total), art);
            }
            previous = next;
        }
    }

    fn triangle(&mut self, tiles: &Tiles, shade: &Shade, t: [Vertex; 3], range: (f32, f32, f32), art: &dyn Fn(f32, f32) -> [f32; 3]) {
        let z = self.scale;
        let mut p = t.map(|q| [q.x * z, q.y * z - self.y0 as f32]);
        let mut t = t;
        let mut area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
        if area.abs() < 1e-6 {
            return;
        }
        if area < 0.0 {
            p.swap(1, 2);
            t.swap(1, 2);
            area = -area;
        }
        let x0 = p.iter().map(|q| q[0]).fold(f32::MAX, f32::min).floor().max(0.0) as usize;
        let x1 = p.iter().map(|q| q[0]).fold(f32::MIN, f32::max).ceil().min(self.w as f32).max(0.0) as usize;
        let y0 = p.iter().map(|q| q[1]).fold(f32::MAX, f32::min).floor().max(0.0) as usize;
        let y1 = p.iter().map(|q| q[1]).fold(f32::MIN, f32::max).ceil().min(self.h as f32).max(0.0) as usize;
        let edge = |a: [f32; 2], b: [f32; 2], x: f32, y: f32| (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
        // Shared edges belong to exactly one triangle, as on a GPU.
        let owns = |a: [f32; 2], b: [f32; 2]| b[1] < a[1] || (b[1] == a[1] && b[0] > a[0]);
        let own = [owns(p[1], p[2]), owns(p[2], p[0]), owns(p[0], p[1])];
        for y in y0..y1 {
            for x in x0..x1 {
                let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
                let w = [edge(p[1], p[2], fx, fy), edge(p[2], p[0], fx, fy), edge(p[0], p[1], fx, fy)];
                if (0..3).any(|i| w[i] < 0.0 || (w[i] == 0.0 && !own[i])) {
                    continue;
                }
                let s = (w[0] * t[0].s + w[1] * t[1].s + w[2] * t[2].s) / area;
                let v = (w[0] * t[0].v + w[1] * t[1].v + w[2] * t[2].v) / area;
                let r = (s + shade.k.hw) / range.2;
                if r < range.0 || r >= range.1 {
                    continue;
                }
                let (ux, uy) = (fx / z, (fy + self.y0 as f32) / z);
                if let Some(f) = shade.fragment(tiles, s, v, ux, uy, || art(ux, uy)) {
                    let d = &mut self.px[y * self.w + x];
                    let source = [f.rgb[0], f.rgb[1], f.rgb[2], f.height, f.body];
                    for c in 0..5 {
                        d[c] += (source[c].clamp(0.0, 1.0) - d[c]) * f.alpha;
                    }
                }
            }
        }
    }
}

/// Lights the paint and lets the picture settle into the artwork.
pub fn composite(c: &Canvas, tiles: &Tiles, settle: f32, art: &(dyn Fn(f32, f32) -> [f32; 3] + Sync), above: Option<&[[f32; 5]]>, below: Option<&[[f32; 5]]>) -> Vec<[f32; 3]> {
    let lod = (1.0 / c.scale).log2().max(0.0);
    let n = TILE as f32;
    let row = |y: isize| -> &[[f32; 5]] {
        if y < 0 { above.unwrap_or(&c.px[..c.w]) } else if y as usize >= c.h { below.unwrap_or(&c.px[(c.h - 1) * c.w..]) } else { &c.px[y as usize * c.w..(y as usize + 1) * c.w] }
    };
    let relief = |p: &[f32; 5], x: f32, y: f32| p[3] * 1.0 + tiles.sample(x / n, y / n, lod)[3] * mix(0.17, 0.0, p[4]);
    let mut out = Vec::with_capacity(c.w * c.h);
    for y in 0..c.h {
        let (up, here, down) = (row(y as isize - 1), row(y as isize), row(y as isize + 1));
        for x in 0..c.w {
            let (ux, uy) = ((x as f32 + 0.5) / c.scale, ((y + c.y0) as f32 + 0.5) / c.scale);
            let step = 1.0 / c.scale;
            let (l, r) = (x.saturating_sub(1), (x + 1).min(c.w - 1));
            let dx = relief(&here[r], ux + step, uy) - relief(&here[l], ux - step, uy);
            let dy = relief(&down[x], ux, uy + step) - relief(&up[x], ux, uy - step);
            let slope = (dx * 0.55 + dy * 0.84) * -1.0;
            let light = (slope * 0.54).clamp(-0.22, 0.26) * (1.0 - settle);
            let a = if settle > 0.0 { art(ux, uy) } else { [0.0; 3] };
            let mut rgb = [0f32; 3];
            for k in 0..3 {
                let lit = here[x][k] * (1.0 + light) + light.max(0.0) * 0.10;
                rgb[k] = mix(lit, a[k], settle).clamp(0.0, 1.0);
            }
            out.push(rgb);
        }
    }
    out
}
