// ARJO Music waveform/loudness core by A.R.J.
// Copyright (c) A.R.J. All rights reserved.
// no_std Rust compiled to wasm32-unknown-unknown with plain rustc (no crates).
// Static buffers keep the module tiny; JS decimates long tracks to <= cap.
// One pass: per-bucket min/max peaks + RMS/peak loudness.
// JS fallback in core.js implements the identical algorithm.
#![no_std]
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    loop {}
}

const CAP: usize = 2_097_152; // ~47 s at 44.1 kHz; JS decimates beyond this
static mut INPUT: [f32; CAP] = [0.0; CAP];
static mut OUTPUT: [f32; 8196] = [0.0; 8196]; // 4096*2 peaks + 4 loudness

#[no_mangle]
pub extern "C" fn input_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(INPUT) as *mut f32
}
#[no_mangle]
pub extern "C" fn input_cap() -> usize {
    CAP
}
#[no_mangle]
pub extern "C" fn output_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(OUTPUT) as *mut f32
}

fn sqrt_newton(x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    // Scale to [1,4) by powers of 4, seed, then Newton iterations.
    let mut m = x;
    let mut scale = 1.0f64;
    while m >= 4.0 {
        m /= 4.0;
        scale *= 2.0;
    }
    while m < 1.0 {
        m *= 4.0;
        scale /= 2.0;
    }
    let mut y = 0.5 * (1.0 + m);
    for _ in 0..6 {
        y = 0.5 * (y + m / y);
    }
    y * scale
}
fn log10(x: f64) -> f64 {
    // Range-reduce to [0.75, 1.5], then atanh series for ln.
    let mut m = x;
    let mut e: i32 = 0;
    while m > 1.5 {
        m /= 2.0;
        e += 1;
    }
    while m < 0.75 {
        m *= 2.0;
        e -= 1;
    }
    let y = (m - 1.0) / (m + 1.0);
    let y2 = y * y;
    let mut s = 0.0;
    let mut term = y;
    let mut k = 1;
    while k < 25 {
        s += term / k as f64;
        term *= y2;
        k += 2;
    }
    (2.0 * s + e as f64 * core::f64::consts::LN_2) / core::f64::consts::LN_10
}

/// Analyze INPUT[..len] into OUTPUT: peaks[2*buckets], loudness at [8192..8196]
/// = [rms, peak, rms_db, crest_db]. Returns 0 on success, -1 on bad input.
#[no_mangle]
pub unsafe extern "C" fn analyze(len: usize, buckets: usize) -> i32 {
    if buckets == 0 || buckets > 4096 || len > CAP {
        return -1;
    }
    let samples = &INPUT[..len];
    for b in 0..buckets {
        let start = b * len / buckets;
        let end = (((b + 1) * len) / buckets).max(start + 1).min(len.max(1));
        let mut mn = f32::INFINITY;
        let mut mx = f32::NEG_INFINITY;
        let mut i = start;
        while i < end && i < len {
            let v = samples[i];
            if v.is_finite() {
                if v < mn {
                    mn = v;
                }
                if v > mx {
                    mx = v;
                }
            }
            i += 1;
        }
        OUTPUT[b * 2] = if mn.is_finite() { mn } else { 0.0 };
        OUTPUT[b * 2 + 1] = if mx.is_finite() { mx } else { 0.0 };
    }
    let mut sum: f64 = 0.0;
    let mut peak: f32 = 0.0;
    for &v in samples {
        if v.is_finite() {
            sum += (v as f64) * (v as f64);
            let a = v.abs();
            if a > peak {
                peak = a;
            }
        }
    }
    let rms = if len > 0 { sqrt_newton(sum / len as f64) } else { 0.0 };
    OUTPUT[8192] = rms as f32;
    OUTPUT[8193] = peak;
    OUTPUT[8194] = if rms > 0.0 { (20.0 * log10(rms)) as f32 } else { -120.0 };
    OUTPUT[8195] = if rms > 0.0 && peak > 0.0 {
        (20.0 * log10(peak as f64 / rms)) as f32
    } else {
        0.0
    };
    0
}
