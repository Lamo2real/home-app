//! What the Lumen window may show, and what it tells the page. Pure functions, so `cargo test` covers them.
//!
//! Rules (docs/DESKTOP-APP.md):
//! - Lumen itself, the offline page bundled in the app, and the Philips Hue sign-in and consent pages
//!   stay inside the window, so Connect Hue works in the app.
//! - Any other link opens in the default browser.

use tauri::Url;

/// The site the window opens when the build sets no `LUMEN_ORIGIN`.
pub const DEFAULT_ORIGIN: &str = "https://d30bqvn809xoi1.cloudfront.net";

/// Philips Hue sign-in and consent: api.meethue.com (OAuth), account.meethue.com and the Philips
/// account host it sends people to (account.philips.com, www.account.philips.com). Each entry also
/// covers its subdomains. HTTPS only. Deliberately not the whole philips.com, philips-hue.com or
/// signify.com: those are shop and marketing sites, and they open in the default browser.
const SIGN_IN_DOMAINS: &[&str] = &["meethue.com", "account.philips.com"];

/// Schemes the operating system should handle (an email link, a phone number).
const OS_SCHEMES: &[&str] = &["mailto", "tel"];

/// The Lumen site this build opens: build-time `LUMEN_ORIGIN`, else the production CloudFront URL.
pub fn origin() -> Url {
    let raw = option_env!("LUMEN_ORIGIN")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_ORIGIN);
    Url::parse(raw).expect("LUMEN_ORIGIN is a full URL (checked in build.rs)")
}

/// Extra exact hosts that stay in the window, from build-time `LUMEN_EXTRA_HOSTS` (comma separated),
/// for example a Cognito hosted sign-in domain if Lumen ever uses one. Empty today.
pub fn extra_hosts() -> Vec<String> {
    parse_hosts(option_env!("LUMEN_EXTRA_HOSTS").unwrap_or(""))
}

fn parse_hosts(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| !h.is_empty())
        .collect()
}

/// The WebView2 version the Windows user agent claims when the real one is unknown.
const FALLBACK_EDGE: &str = "140.0.0.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Mac,
    Windows,
    Linux,
}

impl Os {
    /// The computer this build runs on.
    pub fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::Mac
        } else if cfg!(target_os = "windows") {
            Os::Windows
        } else {
            Os::Linux
        }
    }

    /// The page's word for this computer (web/src/lib/downloads.ts).
    pub fn as_str(self) -> &'static str {
        match self {
            Os::Mac => "mac",
            Os::Windows => "windows",
            Os::Linux => "linux",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// The offline page bundled in the app (tauri://localhost, or http(s)://tauri.localhost on Windows).
    App,
    /// The Lumen site.
    Lumen,
    /// Philips Hue sign-in and consent pages.
    SignIn,
    /// about:blank, data: and blob: frames that pages make for themselves.
    Inert,
    /// Any other web page.
    Web,
    /// mailto: and tel: links.
    Os,
    /// Anything else (file:, custom schemes): never followed.
    Unknown,
}

pub fn classify(url: &Url, lumen: &Url, extra_hosts: &[String]) -> Place {
    match url.scheme() {
        "tauri" => return Place::App,
        "about" | "data" | "blob" => return Place::Inert,
        "http" | "https" => {}
        s if OS_SCHEMES.contains(&s) => return Place::Os,
        _ => return Place::Unknown,
    }
    if url.origin() == lumen.origin() {
        return Place::Lumen;
    }
    let host = match url.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return Place::Unknown,
    };
    if host == "tauri.localhost" {
        return Place::App;
    }
    if url.scheme() == "https" {
        let sign_in = SIGN_IN_DOMAINS
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")));
        if sign_in || extra_hosts.iter().any(|h| *h == host) {
            return Place::SignIn;
        }
    }
    Place::Web
}

/// Lumen or the bundled offline page: the only pages allowed to use location.
pub fn is_lumen_page(url: &Url, lumen: &Url) -> bool {
    matches!(classify(url, lumen, &[]), Place::App | Place::Lumen)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Load it in the Lumen window.
    Stay,
    /// Cancel it here and open it in the default browser (or mail app).
    OpenOutside,
    /// Cancel it.
    Block,
}

/// What to do with a navigation to `place`, whatever page is showing now. Any other website always
/// opens in the default browser, even from a sign-in page: the window has no address bar or back
/// button, so an arbitrary site must never load inside it. If Hue sign-in ever needs a third-party
/// host (a captcha provider, say), add that exact host with the build-time `LUMEN_EXTRA_HOSTS`.
pub fn decide(place: Place) -> Decision {
    match place {
        Place::App | Place::Lumen | Place::SignIn | Place::Inert => Decision::Stay,
        Place::Web | Place::Os => Decision::OpenOutside,
        Place::Unknown => Decision::Block,
    }
}

