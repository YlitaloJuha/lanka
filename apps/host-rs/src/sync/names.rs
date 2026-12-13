//! core's doc names (`packages/core/src/data/project-doc.ts`): `project:<p>`, `canvas:<p>:<c>`, `access:<p>` and `me`.

use crate::base::is_safe_id;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocKind {
    Me,
    Project,
    Canvas,
    Access,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocName {
    pub kind: DocKind,
    /// Empty for `me`.
    pub project_id: String,
}

pub fn parse_doc_name(name: &str) -> Option<DocName> {
    if name == "me" {
        return Some(DocName {
            kind: DocKind::Me,
            project_id: String::new(),
        });
    }
    let parts: Vec<&str> = name.split(':').collect();
    let (kind, project) = (parts[0], parts.get(1).copied()?);
    if parts.len() > 3 || !is_safe_id(project) {
        return None;
    }
    let doc = |kind| {
        Some(DocName {
            kind,
            project_id: project.to_string(),
        })
    };
    match (kind, parts.get(2)) {
        ("canvas", Some(c)) if is_safe_id(c) => doc(DocKind::Canvas),
        ("canvas", _) => None,
        (_, Some(_)) => None,
        ("project", None) => doc(DocKind::Project),
        ("access", None) => doc(DocKind::Access),
        _ => None,
    }
}

pub fn access_doc_name(project_id: &str) -> String {
    format!("access:{project_id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(parse_doc_name("me").unwrap().kind, DocKind::Me);
        assert_eq!(
            parse_doc_name("project:p1"),
            Some(DocName {
                kind: DocKind::Project,
                project_id: "p1".into()
            })
        );
        assert_eq!(parse_doc_name("canvas:p1:c1").unwrap().kind, DocKind::Canvas);
        assert_eq!(parse_doc_name("access:p1").unwrap().kind, DocKind::Access);
        for bad in ["canvas:p1", "project:p1:x", "canvas:p1:c1:x", "access:", "project:p 1", "other:p1", "", "me:x"] {
            assert_eq!(parse_doc_name(bad), None, "{bad}");
        }
    }
}
