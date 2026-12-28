//! Images, blurs, the direction the forms run in, and which passage a pixel belongs to.
use rayon::prelude::*;
use std::collections::BinaryHeap;

#[derive(Clone)]
pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub px: Vec<[f32; 3]>,
}

impl Picture {
    pub fn open(path: &std::path::Path) -> Picture {
        let image = image::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())).to_rgb8();
        Picture {
            w: image.width() as usize,
            h: image.height() as usize,
            px: image.pixels().map(|p| [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0]).collect(),
        }
    }

    pub fn save(&self, path: &std::path::Path) {
        let bytes: Vec<u8> = self.px.iter().flat_map(|p| p.map(|c| (c.clamp(0.0, 1.0) * 255.0).round() as u8)).collect();
        let buffer = image::RgbImage::from_raw(self.w as u32, self.h as u32, bytes).unwrap();
        if path.extension().is_some_and(|e| e == "jpg") {
            let file = std::io::BufWriter::new(std::fs::File::create(path).unwrap());
            image::codecs::jpeg::JpegEncoder::new_with_quality(file, 92).encode_image(&buffer).unwrap();
        } else {
            buffer.save(path).unwrap();
        }
    }

    #[inline]
    pub fn bilinear(&self, x: f32, y: f32) -> [f32; 3] {
        let (x, y) = ((x - 0.5).clamp(0.0, self.w as f32 - 1.001), (y - 0.5).clamp(0.0, self.h as f32 - 1.001));
        let (i, j) = (x as usize, y as usize);
        let (tx, ty) = (x - i as f32, y - j as f32);
        let (a, b, c, d) = (self.px[j * self.w + i], self.px[j * self.w + i + 1], self.px[(j + 1) * self.w + i], self.px[(j + 1) * self.w + i + 1]);
        std::array::from_fn(|k| (a[k] * (1.0 - tx) + b[k] * tx) * (1.0 - ty) + (c[k] * (1.0 - tx) + d[k] * tx) * ty)
    }

    /// The largest centered 16:9 part, which is what the television shows.
    pub fn frame(w: usize, h: usize) -> [f32; 4] {
        let (w, h) = (w as f32, h as f32);
        if w / h > 16.0 / 9.0 {
            let fw = h * 16.0 / 9.0;
            [(w - fw) / 2.0, 0.0, fw, h]
        } else {
            let fh = w * 9.0 / 16.0;
            [0.0, (h - fh) / 2.0, w, fh]
        }
    }

    /// Box-filtered resample of a part of the picture.
    pub fn resample(&self, part: [f32; 4], w: usize, h: usize) -> Picture {
        let (sx, sy) = (part[2] / w as f32, part[3] / h as f32);
        let px = (0..h).into_par_iter().flat_map_iter(|y| {
            (0..w).map(move |x| {
                let (cx, cy) = (part[0] + (x as f32 + 0.5) * sx, part[1] + (y as f32 + 0.5) * sy);
                if sx <= 1.2 { return self.bilinear(cx, cy); }
                let n = sx.ceil() as i32;
                let mut sum = [0f32; 3];
                for j in 0..n {
                    for i in 0..n {
                        let c = self.bilinear(cx + ((i as f32 + 0.5) / n as f32 - 0.5) * sx, cy + ((j as f32 + 0.5) / n as f32 - 0.5) * sy);
                        for k in 0..3 { sum[k] += c[k]; }
                    }
                }
                sum.map(|c| c / (n * n) as f32)
            })
        }).collect();
        Picture { w, h, px }
    }

    pub fn blur(&self, sigma: f32) -> Picture {
        Picture { w: self.w, h: self.h, px: blur(&self.px, self.w, self.h, sigma) }
    }
}