/// window.open and target="_blank" links never make a second window: web pages and mail links open
/// outside, anything else is dropped.
pub fn opens_outside(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") || OS_SCHEMES.contains(&url.scheme())
}

/// The web view's own user agent with " LumenDesktop/<version>" on the end. Web views have no
/// "append" setting, so this rebuilds each engine's default string. `engine`: the WebView2 version on
/// Windows (Edge and Chromium share the major number).
pub fn user_agent(os: Os, version: &str, engine: Option<&str>) -> String {
    let suffix = format!("LumenDesktop/{version}");
    match os {
        Os::Mac => format!(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) {suffix}"
        ),
        Os::Windows => {
            let edge = engine
                .map(str::trim)
                .filter(|v| edge_major(v).is_some())
                .unwrap_or(FALLBACK_EDGE);
            let major = edge_major(edge).expect("checked above, and FALLBACK_EDGE has one");
            format!(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) \
                 Chrome/{major}.0.0.0 Safari/537.36 Edg/{edge} {suffix}"
            )
        }
        Os::Linux => {
            let arch = if cfg!(target_arch = "aarch64") { "aarch64" } else { "x86_64" };
            format!(
                "Mozilla/5.0 (X11; Linux {arch}) AppleWebKit/605.1.15 (KHTML, like Gecko) \
                 Version/18.0 Safari/605.1.15 {suffix}"
            )
        }
    }
}

/// The major number of a version like "143.0.3650.80", if it starts with one.
fn edge_major(version: &str) -> Option<u32> {
    version.split('.').next()?.parse().ok()
}

