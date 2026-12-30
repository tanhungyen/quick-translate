use tauri::{PhysicalPosition, PhysicalSize};
pub(super) type Position = PhysicalPosition<i32>;
pub(super) type Size = PhysicalSize<u32>;
#[derive(Clone, Copy)]
pub(super) struct Area {
    pub origin: Position,
    pub size: Size,
}
impl From<&tauri::Monitor> for Area {
    fn from(monitor: &tauri::Monitor) -> Self {
        let area = monitor.work_area();
        Self {
            origin: area.position,
            size: area.size,
        }
    }
}
pub(super) fn place(position: Position, window: Size, areas: &[Area], primary: Area) -> Position {
    let overlap = |area: &Area| {
        let axis = |p: i32, size: u32, start: i32, length: u32| {
            let (p, start) = (i64::from(p), i64::from(start));
            ((p + i64::from(size)).min(start + i64::from(length)) - p.max(start)).max(0)
        };
        let width = axis(position.x, window.width, area.origin.x, area.size.width);
        let height = axis(position.y, window.height, area.origin.y, area.size.height);
        if width < 48 || height < 48 {
            0
        } else {
            width.saturating_mul(height)
        }
    };
    let monitor = areas
        .iter()
        .max_by_key(|area| overlap(area))
        .filter(|area| overlap(area) > 0);
    let area = monitor.copied().unwrap_or(primary);
    let axis = |p: i32, size: u32, start: i32, length: u32| {
        let room = i64::from(length.saturating_sub(size));
        let start = i64::from(start);
        let point = if monitor.is_some() {
            i64::from(p).clamp(start, start + room)
        } else {
            start + room / 2
        };
        point.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
    };
    Position::new(
        axis(position.x, window.width, area.origin.x, area.size.width),
        axis(position.y, window.height, area.origin.y, area.size.height),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    const SIZE: Size = Size::new(480, 520);
    const MAIN: Area = Area {
        origin: Position::new(0, 0),
        size: Size::new(1920, 1030),
    };
    const LEFT: Area = Area {
        origin: Position::new(-1280, -200),
        size: Size::new(1280, 920),
    };
    #[test]
    fn restores_negative_coordinates_and_recovers_from_removed_display() {
        let p = Position::new(-900, -100);
        assert_eq!(place(p, SIZE, &[MAIN, LEFT], MAIN), p);
        assert_eq!(place(p, SIZE, &[MAIN], MAIN), Position::new(720, 255));
    }
    #[test]
    fn clamps_partly_visible_windows_inside_the_work_area() {
        assert_eq!(
            place(Position::new(1700, 900), SIZE, &[MAIN], MAIN),
            Position::new(1440, 510)
        );
    }
}