pub fn blur<const N: usize>(px: &[[f32; N]], w: usize, h: usize, sigma: f32) -> Vec<[f32; N]> {
    if sigma < 0.3 { return px.to_vec(); }
    // Three box passes are indistinguishable from a Gaussian here and cost the same at any size.
    let radius = ((12.0 * sigma * sigma / 3.0 + 1.0).sqrt() / 2.0 - 0.5).max(0.5);
    let mut rows = px.to_vec();
    let line = |line: &mut [[f32; N]], scratch: &mut Vec<[f32; N]>| {
        let n = line.len();
        let whole = radius.floor() as isize;
        let part = radius - whole as f32;
        let norm = 1.0 / (2.0 * radius + 1.0);
        for _ in 0..3 {
            scratch.clear();
            scratch.extend_from_slice(line);
            let at = |i: isize| scratch[i.clamp(0, n as isize - 1) as usize];
            let mut sum = [0f32; N];
            for i in -whole..=whole { let p = at(i); for k in 0..N { sum[k] += p[k]; } }
            for i in 0..n as isize {
                let (a, b) = (at(i - whole - 1), at(i + whole + 1));
                for k in 0..N { line[i as usize][k] = (sum[k] + part * (a[k] + b[k])) * norm; }
                let out = at(i - whole);
                for k in 0..N { sum[k] += b[k] - out[k]; }
            }
        }
    };
    rows.par_chunks_mut(w).for_each_init(Vec::new, |s, r| line(r, s));
    let mut columns = vec![[0f32; N]; w * h];
    columns.par_chunks_mut(h).enumerate().for_each_init(Vec::new, |s, (x, column)| {
        for y in 0..h { column[y] = rows[y * w + x]; }
        line(column, s);
    });
    rows.par_chunks_mut(w).enumerate().for_each(|(y, row)| for x in 0..w { row[x] = columns[x * h + y]; });
    rows
}

pub fn luma(c: [f32; 3]) -> f32 { 0.30 * c[0] + 0.59 * c[1] + 0.11 * c[2] }

/// Perceptually weighted squared difference.
#[inline]
pub fn difference(a: [f32; 3], b: [f32; 3]) -> f32 {
    let d = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let l = luma(d);
    2.2 * l * l + 0.35 * (d[0] - l).powi(2) + 0.12 * (d[1] - l).powi(2) + 0.25 * (d[2] - l).powi(2)
}

/// Structure tensor `[xx, xy, yy]` smoothed at `spread`: the direction things run in.
pub fn tensor(p: &Picture, fine: f32, spread: f32) -> Vec<[f32; 3]> {
    let b = p.blur(fine);
    let (w, h) = (p.w, p.h);
    let raw: Vec<[f32; 3]> = (0..w * h).into_par_iter().map(|i| {
        let (x, y) = (i % w, i / w);
        let (l, r) = (b.px[y * w + x.saturating_sub(1)], b.px[y * w + (x + 1).min(w - 1)]);
        let (u, d) = (b.px[y.saturating_sub(1) * w + x], b.px[(y + 1).min(h - 1) * w + x]);
        let mut t = [0f32; 3];
        for k in 0..3 {
            let (gx, gy) = (r[k] - l[k], d[k] - u[k]);
            t[0] += gx * gx; t[1] += gx * gy; t[2] += gy * gy;
        }
        t
    }).collect();
    blur(&raw, w, h, spread)
}

/// Unit direction along the forms and how strongly the picture insists on it.
#[inline]
pub fn along(t: [f32; 3]) -> ([f32; 2], f32) {
    let angle = 0.5 * (2.0 * t[1]).atan2(t[0] - t[2]) + std::f32::consts::FRAC_PI_2;
    let spread = ((t[0] - t[2]).powi(2) + 4.0 * t[1] * t[1]).sqrt();
    ([angle.cos(), angle.sin()], spread)
}

pub fn inside(polygon: &[[f32; 2]], x: f32, y: f32) -> bool {
    let mut hit = false;
    let mut j = polygon.len() - 1;
    for i in 0..polygon.len() {
        let (a, b) = (polygon[i], polygon[j]);
        if (a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] { hit = !hit; }
        j = i;
    }
    hit
}

