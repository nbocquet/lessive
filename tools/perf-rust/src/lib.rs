//! Expérience isolée : intervalles UTF-16 du seul motif timestamp-iso-utc-fraction.
//! Les bornes sont ASCII, comme JavaScript /i sans /u. Pas de validation calendaire ajoutée.

fn digit(c: u8) -> bool {
    c.is_ascii_digit()
}

fn word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

fn pair(bytes: &[u8], at: usize, max: u8) -> bool {
    digit(bytes[at])
        && digit(bytes[at + 1])
        && (bytes[at] - b'0') * 10 + bytes[at + 1] - b'0' <= max
}

fn end_at(bytes: &[u8], at: usize) -> Option<usize> {
    if at + 22 > bytes.len()
        || (at > 0 && (word(bytes[at - 1]) || b"./:-".contains(&bytes[at - 1])))
    {
        return None;
    }
    let b = &bytes[at..];
    if !((b[0] == b'1' && b[1] == b'9') || (b[0] == b'2' && b[1] == b'0'))
        || !digit(b[2])
        || !digit(b[3])
        || b[4] != b'-'
        || !pair(b, 5, 12)
        || (b[5] == b'0' && b[6] == b'0')
        || b[7] != b'-'
        || !pair(b, 8, 31)
        || (b[8] == b'0' && b[9] == b'0')
        || !b[10].eq_ignore_ascii_case(&b't')
        || !pair(b, 11, 23)
        || b[13] != b':'
        || !pair(b, 14, 59)
        || b[16] != b':'
        || !pair(b, 17, 59)
        || b[19] != b'.'
    {
        return None;
    }
    let mut end = at + 20;
    while end < bytes.len() && end < at + 29 && digit(bytes[end]) {
        end += 1;
    }
    if end == at + 20 || end == bytes.len() || !bytes[end].eq_ignore_ascii_case(&b'z') {
        return None;
    }
    end += 1;
    if end < bytes.len()
        && (word(bytes[end])
            || b":+-".contains(&bytes[end])
            || (bytes[end] == b'.' && end + 1 < bytes.len() && digit(bytes[end + 1])))
    {
        return None;
    }
    Some(end)
}

/// Parcours linéaire ; les correspondances ASCII sont mesurées sur le texte original UTF-16.
/// Aucun prétraitement global ni table de positions n'est nécessaire pour ce seul motif ASCII.
pub fn intervals(text: &str) -> Vec<(usize, usize)> {
    let bytes = text.as_bytes();
    let mut result = Vec::new();
    let mut at = 0;
    let mut utf16 = 0;
    while at < bytes.len() {
        if matches!(bytes[at], b'1' | b'2') {
            if let Some(end) = end_at(bytes, at) {
                let end_utf16 = utf16 + end - at;
                result.push((utf16, end_utf16));
                utf16 = end_utf16;
                at = end;
                continue;
            }
        }
        if bytes[at].is_ascii() {
            at += 1;
            utf16 += 1;
        } else {
            // at est toujours une frontière de caractère dans une chaîne UTF-8 valide.
            let character = text[at..].chars().next().expect("frontière UTF-8");
            at += character.len_utf8();
            utf16 += character.len_utf16();
        }
    }
    result
}

pub fn checksum(spans: &[(usize, usize)]) -> u32 {
    spans.iter().fold(0_u32, |sum, &(start, end)| {
        sum.wrapping_add((start as u32).wrapping_mul(31).wrapping_add(end as u32))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_and_case() {
        assert_eq!(intervals("😀é 2026-12-01t00:00:00.1z!"), vec![(4, 26)]);
        assert_eq!(
            intervals("é😀 1900-02-31T23:59:59.123456789Z"),
            vec![(4, 34)]
        );
    }

    #[test]
    fn preserves_non_calendar_semantics() {
        assert_eq!(intervals("2001-02-31T00:00:00.1Z").len(), 1);
        for value in [
            "1899-12-01T00:00:00.1Z",
            "2100-12-01T00:00:00.1Z",
            "2026-00-01T00:00:00.1Z",
            "2026-13-01T00:00:00.1Z",
            "2026-12-00T00:00:00.1Z",
            "2026-12-32T00:00:00.1Z",
            "2026-12-01T24:00:00.1Z",
            "2026-12-01T00:60:00.1Z",
            "2026-12-01T00:00:60.1Z",
            "2026-12-01T00:00:00.Z",
            "2026-12-01T00:00:00.1234567890Z",
        ] {
            assert!(intervals(value).is_empty());
        }
    }

    #[test]
    fn ascii_boundaries() {
        let stamp = "2026-12-01T00:00:00.1Z";
        for prefix in ["a", "_", "0", ".", "/", ":", "-"] {
            assert!(intervals(&format!("{prefix}{stamp}")).is_empty());
        }
        for suffix in ["a", "_", "0", ":", "+", "-", ".0"] {
            assert!(intervals(&format!("{stamp}{suffix}")).is_empty());
        }
        for (prefix, suffix) in [("é", "é"), ("K", "ſ"), ("/ ", "."), ("😀", "/")] {
            assert_eq!(intervals(&format!("{prefix}{stamp}{suffix}")).len(), 1);
        }
    }

    #[test]
    fn repeated_and_adjacent() {
        let stamp = "2026-12-01T00:00:00.1Z";
        assert_eq!(
            intervals(&format!("{stamp} {stamp}")),
            vec![(0, 22), (23, 45)]
        );
        assert!(intervals(&format!("{stamp}{stamp}")).is_empty());
    }
}
