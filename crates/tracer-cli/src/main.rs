use clap::{builder::PossibleValuesParser, Parser};
use rayon::prelude::*;
use std::{error::Error, fs, path::Path, path::PathBuf, process::ExitCode};
use tracer_core::presets::{preprocess, preset, PRESET_NAMES};
use tracer_core::trace_rgba_bytes;

/// Convert an image, or a folder of images, to SVG.
#[derive(Parser)]
#[command(name = "svgforge", version)]
struct Args {
    /// PNG, JPG or WebP file, or a folder of them
    input: PathBuf,
    /// Output file, or output folder for folder input
    #[arg(short, long)]
    out: Option<PathBuf>,
    #[arg(short, long, default_value = "logo", value_parser = PossibleValuesParser::new(PRESET_NAMES))]
    preset: String,
}

fn convert(input: &Path, output: &Path, name: &str) -> Result<usize, Box<dyn Error + Send + Sync>> {
    let mut img = image::open(input)?.into_rgba8();
    let (width, height) = (img.width() as usize, img.height() as usize);
    let (pre, config) = preset(name).ok_or("unknown preset")?;
    preprocess(&mut img, width, height, &pre);
    let traced = trace_rgba_bytes(img.into_raw(), width, height, config)?;
    fs::write(output, traced.svg)?;
    Ok(traced.path_count)
}

fn is_image(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    ["png", "jpg", "jpeg", "webp"].iter().any(|k| ext.eq_ignore_ascii_case(k))
}

fn jobs(args: &Args) -> Result<Vec<(PathBuf, PathBuf)>, Box<dyn Error>> {
    if !args.input.is_dir() {
        let out = args.out.clone().unwrap_or_else(|| args.input.with_extension("svg"));
        return Ok(vec![(args.input.clone(), out)]);
    }
    let dir = args.out.clone().unwrap_or_else(|| args.input.clone());
    fs::create_dir_all(&dir)?;
    let mut inputs: Vec<PathBuf> = fs::read_dir(&args.input)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && is_image(p))
        .collect();
    inputs.sort();

    let mut seen = std::collections::HashSet::new();
    Ok(inputs
        .into_iter()
        .map(|input| {
            let stem = input.file_stem().unwrap_or_default().to_string_lossy().into_owned();
            let mut name = format!("{stem}.svg");
            // a.png and a.jpg must not overwrite each other.
            if !seen.insert(name.clone()) {
                name = format!("{}.svg", input.file_name().unwrap_or_default().to_string_lossy());
            }
            let out = dir.join(name);
            (input, out)
        })
        .collect())
}

fn main() -> ExitCode {
    let args = Args::parse();
    let jobs = match jobs(&args) {
        Ok(j) if !j.is_empty() => j,
        Ok(_) => {
            eprintln!("svgforge: no images in {}", args.input.display());
            return ExitCode::FAILURE;
        }
        Err(e) => {
            eprintln!("svgforge: {e}");
            return ExitCode::FAILURE;
        }
    };

    let failed = jobs
        .par_iter()
        .filter(|(input, output)| match convert(input, output, &args.preset) {
            Ok(paths) => {
                println!("{} ({paths} paths)", output.display());
                false
            }
            Err(e) => {
                eprintln!("svgforge: {}: {e}", input.display());
                true
            }
        })
        .count();

    if failed == 0 { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}