/// Moves hand-drawn borders onto the nearest real edges: labels grow out of the
/// middle of each region and meet where crossing is most expensive.
pub fn settle_borders(p: &Picture, labels: &[u8], reach: usize) -> Vec<u8> {
    let (w, h) = (p.w, p.h);
    let smooth = p.blur(0.8);
    let border = |i: usize| {
        let (x, y) = (i % w, i / w);
        (x + 1 < w && labels[i] != labels[i + 1]) || (y + 1 < h && labels[i] != labels[i + w])
    };
    let mut near = vec![false; w * h];
    let mark: Vec<[f32; 1]> = (0..w * h).map(|i| [if border(i) { 1.0 } else { 0.0 }]).collect();
    let spread = blur(&mark, w, h, reach as f32 / 2.0);
    for i in 0..w * h { near[i] = spread[i][0] > 0.25 / reach as f32; }
    let mut out: Vec<u8> = (0..w * h).map(|i| if near[i] { 255 } else { labels[i] }).collect();
    let mut cost = vec![f32::MAX; w * h];
    let mut heap = BinaryHeap::new();
    for i in 0..w * h {
        if out[i] != 255 { cost[i] = 0.0; heap.push((std::cmp::Reverse(0u64), i)); }
    }
    while let Some((std::cmp::Reverse(c), i)) = heap.pop() {
        let c = c as f32 / 1e6;
        if c > cost[i] + 1e-5 { continue; }
        let (x, y) = (i % w, i / w);
        let mut visit = |j: usize| {
            if !near[j] { return; }
            let next = c + 0.002 + difference(smooth.px[i], smooth.px[j]).sqrt();
            if next < cost[j] - 1e-6 { cost[j] = next; out[j] = out[i]; heap.push((std::cmp::Reverse((next * 1e6) as u64), j)); }
        };
        if x > 0 { visit(i - 1); }
        if x + 1 < w { visit(i + 1); }
        if y > 0 { visit(i - w); }
        if y + 1 < h { visit(i + w); }
    }
    for i in 0..w * h { if out[i] == 255 { out[i] = labels[i]; } }
    out
}

/// Fills masked pixels from their surroundings, coarse to fine.
pub fn paint_out(p: &Picture, mask: &[bool]) -> Picture {
    fn fill(w: usize, h: usize, px: Vec<[f32; 4]>) -> Vec<[f32; 4]> {
        if w <= 2 || h <= 2 || px.iter().all(|p| p[3] > 0.999) {
            return px.into_iter().map(|p| if p[3] > 0.0 { [p[0] / p[3], p[1] / p[3], p[2] / p[3], 1.0] } else { [0.5, 0.5, 0.5, 1.0] }).collect();
        }
        let (hw, hh) = (w.div_ceil(2), h.div_ceil(2));
        let mut half = vec![[0f32; 4]; hw * hh];
        for y in 0..h { for x in 0..w { let d = &mut half[(y / 2) * hw + x / 2]; for k in 0..4 { d[k] += px[y * w + x][k]; } } }
        for d in half.iter_mut() { if d[3] > 1.0 { let n = d[3]; for k in 0..4 { d[k] /= n; } } }
        let below = fill(hw, hh, half);
        let mut out = px;
        for y in 0..h { for x in 0..w {
            let p = &mut out[y * w + x];
            if p[3] >= 0.999 { continue; }
            let (fx, fy) = ((x as f32 - 0.5) / 2.0, (y as f32 - 0.5) / 2.0);
            let (x0, y0) = (fx.max(0.0) as usize, fy.max(0.0) as usize);
            let (tx, ty) = ((fx - x0 as f32).clamp(0.0, 1.0), (fy - y0 as f32).clamp(0.0, 1.0));
            let (x1, y1) = ((x0 + 1).min(hw - 1), (y0 + 1).min(hh - 1));
            let missing = 1.0 - p[3];
            for k in 0..3 {
                let v = (below[y0 * hw + x0][k] * (1.0 - tx) + below[y0 * hw + x1][k] * tx) * (1.0 - ty) + (below[y1 * hw + x0][k] * (1.0 - tx) + below[y1 * hw + x1][k] * tx) * ty;
                p[k] += v * missing;
            }
            p[3] = 1.0;
        } }
        out
    }
    let start = p.px.iter().zip(mask).map(|(c, m)| if *m { [0.0; 4] } else { [c[0], c[1], c[2], 1.0] }).collect();
    Picture { w: p.w, h: p.h, px: fill(p.w, p.h, start).into_iter().map(|p| [p[0], p[1], p[2]]).collect() }
}

/// Fills in from the same region only, so a horizon stays sharp behind a figure.
pub fn paint_behind(p: &Picture, mask: &[bool], region: &[u8]) -> Picture {
    let mut out = p.clone();
    let mut names: Vec<u8> = (0..mask.len()).filter(|i| mask[*i]).map(|i| region[i]).collect();
    names.sort_unstable();
    names.dedup();
    for name in names {
        let missing: Vec<bool> = mask.iter().zip(region).map(|(m, r)| *m || *r != name).collect();
        // A region that is covered completely has nothing of its own to continue.
        let filled = if missing.iter().all(|m| *m) { paint_out(p, mask) } else { paint_out(p, &missing) };
        for i in 0..mask.len() { if mask[i] && region[i] == name { out.px[i] = filled.px[i]; } }
    }
    out
}

