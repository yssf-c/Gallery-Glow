//! The first half hour: how the canvas is toned, and the drawing that finds the picture.
use crate::brush::*;
use crate::paint::*;
use crate::picture::*;
use serde::Deserialize;

/// One way of covering the canvas with thin paint before anything is painted.
#[derive(Deserialize, Clone)]
pub struct Coat {
    /// Left out for a rag, which lifts the paint off again.
    #[serde(default)]
    color: Option<String>,
    /// Direction of the arm in degrees, and how much it varies.
    angle: f32,
    #[serde(default)]
    spread: f32,
    hw: f32,
    long: f32,
    /// Distance between rows compared with the width of the brush.
    #[serde(default = "one")]
    gap: f32,
    /// Share of the strokes that are really made.
    #[serde(default = "one")]
    cover: f32,
    opacity: f32,
    #[serde(default = "full")]
    load: f32,
    #[serde(default = "drying")]
    dry: f32,
    /// How far strokes bend, compared with their length.
    #[serde(default)]
    bow: f32,
    #[serde(default = "soft")]
    soft: f32,
    /// Every stroke points away from here, in shares of the frame.
    #[serde(default)]
    from: Option<[f32; 2]>,
    /// Only where the picture is among the lightest, or darkest, share of itself.
    #[serde(default)]
    lights: Option<f32>,
    #[serde(default)]
    darks: Option<f32>,
}

fn full() -> f32 { 0.8 }
fn drying() -> f32 { 0.35 }
fn soft() -> f32 { 0.2 }

/// A line of the underdrawing. The points are rough; the line between them follows the picture.
#[derive(Deserialize, Clone)]
pub struct Line {
    at: Vec<[f32; 2]>,
    /// Pressure.
    #[serde(default = "one")]
    weight: f32,
    /// Drawn once more, not quite in the same place.
    #[serde(default)]
    again: bool,
    /// Follows the points and not the picture.
    #[serde(default)]
    free: bool,
}

impl Line { pub fn points(&self) -> &[[f32; 2]] { &self.at } }

/// How clearly each pixel lies on a contour, judged against its surroundings.
pub fn edges(p: &Picture) -> Vec<f32> {
    let mut out = vec![0f32; W * H];
    for sigma in [1.4, 3.0] {
        let b = p.blur(sigma);
        for y in 2..H - 2 { for x in 2..W - 2 {
            let i = y * W + x;
            out[i] += (difference(b.px[i - 2], b.px[i + 2]) + difference(b.px[i - 2 * W], b.px[i + 2 * W])).sqrt();
        } }
    }
    let near = blur(&out.iter().map(|v| [*v]).collect::<Vec<_>>(), W, H, 22.0);
    out.iter().zip(near).map(|(v, n)| v / (v + 1.4 * n[0] + 0.02)).collect()
}

