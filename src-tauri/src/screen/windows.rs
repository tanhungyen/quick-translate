use super::selection::{Area, Point, Selection};
use std::ptr::{null, null_mut};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::*,
        Graphics::{Dwm::DwmFlush, Gdi::*},
        System::LibraryLoader::GetModuleHandleW,
        UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
};

const CANCEL: u32 = WM_APP + 7;
const HOLE: u32 = 0x00ff00ff;
const ERROR: &str = "screenFailed";
const FOCUS_ERROR: &str = "screenFocusFailed";
const CLASS: *const u16 = w!("QuickTranslateRegion");

// No WebView-supplied coordinates. Cancel if the desktop layout or input focus changes.
unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_CLOSE | WM_KILLFOCUS | WM_DISPLAYCHANGE | WM_CAPTURECHANGED | WM_CANCELMODE => {
            PostMessageW(hwnd, CANCEL, 0, 0);
            0
        }
        WM_ERASEBKGND => 1,
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}
unsafe fn desktop() -> Area {
    let left = GetSystemMetrics(SM_XVIRTUALSCREEN);
    let top = GetSystemMetrics(SM_YVIRTUALSCREEN);
    Area {
        left,
        top,
        right: left + GetSystemMetrics(SM_CXVIRTUALSCREEN),
        bottom: top + GetSystemMetrics(SM_CYVIRTUALSCREEN),
    }
}
unsafe fn fill(dc: HDC, r: RECT, color: u32) {
    let brush = CreateSolidBrush(color);
    FillRect(dc, &r, brush);
    DeleteObject(brush);
}
unsafe fn paint(hwnd: HWND, b: Area, r: Area, hint: &str) {
    let mut ps = PAINTSTRUCT::default();
    let dc = BeginPaint(hwnd, &mut ps);
    if dc.is_null() {
        return;
    }
    let mut a = RECT {
        left: r.left - b.left,
        top: r.top - b.top,
        right: r.right - b.left,
        bottom: r.bottom - b.top,
    };
    let mut label = hint.to_owned();
    if r.width() > 0 && r.height() > 0 {
        fill(dc, a, HOLE);
        ExcludeClipRect(dc, a.left, a.top, a.right, a.bottom);
        label = format!("{} × {}   •   {}", r.width(), r.height(), hint);
    }
    fill(
        dc,
        RECT {
            left: 0,
            top: 0,
            right: b.width(),
            bottom: b.height(),
        },
        0x201209,
    );
    if r.width() > 0 && r.height() > 0 {
        InflateRect(&mut a, 2, 2);
        fill(dc, a, 0xfff4aa);
        for x in [a.left, a.right] {
            for y in [a.top, a.bottom] {
                fill(
                    dc,
                    RECT {
                        left: x - 4,
                        right: x + 4,
                        top: y - 4,
                        bottom: y + 4,
                    },
                    0xffffff,
                )
            }
        }
        SelectClipRgn(dc, null_mut());
    }
    let mut m = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let mut cursor = POINT::default();
    GetCursorPos(&mut cursor);
    if GetMonitorInfoW(MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST), &mut m) != 0 {
        let mon = m.rcMonitor;
        let x = (mon.left + mon.right) / 2 - b.left;
        let mut y = mon.top - b.top + 24;
        if r.height() > 0 && a.top < y + 48 && a.bottom > y {
            y = mon.bottom - b.top - 68
        }
        let mut text: Vec<u16> = label.encode_utf16().collect();
        let font = CreateFontW(
            -18,
            0,
            0,
            0,
            600,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            0,
            0,
            ANTIALIASED_QUALITY as u32,
            0,
            w!("Segoe UI"),
        );
        let old = SelectObject(dc, font);
        let mut size = SIZE::default();
        GetTextExtentPoint32W(dc, text.as_ptr(), text.len() as i32, &mut size);
        let mut rect = RECT {
            left: x - size.cx / 2 - 18,
            right: x + size.cx / 2 + 18,
            top: y,
            bottom: y + 44,
        };
        fill(dc, rect, 0x231709);
        SetTextColor(dc, 0xffffff);
        SetBkMode(dc, TRANSPARENT as i32);
        DrawTextW(
            dc,
            text.as_mut_ptr(),
            text.len() as i32,
            &mut rect,
            DT_SINGLELINE | DT_CENTER | DT_VCENTER | DT_NOPREFIX,
        );
        SelectObject(dc, old);
        DeleteObject(font);
    }
    EndPaint(hwnd, &ps);
}
unsafe fn select(hwnd: HWND, b: Area, hint: &str) -> Result<Option<Area>, &'static str> {
    let mut s = Selection::default();
    if SetLayeredWindowAttributes(hwnd, HOLE, 161, LWA_ALPHA | LWA_COLORKEY) == 0 {
        return Err(ERROR);
    }
    ShowWindow(hwnd, SW_SHOW);
    SetForegroundWindow(hwnd);
    // Activation may be queued for this input thread. Process pending messages
    // before checking focus or trying to capture the mouse.
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(240);
    while GetForegroundWindow() != hwnd && std::time::Instant::now() < deadline {
        let mut msg = MSG::default();
        if PeekMessageW(&mut msg, hwnd, 0, 0, PM_REMOVE) != 0 {
            if matches!(msg.message, CANCEL | WM_QUIT) {
                return Ok(None);
            }
            DispatchMessageW(&msg);
        } else {
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
    }
    if GetForegroundWindow() != hwnd {
        return Err(FOCUS_ERROR);
    }
    SetFocus(hwnd);
    SetCapture(hwnd);
    if GetCapture() != hwnd {
        return Err(FOCUS_ERROR);
    }
    InvalidateRect(hwnd, null(), 0);
    loop {
        let mut msg = MSG::default();
        if GetMessageW(&mut msg, hwnd, 0, 0) <= 0 {
            return Err(ERROR);
        }
        match msg.message {
            CANCEL | WM_RBUTTONDOWN => return Ok(None),
            WM_PAINT => {
                paint(hwnd, b, s.region, hint);
                continue;
            }
            WM_LBUTTONDOWN | WM_LBUTTONUP | WM_MOUSEMOVE => {
                let p = Point(msg.pt.x, msg.pt.y);
                if msg.message == WM_LBUTTONDOWN {
                    s.start(p, b)
                } else {
                    s.update(p, b)
                }
                if msg.message == WM_LBUTTONUP {
                    s.finish()
                }
            }
            WM_KEYDOWN => match msg.wParam as u16 {
                VK_ESCAPE => return Ok(None),
                VK_RETURN => {
                    if let Some(area) = s.confirm(b) {
                        if GetForegroundWindow() != hwnd || GetCapture() != hwnd || desktop() != b {
                            return Err(ERROR);
                        }
                        return Ok(Some(area));
                    }
                }
                k @ (VK_UP | VK_DOWN | VK_RIGHT | VK_LEFT) => s.nudge(
                    Point(
                        i32::from(k == VK_RIGHT) - i32::from(k == VK_LEFT),
                        i32::from(k == VK_DOWN) - i32::from(k == VK_UP),
                    ),
                    b,
                    GetKeyState(VK_SHIFT as i32) < 0,
                ),
                _ => continue,
            },
            _ => {
                DispatchMessageW(&msg);
                continue;
            }
        }
        InvalidateRect(hwnd, null(), 0);
    }
}

