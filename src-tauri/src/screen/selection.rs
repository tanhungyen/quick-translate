//! Physical pixels on the virtual desktop, including negative origins.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Point(pub i32, pub i32);
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Area {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}
impl Area {
    pub fn between(Point(x, y): Point, Point(a, b): Point) -> Self {
        Self {
            left: x.min(a),
            top: y.min(b),
            right: x.max(a),
            bottom: y.max(b),
        }
    }
    pub fn width(self) -> i32 {
        self.right - self.left
    }
    pub fn height(self) -> i32 {
        self.bottom - self.top
    }
    pub fn fits(self, bounds: Self) -> bool {
        self.left >= bounds.left
            && self.top >= bounds.top
            && self.right <= bounds.right
            && self.bottom <= bounds.bottom
            && self.width() >= 4
            && self.height() >= 4
    }
    fn clamp(self, p: Point) -> Point {
        Point(
            p.0.clamp(self.left, self.right),
            p.1.clamp(self.top, self.bottom),
        )
    }
    fn moved(self, Point(dx, dy): Point, bounds: Self) -> Self {
        let x = dx.clamp(bounds.left - self.left, bounds.right - self.right);
        let y = dy.clamp(bounds.top - self.top, bounds.bottom - self.bottom);
        Self {
            left: self.left + x,
            right: self.right + x,
            top: self.top + y,
            bottom: self.bottom + y,
        }
    }
}
#[derive(Clone, Copy)]
enum Drag {
    Draw(Point),
    Move(Point, Area),
    Resize(Area, i32, i32),
}
#[derive(Default)]
pub(super) struct Selection {
    pub region: Area,
    drag: Option<Drag>,
}
impl Selection {
    pub fn start(&mut self, p: Point, bounds: Area) {
        let r = self.region;
        let edge = |v: i32, lo: i32, hi: i32| {
            if (v - lo).abs().min((v - hi).abs()) > 6 {
                0
            } else if (v - lo).abs() < (v - hi).abs() {
                -1
            } else {
                1
            }
        };
        self.drag = Some(
            if r.fits(bounds)
                && (r.left - 6..=r.right + 6).contains(&p.0)
                && (r.top - 6..=r.bottom + 6).contains(&p.1)
            {
                match (edge(p.0, r.left, r.right), edge(p.1, r.top, r.bottom)) {
                    (0, 0) => Drag::Move(p, r),
                    (x, y) => Drag::Resize(r, x, y),
                }
            } else {
                self.region = Area::between(p, p);
                Drag::Draw(p)
            },
        );
    }
    pub fn update(&mut self, p: Point, bounds: Area) {
        let Some(drag) = self.drag else { return };
        let p = bounds.clamp(p);
        let end = Point(
            p.0 + i32::from(p.0 == bounds.right - 1),
            p.1 + i32::from(p.1 == bounds.bottom - 1),
        );
        self.region = match drag {
            Drag::Draw(start) => Area::between(start, end),
            Drag::Move(start, r) => r.moved(Point(p.0 - start.0, p.1 - start.1), bounds),
            Drag::Resize(r, x, y) => Area::between(
                Point(
                    if x < 0 { p.0 } else { r.left },
                    if y < 0 { p.1 } else { r.top },
                ),
                Point(
                    if x > 0 { end.0 } else { r.right },
                    if y > 0 { end.1 } else { r.bottom },
                ),
            ),
        };
    }
    pub fn finish(&mut self) {
        self.drag = None
    }
    pub fn nudge(&mut self, delta: Point, bounds: Area, resize: bool) {
        if self.confirm(bounds).is_none() {
            return;
        }
        if resize {
            let p = bounds.clamp(Point(
                self.region.right + delta.0,
                self.region.bottom + delta.1,
            ));
            self.region.right = p.0.max(self.region.left + 4);
            self.region.bottom = p.1.max(self.region.top + 4)
        } else {
            self.region = self.region.moved(delta, bounds)
        }
    }
    pub fn confirm(&self, bounds: Area) -> Option<Area> {
        (self.drag.is_none() && self.region.fits(bounds)).then_some(self.region)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const B: Area = Area {
        left: -1920,
        top: -200,
        right: 2560,
        bottom: 1440,
    };
    #[test]
    fn requires_completed_nonempty_selection() {
        let mut s = Selection::default();
        assert_eq!(s.confirm(B), None);
        s.start(Point(1, 2), B);
        s.update(Point(200, 30), B);
        assert_eq!(s.confirm(B), None);
        s.update(Point(2, 3), B);
        s.finish();
        assert_eq!(s.confirm(B), None);
    }
    #[test]
    fn reverse_across_monitors_and_clip_at_edges() {
        let mut s = Selection::default();
        s.start(Point(190, 320), B);
        s.update(Point(-3000, -400), B);
        s.finish();
        let r = s.confirm(B).unwrap();
        assert_eq!(
            (r.left, r.top, r.width(), r.height()),
            (-1920, -200, 2110, 520)
        );
        s.start(Point(190, 320), B);
        s.update(Point(2559, 1439), B);
        s.finish();
        assert_eq!(s.confirm(B), Some(B));
    }
    #[test]
    fn physical_pixels_are_never_scaled_twice() {
        for percent in [100, 125, 150] {
            let mut s = Selection::default();
            s.start(Point(-1500, 0), B);
            s.update(Point(-1500 + percent * 4, percent), B);
            s.finish();
            s.start(Point(-1450, 45), B);
            s.update(Point(-3000, 1600), B);
            s.finish();
            let r = s.confirm(B).unwrap();
            assert_eq!(
                (r.left, r.bottom, r.width(), r.height()),
                (-1920, 1440, percent * 4, percent)
            );
            s.nudge(Point(1, 0), B, true);
            assert_eq!(s.region.width(), percent * 4 + 1);
        }
    }
}