/// The clearest way along the picture's own contours from point to point, in pixels.
fn follow(edges: &[f32], points: &[[f32; 2]]) -> Vec<[f32; 2]> {
    let mut path = vec![points[0]];
    for w in points.windows(2) {
        let (a, b) = (w[0], w[1]);
        let d = [b[0] - a[0], b[1] - a[1]];
        let len = (d[0] * d[0] + d[1] * d[1]).sqrt();
        let reach = (len * 0.22).clamp(7.0, 20.0);
        let (x0, y0) = ((a[0].min(b[0]) - reach).floor(), (a[1].min(b[1]) - reach).floor());
        let (nx, ny) = ((a[0].max(b[0]) + reach - x0) as usize + 2, (a[1].max(b[1]) + reach - y0) as usize + 2);
        let at = |n: usize| [(n % nx) as f32 + x0, (n / nx) as f32 + y0];
        let price = |n: usize| -> Option<f32> {
            let p = at(n);
            let t = (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (len * len).max(1.0)).clamp(0.0, 1.0);
            let off = ((p[0] - a[0] - t * d[0]).powi(2) + (p[1] - a[1] - t * d[1]).powi(2)).sqrt() / reach;
            if off > 1.0 { return None; }
            let on = p[0] >= 0.0 && p[1] >= 0.0 && p[0] < W as f32 && p[1] < H as f32;
            let edge = if on { edges[p[1] as usize * W + p[0] as usize] } else { 0.0 };
            Some(0.05 + (1.0 - edge).powi(3) + 0.35 * off * off)
        };
        let index = |p: [f32; 2]| ((p[1] - y0).round() as usize).min(ny - 1) * nx + ((p[0] - x0).round() as usize).min(nx - 1);
        let (from, to) = (index(a), index(b));
        let mut cost = vec![f32::MAX; nx * ny];
        let mut came = vec![usize::MAX; nx * ny];
        let mut heap = std::collections::BinaryHeap::from([(std::cmp::Reverse(0u64), from)]);
        cost[from] = 0.0;
        while let Some((std::cmp::Reverse(c), n)) = heap.pop() {
            if n == to { break; }
            if c as f32 / 1e4 > cost[n] + 1e-3 { continue; }
            let (x, y) = (n % nx, n / nx);
            for (i, j) in [(0, 1), (2, 1), (1, 0), (1, 2), (0, 0), (2, 0), (0, 2), (2, 2)] {
                let (u, v) = (x + i, y + j);
                if u == 0 || v == 0 || u > nx || v > ny { continue; }
                let m = (v - 1) * nx + u - 1;
                let Some(p) = price(m) else { continue };
                let next = cost[n] + p * if i != 1 && j != 1 { 1.414 } else { 1.0 };
                if next < cost[m] { cost[m] = next; came[m] = n; heap.push((std::cmp::Reverse((next * 1e4) as u64), m)); }
            }
        }
        let mut part = vec![];
        let mut n = to;
        while came[n] != usize::MAX { part.push(at(n)); n = came[n]; }
        part.reverse();
        if part.is_empty() { part.push(b); }
        path.extend(part);
    }
    path
}

/// The same path with even steps, and the tremble of single pixels taken out.
fn ease(path: &[[f32; 2]], step: f32, sigma: f32) -> Vec<[f32; 2]> {
    let mut even = vec![path[0]];
    let mut rest = 0.0;
    for w in path.windows(2) {
        let len = ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt();
        let mut t = step - rest;
        while t <= len { even.push([mix(w[0][0], w[1][0], t / len), mix(w[0][1], w[1][1], t / len)]); t += step; }
        rest = (rest + len) % step;
    }
    even.push(*path.last().unwrap());
    let r = (sigma * 2.5).ceil() as isize;
    (0..even.len() as isize).map(|i| {
        // Near an end the window shrinks, so the end stays where it is.
        let r = r.min(i).min(even.len() as isize - 1 - i);
        let (mut sum, mut n) = ([0f32; 2], 0.0);
        for j in -r..=r { let k = (-(j as f32 / sigma).powi(2) / 2.0).exp(); let p = even[(i + j) as usize]; sum[0] += p[0] * k; sum[1] += p[1] * k; n += k; }
        [sum[0] / n, sum[1] / n]
    }).collect()
}

/// How far a single stroke through these points strays from them.
fn strays(path: &[[f32; 2]]) -> f32 {
    let p = curve(path);
    (0..=12).map(|i| {
        let q = bezier(&p, i as f32 / 12.0);
        path.iter().map(|a| (a[0] - q[0]).powi(2) + (a[1] - q[1]).powi(2)).fold(f32::MAX, f32::min)
    }).fold(0.0, f32::max).sqrt()
}

