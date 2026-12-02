use lessive_perf_rust::{checksum, intervals};
use std::io::{self, Read, Write};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let init = Instant::now();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rounds = match args.as_slice() {
        [] => None,
        [mode] if mode == "--spans" => None,
        [mode, rounds] if mode == "--bench" => Some(rounds.parse::<usize>()?),
        _ => return Err("arguments invalides".into()),
    };
    if rounds.is_some_and(|n| n == 0 || n > 100) {
        return Err("nombre de répétitions invalide".into());
    }
    let initialization_ms = init.elapsed().as_secs_f64() * 1000.0;
    let read = Instant::now();
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let input_read_decode_ms = read.elapsed().as_secs_f64() * 1000.0;
    let mut output = io::BufWriter::new(io::stdout().lock());
    if let Some(rounds) = rounds {
        let start = Instant::now();
        let warm = intervals(&input);
        let mut count = warm.len();
        let mut sum = checksum(&warm);
        std::hint::black_box(&warm);
        drop(warm);
        let warmup_ms = start.elapsed().as_secs_f64() * 1000.0;
        let mut samples = Vec::new();
        for _ in 0..rounds {
            let start = Instant::now();
            let spans = intervals(&input);
            count = spans.len();
            sum = checksum(&spans);
            std::hint::black_box(&spans);
            drop(spans);
            samples.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        write!(
            output,
            "{{\"engine\":\"rust-scanner\",\"initializationMs\":{initialization_ms},\"inputReadDecodeMs\":{input_read_decode_ms},\"warmupMs\":{warmup_ms},\"count\":{count},\"checksum\":{sum},\"processingMs\":["
        )?;
        for (i, sample) in samples.iter().enumerate() {
            if i > 0 {
                write!(output, ",")?;
            }
            write!(output, "{sample}")?;
        }
        writeln!(output, "]}}")?;
    } else {
        write!(output, "[")?;
        for (i, (start, end)) in intervals(&input).iter().enumerate() {
            if i > 0 {
                write!(output, ",")?;
            }
            write!(output, "[{start},{end}]")?;
        }
        writeln!(output, "]")?;
    }
    Ok(())
}
