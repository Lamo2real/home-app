// Checks the build-time LUMEN_ORIGIN (the site the window opens) so a typo fails the build, not the app.
fn main() {
    println!("cargo:rerun-if-env-changed=LUMEN_ORIGIN");
    println!("cargo:rerun-if-env-changed=LUMEN_EXTRA_HOSTS");
    if let Ok(origin) = std::env::var("LUMEN_ORIGIN") {
        let origin = origin.trim();
        let local = origin.starts_with("http://localhost") || origin.starts_with("http://127.0.0.1");
        if !origin.is_empty() && !origin.starts_with("https://") && !local {
            panic!("LUMEN_ORIGIN must start with https:// (or http://localhost for testing), got {origin:?}");
        }
    }
    tauri_build::build()
}
