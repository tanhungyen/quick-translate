fn main() {
    println!("cargo:rerun-if-changed=credential.rc");
    let windows =
        tauri_build::WindowsAttributes::new().append_rc_content(include_str!("credential.rc"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build desktop resources");
}
