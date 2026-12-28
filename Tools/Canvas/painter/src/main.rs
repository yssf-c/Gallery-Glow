mod begin;
mod brush;
mod format;
mod paint;
mod picture;

use brush::*;
use picture::Picture;
use rayon::prelude::*;
use std::path::{Path, PathBuf};

fn usage() -> ! {
    eprintln!("painter brush <Brush.bin>
painter paint <plan.json> <artworks folder> <Brush.bin> <out.strokes> <recipes.json>
painter sketch <plan.json> <artworks folder> <Brush.bin> <out.strokes> <recipes.json>
painter areas <plan.json> <artworks folder> <out.png>
painter info <file.strokes>
painter render <file.strokes> <artwork.jpg> <Brush.bin> <out folder> <width> <percent,percent,...> [x,y,size ...]
painter card <file.strokes> <artwork.jpg> <Brush.bin> <out.jpg>
painter reel <file.strokes> <artwork.jpg> <Brush.bin> <out folder> <width> <frames>
painter pace <file.strokes> <artwork.jpg> <Brush.bin> <hours>");
    std::process::exit(2)
}

/// Finished progress for every stroke, 0 to 1 of the whole session.
fn clock(film: &format::Film) -> Vec<(f64, f64)> {
    let mut now = 0f64;
    film.strokes.iter().map(|s| {
        now += s.wait as f64 / format::TICKS;
        let start = now;
        now += s.work as f64 / format::TICKS;
        (start * film.settle as f64, now * film.settle as f64)
    }).collect()
}

/// CIE L*a*b*, in which a distance of about 2 is just visible.
fn lab(c: [f32; 3]) -> [f32; 3] {
    let v = c.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) });
    let f = |t: f32| if t > 0.008856 { t.cbrt() } else { 7.787 * t + 16.0 / 116.0 };
    let (x, y, z) = (f((0.4124 * v[0] + 0.3576 * v[1] + 0.1805 * v[2]) / 0.9505), f(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]), f((0.0193 * v[0] + 0.1192 * v[1] + 0.9505 * v[2]) / 1.089));
    [116.0 * y - 16.0, 500.0 * (x - y), 200.0 * (y - z)]
}

struct Easel { bands: Vec<Canvas>, tiles: Tiles, art: Picture, w: usize, h: usize, done: usize, part: f32 }

impl Easel {
    fn new(film: &format::Film, artwork: &Path, tiles: Tiles, w: usize) -> Self {
        let h = w * 9 / 16;
        let source = Picture::open(artwork);
        let f = film.frame;
        let art = source.resample([f[0] * source.w as f32, f[1] * source.h as f32, f[2] * source.w as f32, f[3] * source.h as f32], w, h);
        let rows = h.div_ceil(48);
        let bands = (0..48).filter(|i| i * rows < h).map(|i| Canvas::new(w, rows.min(h - i * rows), i * rows)).collect();
        Easel { bands, tiles, art, w, h, done: 0, part: 0.0 }
    }

    fn advance(&mut self, film: &format::Film, times: &[(f64, f64)], progress: f64) {
        let mut jobs = vec![];
        while self.done < times.len() && times[self.done].0 <= progress {
            let (a, b) = times[self.done];
            let to = if progress >= b { 1.1 } else { ((progress - a) / (b - a).max(1e-12)) as f32 };
            jobs.push((self.done, self.part, to));
            if progress >= b { self.done += 1; self.part = 0.0; } else { self.part = to; break; }
        }
        let (tiles, art) = (&self.tiles, &self.art);
        let z = self.w as f32 / UNITS;
        self.bands.par_iter_mut().for_each(|band| {
            let (top, bottom) = (band.y0 as f32 / z, (band.y0 + band.h) as f32 / z);
            for &(i, from, to) in &jobs {
                let k = &film.strokes[i];
                let low = k.p.iter().map(|p| p[1]).fold(f32::MAX, f32::min) - k.hw * 1.7;
                let high = k.p.iter().map(|p| p[1]).fold(f32::MIN, f32::max) + k.hw * 1.7;
                if high < top || low > bottom { continue; }
                band.draw(tiles, k, from, to, &|x, y| art.bilinear(x * z, y * z));
            }
        });
    }