/// A JavaScript string literal.
fn js_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '<' => out.push_str("\\u003c"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => {
                out.push_str(&format!("\\u{:04x}", c as u32))
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Runs before the page's own scripts on every page in the window, and sets
/// `window.__LUMEN_DESKTOP__ = { version, os, origin }` on Lumen and the offline page only.
pub fn init_script(version: &str, os: Os, lumen: &Url) -> String {
    let origin = lumen.origin().ascii_serialization();
    format!(
        r#"(function () {{
  var origin = {origin};
  var here = location.origin;
  var app = location.protocol === "tauri:" || location.hostname === "tauri.localhost";
  if (here !== origin && !app) return;
  try {{
    Object.defineProperty(window, "__LUMEN_DESKTOP__", {{
      value: Object.freeze({{ version: {version}, os: {os}, origin: origin }}),
      enumerable: false, configurable: false, writable: false
    }});
  }} catch (e) {{}}
}})();"#,
        origin = js_string(&origin),
        version = js_string(version),
        os = js_string(os.as_str()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn lumen() -> Url {
        u(DEFAULT_ORIGIN)
    }

    fn place(s: &str) -> Place {
        classify(&u(s), &lumen(), &[])
    }

    #[test]
    fn default_origin_is_production() {
        assert_eq!(lumen().as_str(), "https://d30bqvn809xoi1.cloudfront.net/");
    }

    #[test]
    fn lumen_and_the_app_stay() {
        assert_eq!(place("https://d30bqvn809xoi1.cloudfront.net/settings?x=1"), Place::Lumen);
        assert_eq!(place("https://d30bqvn809xoi1.cloudfront.net/api/hue/callback?code=1"), Place::Lumen);
        assert_eq!(place("tauri://localhost/index.html"), Place::App);
        assert_eq!(place("http://tauri.localhost/index.html"), Place::App);
        assert_eq!(place("https://tauri.localhost/index.html"), Place::App);
        assert_eq!(place("about:blank"), Place::Inert);
    }

    #[test]
    fn lumen_over_plain_http_is_not_lumen() {
        assert_eq!(place("http://d30bqvn809xoi1.cloudfront.net/"), Place::Web);
    }

    #[test]
    fn hue_sign_in_stays() {
        for s in [
            "https://api.meethue.com/v2/oauth2/authorize?client_id=x",
            "https://account.meethue.com/login",
            "https://meethue.com/",
            "https://account.philips.com/c/login",
            "https://www.account.philips.com/c/login",
        ] {
            assert_eq!(place(s), Place::SignIn, "{s}");
        }
    }

    #[test]
    fn philips_shop_and_marketing_sites_open_outside() {
        for s in [
            "https://www.philips-hue.com/en-us",
            "https://www.philips.com/",
            "https://shop.philips.com/",
            "https://id.signify.com/",
            "https://evilaccount.philips.com/",
        ] {
            assert_eq!(place(s), Place::Web, "{s}");
            assert_eq!(decide(place(s)), Decision::OpenOutside, "{s}");
        }
    }

    #[test]
    fn look_alike_hosts_do_not_count() {
        assert_eq!(place("https://evilmeethue.com/"), Place::Web);
        assert_eq!(place("https://meethue.com.evil.example/"), Place::Web);
        assert_eq!(place("http://account.meethue.com/"), Place::Web);
        assert_eq!(place("https://d30bqvn809xoi1.cloudfront.net.evil.example/"), Place::Web);
    }

    #[test]
    fn extra_hosts_are_exact() {
        let extra = parse_hosts(" Lumen.auth.eu-west-1.amazoncognito.com , ");
        assert_eq!(extra, vec!["lumen.auth.eu-west-1.amazoncognito.com".to_string()]);
        let l = lumen();
        assert_eq!(
            classify(&u("https://lumen.auth.eu-west-1.amazoncognito.com/login"), &l, &extra),
            Place::SignIn
        );
        assert_eq!(classify(&u("https://other.auth.eu-west-1.amazoncognito.com/"), &l, &extra), Place::Web);
    }

    #[test]
    fn decisions() {
        assert_eq!(decide(Place::Lumen), Decision::Stay);
        assert_eq!(decide(Place::App), Decision::Stay);
        assert_eq!(decide(Place::SignIn), Decision::Stay);
        assert_eq!(decide(Place::Inert), Decision::Stay);
        // Any other site opens outside, also when a sign-in page is showing (no trap in the window).
        assert_eq!(decide(Place::Web), Decision::OpenOutside);
        assert_eq!(decide(Place::Os), Decision::OpenOutside);
        assert_eq!(decide(Place::Unknown), Decision::Block);
        assert_eq!(place("mailto:hi@example.com"), Place::Os);
        assert_eq!(place("file:///etc/passwd"), Place::Unknown);
    }

    #[test]
    fn new_windows_open_outside() {
        assert!(opens_outside(&u("https://example.com/")));
        assert!(opens_outside(&u("mailto:hi@example.com")));
        assert!(!opens_outside(&u("file:///etc/passwd")));
    }

    #[test]
    fn lumen_pages() {
        assert!(is_lumen_page(&u("https://d30bqvn809xoi1.cloudfront.net/sun"), &lumen()));
        assert!(is_lumen_page(&u("tauri://localhost/index.html"), &lumen()));
        assert!(!is_lumen_page(&u("https://account.meethue.com/"), &lumen()));
    }

    #[test]
    fn user_agents_end_with_the_marker() {
        for os in [Os::Mac, Os::Windows, Os::Linux] {
            let ua = user_agent(os, "1.0.0", Some("143.0.3650.80"));
            assert!(ua.ends_with(" LumenDesktop/1.0.0"), "{ua}");
            assert!(ua.starts_with("Mozilla/5.0 ("), "{ua}");
        }
        assert!(user_agent(Os::Mac, "1.0.0", None).contains("Macintosh"));
        let win = user_agent(Os::Windows, "1.0.0", Some("143.0.3650.80"));
        assert!(win.contains("Chrome/143.0.0.0") && win.contains("Edg/143.0.3650.80"), "{win}");
        assert!(user_agent(Os::Windows, "1.0.0", Some("junk")).contains("Chrome/140.0.0.0"));
        assert!(user_agent(Os::Linux, "1.0.0", None).contains("X11; Linux"));
    }

    #[test]
    fn init_script_sets_the_marker_on_lumen_only() {
        let s = init_script("1.0.0", Os::Mac, &lumen());
        assert!(s.contains(r#"var origin = "https://d30bqvn809xoi1.cloudfront.net";"#), "{s}");
        assert!(s.contains(r#"version: "1.0.0", os: "mac""#), "{s}");
        assert!(s.contains("__LUMEN_DESKTOP__"));
    }

    #[test]
    fn js_strings_are_escaped() {
        assert_eq!(js_string(r#"a"b\c</script>"#), r#""a\"b\\c\u003c/script>""#);
        assert_eq!(js_string("a\nb"), r#""a\u000ab""#);
    }

    #[test]
    fn os_names_match_the_web_app() {
        assert_eq!(Os::Mac.as_str(), "mac");
        assert_eq!(Os::Windows.as_str(), "windows");
        assert_eq!(Os::Linux.as_str(), "linux");
    }
}
