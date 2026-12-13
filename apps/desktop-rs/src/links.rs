//! `lanka://join?host=<origin>&token=<token>`: the link a host's invite page opens. The app shows it on the engine's own
//! Join page (apps/web hosting/JoinPage.tsx), which checks it with the host before anything happens.

use url::Url;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DesktopLink {
    Join { host: String, token: String },
    Review { canvas: String, edit: Option<String> },
}

fn loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]") || (host.ends_with(".localhost") && host.len() > ".localhost".len())
}

fn host_of(text: &str) -> Option<String> {
    let url = Url::parse(text).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let origin = url.origin().ascii_serialization();
    if origin != text.trim_end_matches('/') {
        return None;
    }
    let host = url.host_str()?;
    match url.scheme() {
        "https" => Some(origin),
        "http" if loopback(host) => Some(origin),
        _ => None,
    }
}

fn token_ok(t: &str) -> bool {
    (1..=200).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The first invite or review link among a start's arguments (Windows, Linux) or the URLs the system opened (Mac).
pub fn desktop_link_in<S: AsRef<str>>(args: &[S]) -> Option<DesktopLink> {
    args.iter().find_map(|arg| {
        let arg = arg.as_ref();
        if !arg.starts_with("lanka:") && !arg.starts_with("lanka-dev:") {
            return None;
        }
        let url = Url::parse(arg).ok()?;
        if url.host_str() == Some("review") && url.username().is_empty() && url.password().is_none() && url.port().is_none() {
            let path = url.path().strip_prefix('/')?;
            let (canvas, edit) = path.split_once('/').map_or((path, None), |(a, b)| (a, Some(b)));
            return (token_ok(canvas) && edit.is_none_or(token_ok)).then(|| DesktopLink::Review {
                canvas: canvas.into(),
                edit: edit.map(str::to_string),
            });
        }
        let place = format!("{}{}", url.host_str().unwrap_or(""), url.path());
        if url.scheme() != "lanka" || place.trim_end_matches('/') != "join" {
            return None;
        }
        let param = |k: &str| url.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned());
        let host = host_of(&param("host")?)?;
        let token = param("token").unwrap_or_default();
        token_ok(&token).then_some(DesktopLink::Join { host, token })
    })
}

pub fn link_page(origin: &str, link: &DesktopLink) -> String {
    let (host, token) = match link {
        DesktopLink::Join { host, token } => (host, token),
        DesktopLink::Review { canvas, edit: Some(edit) } => return format!("{origin}/c/{canvas}?review={edit}"),
        DesktopLink::Review { canvas, edit: None } => return format!("{origin}/c/{canvas}?changes=team"),
    };
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("host", host)
        .append_pair("token", token)
        .finish();
    format!("{origin}/join?{query}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_links_stay_on_the_local_canvas() {
        let link = desktop_link_in(&["lanka://review/abc-123/edit_1"]).unwrap();
        assert_eq!(link_page("http://127.0.0.1:4000", &link), "http://127.0.0.1:4000/c/abc-123?review=edit_1");
        let team = desktop_link_in(&["lanka-dev://review/abc-123"]).unwrap();
        assert_eq!(link_page("http://127.0.0.1:4000", &team), "http://127.0.0.1:4000/c/abc-123?changes=team");
        assert!(desktop_link_in(&["lanka://review/a/b%2Fc"]).is_none());
    }

    #[test]
    fn an_invite_link_among_the_arguments() {
        let link = desktop_link_in(&["Lanka", "--background", "lanka://join?host=https%3A%2F%2Fhost.example.com&token=abc_DEF-1"]);
        assert_eq!(
            link,
            Some(DesktopLink::Join {
                host: "https://host.example.com".into(),
                token: "abc_DEF-1".into()
            })
        );
        assert_eq!(
            link_page("http://127.0.0.1:4000", &link.unwrap()),
            "http://127.0.0.1:4000/join?host=https%3A%2F%2Fhost.example.com&token=abc_DEF-1"
        );
    }

    #[test]
    fn loopback_hosts_may_be_http() {
        assert!(desktop_link_in(&["lanka://join?host=http://127.0.0.1:3400&token=t"]).is_some());
        assert!(desktop_link_in(&["lanka://join/?host=http://team.localhost&token=t"]).is_some());
        assert!(desktop_link_in(&["lanka://join?host=http://host.example.com&token=t"]).is_none());
    }

    #[test]
    fn anything_else_is_no_link() {
        for bad in [
            "lanka://other?host=https://h.example&token=t",
            "lanka://join?host=https://h.example/path&token=t",
            "lanka://join?host=https://u:p@h.example&token=t",
            "lanka://join?host=https://h.example&token=bad%20token",
            "lanka://join?host=https://h.example",
            "https://join?host=https://h.example&token=t",
            "lanka://join?host=javascript:alert(1)&token=t",
        ] {
            assert_eq!(desktop_link_in(&[bad]), None, "{bad}");
        }
    }
}