    fn show(&self, film: &format::Film, progress: f64) -> Picture {
        let s = film.settle as f64;
        let settle = smoothstep(0.0, 1.0, ((progress - s) / (1.0 - s)) as f32);
        let (art, z) = (&self.art, self.w as f32 / UNITS);
        let edge: Vec<(Vec<[f32; 5]>, Vec<[f32; 5]>)> = self.bands.iter().map(|b| (b.px[..b.w].to_vec(), b.px[(b.h - 1) * b.w..].to_vec())).collect();
        let px = self.bands.par_iter().enumerate().flat_map_iter(|(i, b)| {
            composite(b, &self.tiles, settle, &|x, y| art.bilinear(x * z, y * z), (i > 0).then(|| &edge[i - 1].1[..]), edge.get(i + 1).map(|e| &e.0[..]))
        }).collect();
        Picture { w: self.w, h: self.h, px }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = |i: usize| PathBuf::from(args.get(i).unwrap_or_else(|| usage()));
    let load_plan = |path: PathBuf| -> paint::Plan { serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap_or_else(|e| panic!("{}: {e}", path.display())) };
    match args.first().map(String::as_str) {
        Some("brush") => std::fs::write(file(1), Tiles::generate()).unwrap(),
        Some("areas") => {
            let plan = load_plan(file(1));
            let source = Picture::open(&file(2).join(format!("{}.jpg", plan.image)));
            let frame = Picture::frame(source.w, source.h);
            let mut full = source.resample(frame, paint::W, paint::H);
            let (region, object, _) = paint::regions(&plan, &full, frame, source.w as f32);
            let tint = |n: u8| { let a = n as f32 * 2.4; [0.5 + 0.5 * a.cos(), 0.5 + 0.5 * (a + 2.1).cos(), 0.5 + 0.5 * (a + 4.2).cos()] };
            for i in 0..region.len() {
                let c = if object[i] != 255 { [1.0, 0.0, 0.6] } else { tint(region[i]) };
                for k in 0..3 { full.px[i][k] = mix(full.px[i][k], c[k], if object[i] != 255 { 0.6 } else { 0.35 }); }
            }
            full.save(&file(3));
        }
        Some("paint") | Some("sketch") => {
            let started = std::time::Instant::now();
            let plan = load_plan(file(1));
            let source = Picture::open(&file(2).join(format!("{}.jpg", plan.image)));
            let mut recipes: paint::Recipes = serde_json::from_str(&std::fs::read_to_string(file(5)).unwrap()).unwrap();
            recipes.sketch_only = args[0] == "sketch";
            let film = paint::paint(&plan, &recipes, &source, &std::fs::read(file(3)).unwrap());
            let bytes = format::encode(&film);
            std::fs::write(file(4), &bytes).unwrap();
            println!("{}: {} strokes, {} chapters, {} KB, {:.1} s", plan.id, film.strokes.len(), film.chapters.len(), bytes.len() / 1024, started.elapsed().as_secs_f32());
        }
        Some("info") => {
            let film = format::decode(&std::fs::read(file(1)).unwrap());
            let times = clock(&film);
            println!("{} frame {:?}, {} strokes", film.id, film.frame, film.strokes.len());
            for (i, c) in film.chapters.iter().enumerate() {
                let end = film.chapters.get(i + 1).map(|c| c.first as usize).unwrap_or(times.len());
                println!("{:5.1}%  kind {}  {:5} strokes  {}", times[c.first as usize].0 * 100.0, c.kind, end - c.first as usize, c.name);
            }
        }
        // What someone sees who looks up every two minutes.
        Some("pace") => {
            let film = format::decode(&std::fs::read(file(1)).unwrap());
            let times = clock(&film);
            let hours: f64 = args.get(4).unwrap_or_else(|| usage()).parse().unwrap();
            let mut easel = Easel::new(&film, &file(2), Tiles::from_bytes(&std::fs::read(file(3)).unwrap()), 960);
            let looks = (hours * 30.0).round() as usize;
            let look = |easel: &Easel, p: f64| -> Vec<[f32; 3]> { easel.show(&film, p).px.into_par_iter().map(lab).collect() };
            let mut last = look(&easel, 0.0);
            println!("minute,changed,mean,strokes,chapter");
            for i in 1..=looks {
                let p = i as f64 / looks as f64;
                easel.advance(&film, &times, p);
                let next = look(&easel, p);
                let d: Vec<f32> = last.par_iter().zip(&next).map(|(a, b)| (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f32>().sqrt()).collect();
                // Share of the picture that changed enough to notice from a sofa.
                let changed = d.iter().filter(|d| **d > 4.0).count() as f32 / d.len() as f32;
                let chapter = film.chapters.iter().rev().find(|c| (c.first as usize) < easel.done.max(1)).unwrap();
                println!("{},{:.5},{:.4},{},{} {}", i * 2, changed, d.iter().sum::<f32>() / d.len() as f32, easel.done, chapter.kind, chapter.name);
                last = next;
            }
        }
        // Bare canvas, first layers and finished painting in one small picture, for menus.
        Some("card") => {
            let film = format::decode(&std::fs::read(file(1)).unwrap());
            let times = clock(&film);
            let mut easel = Easel::new(&film, &file(2), Tiles::from_bytes(&std::fs::read(file(3)).unwrap()), 960);
            // The finished drawing, the finished first layer, and the painting itself: three
            // moments that look different at a glance, with no half-made figure between them.
            let begins = |test: &dyn Fn(u8) -> bool| film.chapters.iter().find(|c| test(c.kind)).map_or(0.0, |c| times[c.first as usize].0 - 1e-6);
            let views = [begins(&|k| k > 1), begins(&|k| k > 2), 1.0].map(|p| { easel.advance(&film, &times, p); easel.show(&film, p) });
            let mut card = views[0].clone();
            for i in 0..card.px.len() {
                let (x, y) = ((i % card.w) as f32 / card.w as f32, (i / card.w) as f32 / card.h as f32);
                let across = x + 0.10 * (y - 0.5);
                for (view, edge) in [(&views[1], 0.32), (&views[2], 0.62)] {
                    let at = (across - edge) * card.w as f32;
                    // A strip of bare canvas keeps them apart.
                    let (seam, t) = ((4.0 - at.abs()).clamp(0.0, 1.0), (at + 0.5).clamp(0.0, 1.0));
                    for k in 0..3 { card.px[i][k] = mix(mix(card.px[i][k], view.px[i][k], t), [0.905, 0.880, 0.825][k], seam); }
                }
            }
            card.save(&file(4));
        }
        Some("render") | Some("reel") => {
            let film = format::decode(&std::fs::read(file(1)).unwrap());
            let times = clock(&film);
            let w: usize = args.get(5).unwrap_or_else(|| usage()).parse().unwrap();
            let mut easel = Easel::new(&film, &file(2), Tiles::from_bytes(&std::fs::read(file(3)).unwrap()), w);
            let out = file(4);
            std::fs::create_dir_all(&out).unwrap();
            if args[0] == "reel" {
                let frames: usize = args[6].parse().unwrap();
                for i in 0..frames {
                    let p = i as f64 / (frames - 1) as f64;
                    easel.advance(&film, &times, p);
                    easel.show(&film, p).save(&out.join(format!("{i:05}.jpg")));
                }
                return;
            }
            let crops: Vec<[f32; 3]> = args[7..].iter().map(|a| { let v: Vec<f32> = a.split(',').map(|n| n.parse().unwrap()).collect(); [v[0], v[1], v[2]] }).collect();
            for percent in args[6].split(',') {
                let p: f64 = percent.parse::<f64>().unwrap() / 100.0;
                easel.advance(&film, &times, p);
                let view = easel.show(&film, p);
                view.save(&out.join(format!("{:0>3}.jpg", percent)));
                for (n, c) in crops.iter().enumerate() {
                    let size = c[2] * w as f32;
                    let part = [c[0] * w as f32, c[1] * view.h as f32, size, size * 9.0 / 16.0];
                    view.resample(part, size as usize, (size * 9.0 / 16.0) as usize).save(&out.join(format!("{:0>3}-crop{}.jpg", percent, n + 1)));
                }
                let mse: f32 = view.px.iter().zip(&easel.art.px).map(|(a, b)| (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f32>() / 3.0).sum::<f32>() / view.px.len() as f32;
                println!("{percent:>5}%  {} strokes  {:.1} dB from the artwork", easel.done, -10.0 * mse.max(1e-10).log10());
            }
        }
        _ => usage(),
    }
}
