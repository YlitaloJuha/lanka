//! A strict CSV reader (core `tracking/csv.ts`): quoted fields across lines, doubled quotes, comma, semicolon or tab
//! between fields. It refuses what it can't read for sure with the line it starts on.

pub struct Table {
    pub header: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

pub struct Limits {
    pub rows: usize,
    pub columns: usize,
    pub field: usize,
}

fn delimiter_of(text: &[char]) -> char {
    let mut counts = [0usize; 3];
    let mut quoted = false;
    for &c in text {
        if c == '"' {
            quoted = !quoted;
        } else if !quoted && (c == '\n' || c == '\r') {
            break;
        } else if !quoted {
            match c {
                ',' => counts[0] += 1,
                ';' => counts[1] += 1,
                '\t' => counts[2] += 1,
                _ => {}
            }
        }
    }
    let mut best = 0;
    for k in 1..3 {
        if counts[k] > counts[best] {
            best = k;
        }
    }
    [',', ';', '\t'][best]
}

/// The table, or why not.
pub fn parse_csv(input: &str, limits: &Limits) -> Result<Table, String> {
    let all: Vec<char> = input.chars().collect();
    let text: &[char] = if all.first() == Some(&'\u{feff}') { &all[1..] } else { &all };
    let delimiter = delimiter_of(text);
    let n = text.len();
    let at = |i: usize| text.get(i).copied();
    let mut records: Vec<Vec<String>> = vec![];
    let mut starts: Vec<usize> = vec![];
    let mut line = 1usize;
    let mut i = 0;
    while i < n {
        let start = line;
        let mut record: Vec<String> = vec![];
        loop {
            let mut field = String::new();
            let mut units = 0usize;
            if at(i) == Some('"') {
                i += 1;
                loop {
                    if i >= n {
                        return Err(format!("Line {start}: a quoted field never ends"));
                    }
                    let c = text[i];
                    if c == '"' {
                        if at(i + 1) == Some('"') {
                            field.push('"');
                            units += 1;
                            i += 2;
                            continue;
                        }
                        i += 1;
                        break;
                    }
                    if c == '\n' {
                        line += 1;
                    }
                    field.push(c);
                    units += c.len_utf16();
                    i += 1;
                    if units > limits.field {
                        return Err(format!("Line {start}: a field is longer than {} characters", limits.field));
                    }
                }
                if i < n && at(i) != Some(delimiter) && at(i) != Some('\n') && at(i) != Some('\r') {
                    return Err(format!("Line {line}: text after a closing quote"));
                }
            } else {
                while i < n && at(i) != Some(delimiter) && at(i) != Some('\n') && at(i) != Some('\r') {
                    if text[i] == '"' {
                        return Err(format!("Line {line}: a quote inside a field that isn't quoted"));
                    }
                    field.push(text[i]);
                    units += text[i].len_utf16();
                    i += 1;
                }
                if units > limits.field {
                    return Err(format!("Line {start}: a field is longer than {} characters", limits.field));
                }
            }
            record.push(field);
            if record.len() > limits.columns {
                return Err(format!("Line {start}: more than {} columns", limits.columns));
            }
            if i < n && at(i) == Some(delimiter) {
                i += 1;
                continue;
            }
            break;
        }
        if at(i) == Some('\r') {
            i += 1;
        }
        if at(i) == Some('\n') {
            i += 1;
        }
        line += 1;
        if record.len() == 1 && record[0].is_empty() {
            continue;
        }
        records.push(record);
        starts.push(start);
        if records.len() > limits.rows + 1 {
            return Err(format!("More than {} rows", limits.rows));
        }
    }
    let mut it = records.into_iter();
    let Some(head) = it.next() else {
        return Err("The file is empty".into());
    };
    let header: Vec<String> = head
        .iter()
        .enumerate()
        .map(|(k, h)| {
            let t = crate::native::text::js_trim(h);
            if t.is_empty() { format!("Column {}", k + 1) } else { t.to_string() }
        })
        .collect();
    let mut rows: Vec<Vec<String>> = it.collect();
    for (r, row) in rows.iter_mut().enumerate() {
        if row.len() > header.len() {
            return Err(format!("Line {}: {} fields, but the header has {}", starts[r + 1], row.len(), header.len()));
        }
        while row.len() < header.len() {
            row.push(String::new());
        }
    }
    Ok(Table { header, rows })
}

#[cfg(test)]
mod tests {
    use super::*;

    const L: Limits = Limits {
        rows: 10,
        columns: 5,
        field: 50,
    };

    #[test]
    fn quotes_delimiters_and_refusals() {
        let t = parse_csv("a;b\n\"x;1\";\"he said \"\"hi\"\"\"\n\n3", &L).unwrap();
        assert_eq!(t.header, vec!["a", "b"]);
        assert_eq!(t.rows, vec![vec!["x;1", "he said \"hi\""], vec!["3", ""]]);
        assert_eq!(parse_csv("a,b\n\"open", &L).err().unwrap(), "Line 2: a quoted field never ends");
        assert_eq!(parse_csv("a\nx\"y", &L).err().unwrap(), "Line 2: a quote inside a field that isn't quoted");
        assert_eq!(parse_csv("a\n1,2", &L).err().unwrap(), "Line 2: 2 fields, but the header has 1");
        assert_eq!(parse_csv("", &L).err().unwrap(), "The file is empty");
    }

    const LL: Limits = Limits {
        rows: 100,
        columns: 50,
        field: 1000,
    };

    #[test]
    fn reads_quoted_fields_across_lines_doubled_quotes_crlf_and_a_bom() {
        let t = parse_csv("\u{feff}a,b,c\r\n1,\"two, \"\"2\"\"\nlines\",3\r\n\r\n4,,\n", &LL).unwrap();
        assert_eq!(t.header, vec!["a", "b", "c"]);
        assert_eq!(t.rows, vec![vec!["1", "two, \"2\"\nlines", "3"], vec!["4", "", ""]]);
    }

    #[test]
    fn finds_semicolons_and_tabs() {
        assert_eq!(parse_csv("a;b\n1;\"x;y\"", &LL).unwrap().rows, vec![vec!["1", "x;y"]]);
        assert_eq!(parse_csv("a\tb\n1\t2", &LL).unwrap().rows, vec![vec!["1", "2"]]);
    }

    #[test]
    fn refuses_what_it_cannot_read_for_sure_with_the_line() {
        let e = |s: &str, l: &Limits| parse_csv(s, l).err().unwrap();
        assert_eq!(e("a,b\n1,\"open\nstill", &LL), "Line 2: a quoted field never ends");
        assert_eq!(e("a,b\n1,\"x\"y", &LL), "Line 2: text after a closing quote");
        assert_eq!(e("a,b\n1,5\" screen", &LL), "Line 2: a quote inside a field that isn't quoted");
        assert_eq!(e("a,b\n\"x\ny\",2\n1,2,3", &LL), "Line 4: 3 fields, but the header has 2");
        assert_eq!(e("a\n1\n2\n3", &Limits { rows: 2, ..LL }), "More than 2 rows");
        assert_eq!(e("a,b,c", &Limits { columns: 2, ..LL }), "Line 1: more than 2 columns");
        assert!(e(&format!("a\n\"{}\"", "x".repeat(20)), &Limits { field: 10, ..LL }).contains("longer than 10"));
        assert_eq!(e("", &LL), "The file is empty");
    }
}
