// 웹뷰가 부를 수 있는 명령은 이 둘뿐이다 (capabilities/main.json이 다시 좁힌다)
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["hub_send", "hub_open"]),
        ),
    )
    .expect("tauri build");
}
