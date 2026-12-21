//! Geometry for the virtualized project menu, in CSS pixels.
use std::fmt::Write;

// Each group contains its visible child count and the active child index, if any.
pub fn branch_menu(
    groups: Vec<(u32, Option<u32>)>,
) -> Result<(String, String, Option<u32>), String> {
    const HEADER: u32 = 40;
    const ROW: u32 = 51;
    let mut top = 0;
    let mut base = String::new();
    let mut selected = String::new();
    let mut marker = None;
    if groups.len() > 25000 {
        return Err("Too many projects".into());
    }
    for (count, active) in groups {
        if count > 25000 || top > 2_000_000 {
            return Err("Too many branches".into());
        }
        let head = top + HEADER / 2;
        top += HEADER;
        if count == 0 {
            continue;
        }
        let start = head + 12;
        let last = top + (count - 1) * ROW + 24;
        let _ = write!(base, "M16 {start}V{}", last - 10);
        for child in 0..count {
            let center = top + child * ROW + 24;
            let bend = center - 10;
            let _ = write!(base, "M16 {bend}q0 10 10 10h6");
            if active == Some(child) {
                marker = Some(head - 8);
                selected = format!("M16 {start}V{bend}q0 10 10 10h6");
            }
        }
        top += count * ROW;
    }
    Ok((base, selected, marker))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folded_groups_and_last_child_align() {
        let (base, selected, marker) = branch_menu(vec![(0, None), (3, Some(2))]).unwrap();
        assert_eq!(marker, Some(52));
        assert_eq!(selected, "M16 72V196q0 10 10 10h6");
        assert_eq!(base.matches('q').count(), 3);
        assert_eq!(branch_menu(vec![(0, Some(0))]).unwrap(), Default::default());
        assert!(branch_menu(vec![(u32::MAX, None)]).is_err());
    }
}