impl Studio {
    pub(crate) fn coat(&mut self, coat: &Coat, reference: &Picture, stage: u8) {
        self.chapter(stage, "");
        let rag = coat.color.is_none();
        let color = coat.color.as_deref().map(hex).unwrap_or(PRIMED);
        let soft = reference.blur(if coat.hw > 60.0 { 26.0 } else { 9.0 });
        let light: Vec<f32> = soft.px.iter().map(|p| luma(*p)).collect();
        let mut sorted: Vec<f32> = light.iter().step_by(13).copied().collect();
        sorted.sort_by(f32::total_cmp);
        let limit = |share: f32| sorted[((sorted.len() - 1) as f32 * share) as usize];
        let (above, below) = (coat.lights.map(|s| limit(1.0 - s)), coat.darks.map(limit));
        let wanted = |p: [f32; 2]| match place(p) {
            Some(i) => above.is_none_or(|v| light[i] >= v) && below.is_none_or(|v| light[i] <= v),
            None => above.is_none() && below.is_none(),
        };
        let a = coat.angle.to_radians();
        let (along, across) = ([a.cos(), a.sin()], [-a.sin(), a.cos()]);
        let half = ((UNITS / 2.0).powi(2) + 1080f32.powi(2)).sqrt() + coat.hw;
        let (row, stride) = (coat.hw * 1.7 * coat.gap, coat.long * 0.78);
        let (rows, columns) = ((2.0 * half / row) as i32, (2.0 * half / stride) as i32 + 1);
        let mut paint = 0.0;
        for r in 0..=rows {
            for c in 0..=columns {
                // Back and forth, as an arm does.
                let c = if r % 2 == 0 { c } else { columns - c };
                let shift = self.rng.between(-0.3, 0.3) + if r % 2 == 0 { 0.0 } else { 0.5 };
                let (s, t) = ((c as f32 + shift) * stride - half, (r as f32 + self.rng.between(-0.22, 0.22)) * row - half);
                let at = [UNITS / 2.0 + along[0] * s + across[0] * t, 1080.0 + along[1] * s + across[1] * t];
                let (skip, lean, length, bow) = (self.rng.next(), self.rng.between(-coat.spread, coat.spread), self.rng.between(0.7, 1.2), self.rng.between(-1.0, 1.0));
                if skip > coat.cover { continue; }
                let mut angle = a + lean.to_radians();
                if let Some(o) = coat.from { angle = (at[1] - o[1] * 2160.0).atan2(at[0] - o[0] * UNITS) + lean.to_radians(); }
                let mut reach = coat.long * length / 2.0;
                if above.is_some() || below.is_some() {
                    // Stops where the light or the shade does.
                    if !wanted(at) { continue; }
                    let run = |sign: f32| { let mut d = 0.0; while d < reach && wanted([at[0] + angle.cos() * sign * d, at[1] + angle.sin() * sign * d]) { d += 12.0; } d };
                    reach = reach.min(run(1.0).min(run(-1.0)) + coat.hw * 0.4);
                    if reach < coat.hw * 0.9 { continue; }
                }
                if at[0] < -reach || at[1] < -reach || at[0] > UNITS + reach || at[1] > 2160.0 + reach { continue; }
                let sign = if (r % 2 == 0) == (coat.from.is_none()) { 1.0 } else { -1.0 };
                let (dx, dy) = (angle.cos() * reach * sign, angle.sin() * reach * sign);
                let b = bow * coat.bow * reach;
                let path = [[at[0] - dx, at[1] - dy], [at[0] - dx * 0.33 - angle.sin() * b, at[1] - dy * 0.33 + angle.cos() * b], [at[0] + dx * 0.33 - angle.sin() * b, at[1] + dy * 0.33 + angle.cos() * b], [at[0] + dx, at[1] + dy]];
                let shade = if rag { 0.0 } else { self.rng.between(-0.02, 0.02) };
                let mine = color.map(|v| v + shade);
                // The cloth is dipped again every so often.
                paint = if paint <= 0.05 { 1.0 } else { paint - 0.16 };
                let k = Stroke {
                    p: curve(&path), hw: coat.hw * self.rng.between(0.85, 1.15), taper: [self.rng.between(0.8, 1.0), self.rng.between(0.65, 0.95)],
                    c0: mine, c1: mine.map(|v| v + if rag { 0.0 } else { 0.015 }), opacity: coat.opacity,
                    load: (coat.load * (0.9 + 0.16 * paint)).min(1.0), dry: coat.dry * self.rng.between(0.6, 1.4), truth: 0.0, seed: (self.rng.next() * 256.0) as u8,
                    soft: coat.soft, relief: if rag { 0.0 } else { 0.08 }, wait: 0.35, work: 0.5 + reach / 700.0,
                };
                self.sink(k);
            }
        }
    }