/// As `paint_behind`, with the texture of the place carried on as well, so that brushwork
/// behind a figure looks like the brushwork next to it.
pub fn continue_behind(p: &Picture, mask: &[bool], region: &[u8]) -> Picture {
    let (w, h) = (p.w as isize, p.h as isize);
    let smooth = paint_behind(p, mask, region);
    let broad = smooth.blur(16.0);
    let mut out = smooth.clone();
    let near = grow(mask, p.w, p.h, 12.0);
    const PATCH: (isize, isize) = (104, 56);
    for by in (0..h).step_by(PATCH.1 as usize) { for bx in (0..w).step_by(PATCH.0 as usize) {
        let inside: Vec<(isize, isize)> = (by..(by + PATCH.1).min(h)).flat_map(|y| (bx..(bx + PATCH.0).min(w)).map(move |x| (x, y)))
            .filter(|(x, y)| mask[(y * w + x) as usize]).collect();
        if inside.is_empty() { continue; }
        let source = |x: isize, y: isize, (a, b): (isize, isize)| {
            let (u, v) = (x + a, y + b);
            if u < 0 || v < 0 || u >= w || v >= h { return None; }
            let j = (v * w + u) as usize;
            (!near[j] && region[j] == region[(y * w + x) as usize]).then_some(j)
        };
        // A whole patch borrows from one place, mostly from the side. Were every point to
        // look for its own, the nearest strip would repeat like a fence.
        let turn = ((bx * 7919 + by * 104_729) % 97) as f32 / 97.0;
        let mut best = (0usize, (0isize, 0isize));
        'search: for n in 0..34 { for sign in if turn < 0.5 { [1, -1] } else { [-1, 1] } { for dy in [0isize, 11, -11, 27, -27] {
            let shift = (sign * (52 + (turn * 71.0) as isize + n * 43), dy);
            let found = inside.iter().step_by(23).filter(|(x, y)| source(*x, *y, shift).is_some()).count() * 23;
            if found > best.0 { best = (found, shift); }
            if found * 10 >= inside.len() * 9 { break 'search; }
        } } }
        for (x, y) in &inside {
            let i = (y * w + x) as usize;
            // Brushwork only, never the things that happen to be there.
            if let Some(j) = source(*x, *y, best.1) { for k in 0..3 {
                out.px[i][k] = (smooth.px[i][k] + (p.px[j][k] - broad.px[j][k]).clamp(-0.07, 0.07)).clamp(0.0, 1.0);
            } }
        }
    } }
    out
}

pub fn grow(mask: &[bool], w: usize, h: usize, radius: f32) -> Vec<bool> {
    let r = radius.ceil() as isize;
    let mut out = mask.to_vec();
    for y in 0..h as isize { for x in 0..w as isize {
        if !mask[(y * w as isize + x) as usize] { continue; }
        // Only the rim can add anything.
        let rim = [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|(a, b)| {
            let (i, j) = (x + a, y + b);
            i >= 0 && j >= 0 && i < w as isize && j < h as isize && !mask[(j * w as isize + i) as usize]
        });
        if !rim { continue; }
        for j in -r..=r { for i in -r..=r {
            if (i * i + j * j) as f32 > radius * radius { continue; }
            let (a, b) = (x + i, y + j);
            if a >= 0 && b >= 0 && a < w as isize && b < h as isize { out[(b * w as isize + a) as usize] = true; }
        } }
    } }
    out
}

/// Closes gaps that are surrounded completely.
pub fn fill_holes(mut mask: Vec<bool>, w: usize, h: usize) -> Vec<bool> {
    let mut outside = vec![false; w * h];
    let mut next: Vec<usize> = (0..w * h).filter(|i| (i % w == 0 || i % w == w - 1 || *i < w || *i >= w * (h - 1)) && !mask[*i]).collect();
    while let Some(i) = next.pop() {
        if outside[i] || mask[i] { continue; }
        outside[i] = true;
        if i % w > 0 { next.push(i - 1); }
        if i % w < w - 1 { next.push(i + 1); }
        if i >= w { next.push(i - w); }
        if i + w < w * h { next.push(i + w); }
    }
    for (m, o) in mask.iter_mut().zip(outside) { *m |= !o; }
    mask
}