// A fresh thread owns the native window, DPI context and message queue for one selection.
pub(super) fn capture(locale: &str) -> Result<Vec<u8>, &'static str> {
    let strings: serde_json::Value =
        serde_json::from_str(include_str!("../../../src/screen.json")).map_err(|_| ERROR)?;
    let hint = strings[locale]["screenOverlay"].as_str().ok_or(ERROR)?;
    unsafe {
        if SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_null() {
            return Err(ERROR);
        }
        let instance = GetModuleHandleW(null());
        let class = WNDCLASSW {
            lpfnWndProc: Some(procedure),
            hInstance: instance,
            hCursor: LoadCursorW(null_mut(), IDC_CROSS),
            lpszClassName: CLASS,
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
            return Err(ERROR);
        }
        let b = desktop();
        let hwnd = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_LAYERED,
            CLASS,
            w!("Quick Translate — Region"),
            WS_POPUP,
            b.left,
            b.top,
            b.width(),
            b.height(),
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if hwnd.is_null() {
            return Err(ERROR);
        }
        let chosen = select(hwnd, b, hint);
        ReleaseCapture();
        ShowWindow(hwnd, SW_HIDE);
        DestroyWindow(hwnd);
        let Some(area) = chosen? else {
            return Ok(Vec::new());
        };
        if DwmFlush() < 0 || desktop() != b {
            return Err(ERROR);
        }
        crop(area)
    }
}

unsafe fn crop(area: Area) -> Result<Vec<u8>, &'static str> {
    let (width, height) = (area.width(), area.height());
    if width > 8192 || height > 8192 || width * height > 24_000_000 {
        return Err("imageDimensionsError");
    }
    let source = GetDC(null_mut());
    if source.is_null() {
        return Err(ERROR);
    }
    let dest = CreateCompatibleDC(source);
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = null_mut();
    let bitmap = CreateDIBSection(source, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
    let mut rgb = Vec::new();
    if !dest.is_null() && !bitmap.is_null() && !pixels.is_null() {
        let old = SelectObject(dest, bitmap);
        // Read precisely the approved rectangle. No desktop-sized intermediate bitmap.
        if !old.is_null()
            && BitBlt(
                dest,
                0,
                0,
                width,
                height,
                source,
                area.left,
                area.top,
                SRCCOPY | CAPTUREBLT,
            ) != 0
            && GdiFlush() != 0
        {
            let bytes =
                std::slice::from_raw_parts(pixels.cast::<u8>(), (width * height * 4) as usize);
            rgb.reserve((width * height * 3) as usize);
            for p in bytes.as_chunks::<4>().0 {
                rgb.extend_from_slice(&[p[2], p[1], p[0]])
            }
        }
        SelectObject(dest, old);
    }
    DeleteObject(bitmap);
    DeleteDC(dest);
    ReleaseDC(null_mut(), source);
    if rgb.is_empty() {
        return Err(ERROR);
    }
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        encoder
            .write_header()
            .and_then(|mut writer| writer.write_image_data(&rgb))
            .map_err(|_| ERROR)?;
    }
    if png.len() > 10 * 1024 * 1024 {
        return Err("imageSizeError");
    }
    Ok(png)
}