    /// Draws one contour: long strokes of the arm, broken where the form turns,
    /// each pressed and let go, and some of them searched for a second time.
    pub(crate) fn line(&mut self, line: &Line, points: &[[f32; 2]], edges: &[f32], faint: f32) {
        let pixels: Vec<[f32; 2]> = points.iter().map(|p| [p[0] * Z, p[1] * Z]).collect();
        let path = if line.free { spline(&pixels) } else { follow(edges, &pixels) };
        let path: Vec<[f32; 2]> = ease(&path, 2.0, if line.free { 1.0 } else { 3.2 }).into_iter().map(|p| [p[0] / Z, p[1] / Z]).collect();
        if path.len() < 6 { return; }
        for pass in 0..if line.again { 2 } else { 1 } {
            // The second time only part of it, where the first line was not convincing.
            let (from, to) = if pass == 0 { (0, path.len()) } else {
                let share = self.rng.between(0.45, 0.8);
                let begin = self.rng.between(0.0, 1.0 - share);
                ((begin * path.len() as f32) as usize, ((begin + share) * path.len() as f32) as usize)
            };
            let side = if self.rng.next() < 0.5 { 1.0 } else { -1.0 } * if pass == 0 { self.rng.between(0.0, 2.0) } else { self.rng.between(6.0, 11.0) };
            let drift = self.rng.between(-0.012, 0.012);
            let mut start = from;
            let mut first = true;
            while start + 5 < to {
                // As far as one movement of the arm can follow.
                let most = (self.rng.between(700.0, 1300.0) * Z / 2.0) as usize;
                let mut end = (start + 6).min(to);
                while end < to && end - start < most && strays(&path[start..(end + 4).min(to)]) < 6.5 { end = (end + 4).min(to); }
                let piece = &path[start..end];
                let (a, b) = (piece[0], piece[piece.len() - 1]);
                let n = { let d = [b[0] - a[0], b[1] - a[1]]; let l = (d[0] * d[0] + d[1] * d[1]).sqrt().max(1.0); [-d[1] / l, d[0] / l] };
                let mut q: Vec<[f32; 2]> = piece.iter().enumerate().map(|(i, p)| { let off = side + drift * i as f32 * 4.0; [p[0] + n[0] * off, p[1] + n[1] * off] }).collect();
                // A line runs a little past the place where it meets the next.
                let long = piece.len() as f32 * 4.0;
                let ahead = |p: [f32; 2], o: [f32; 2], d: f32| { let v = [p[0] - o[0], p[1] - o[1]]; let l = (v[0] * v[0] + v[1] * v[1]).sqrt().max(1.0); [p[0] + v[0] / l * d, p[1] + v[1] / l * d] };
                let over = (long * 0.06).min(16.0);
                let near = (q.len() - 1).min(4);
                q.insert(0, ahead(q[0], q[near], over * self.rng.between(0.2, 1.0)));
                q.push(ahead(q[q.len() - 1], q[q.len() - 1 - near], over * self.rng.between(0.3, 1.4)));
                let c = self.line.map(|v| v + 0.045 * (self.rng.next() - 0.5));
                let press = line.weight * faint * if pass == 0 { 1.0 } else { 0.72 };
                let k = Stroke {
                    p: curve(&q), hw: 6.2 * press.powf(0.8) * self.rng.between(0.88, 1.14), taper: [self.rng.between(0.45, 0.95), self.rng.between(0.18, 0.5)],
                    c0: c, c1: c.map(|v| v + 0.04), opacity: (0.62 + 0.16 * press).min(0.86) * if pass == 0 { 1.0 } else { 0.8 }, load: (0.62 + 0.14 * press).min(0.95) * self.rng.between(0.92, 1.05), dry: self.rng.between(0.2, 0.6),
                    truth: 0.0, seed: (self.rng.next() * 256.0) as u8, soft: 0.2, relief: 0.1, wait: if first { 1.8 } else { 0.35 }, work: 0.5 + long / 420.0,
                };
                self.sink(k);
                first = false;
                if end >= to { break; }
                start = end - 1;
            }
        }
    }
}

/// A smooth curve through a few points, for lines the picture itself does not show.
fn spline(p: &[[f32; 2]]) -> Vec<[f32; 2]> {
    let at = |i: isize| p[i.clamp(0, p.len() as isize - 1) as usize];
    let mut out = vec![];
    for i in 0..p.len() as isize - 1 {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        for n in 0..24 {
            let t = n as f32 / 24.0;
            out.push(std::array::from_fn(|k| 0.5 * (2.0 * b[k] + (c[k] - a[k]) * t + (2.0 * a[k] - 5.0 * b[k] + 4.0 * c[k] - d[k]) * t * t + (3.0 * b[k] - a[k] - 3.0 * c[k] + d[k]) * t * t * t)));
        }
    }
    out.push(*p.last().unwrap());
    out
}
