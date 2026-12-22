// 스토어 앱 (V3a, docs/허브.md 5q장): 앱 폴더(shell:AppsFolder)의 꾸러미 앱. id(AUMID)는 "꾸러미!앱"이고
// 실행 파일은 꾸러미 폴더의 AppxManifest.xml에서 읽는다. 실행 파일을 모르는 것(웹 앱 등)은 내지 않는다:
// 이름만으로는 막는 앱(터미널 등)인지 알 수 없다

use std::path::PathBuf;

use windows::core::GUID;
use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::{CoTaskMemFree, IBindCtx};
use windows::Win32::UI::Shell::{
    BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, IShellItem2,
    SHGetKnownFolderItem, KF_FLAG_DEFAULT, SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
};

use super::apps::Shortcut;
use crate::proto::exe_of_manifest;

/** System.AppUserModel.PackageInstallPath */
const INSTALL_PATH: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
    pid: 15,
};
const MAX: usize = 600;

pub(super) fn apps() -> Vec<Shortcut> {
    unsafe { read() }.unwrap_or_default()
}

unsafe fn read() -> windows::core::Result<Vec<Shortcut>> {
    let folder: IShellItem = SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)?;
    let items: IEnumShellItems = folder.BindToHandler(None::<&IBindCtx>, &BHID_EnumItems)?;
    let mut out = Vec::new();
    for _ in 0..MAX {
        let mut one = [None];
        if items.Next(&mut one, None).is_err() {
            break;
        }
        let Some(item) = one[0].take() else { break };
        out.extend(app(&item));
    }
    Ok(out)
}

unsafe fn app(item: &IShellItem) -> Option<Shortcut> {
    let id = text(item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING).ok()?);
    let (_, inner) = id.split_once('!')?;
    let name = text(item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?);
    let root = text(
        item.cast::<IShellItem2>()
            .ok()?
            .GetString(&INSTALL_PATH)
            .ok()?,
    );
    let manifest = std::fs::read_to_string(PathBuf::from(root).join("AppxManifest.xml")).ok()?;
    let app = exe_of_manifest(&manifest, inner)?;
    Some(Shortcut {
        name,
        app,
        path: PathBuf::from(format!(r"shell:AppsFolder\{id}")),
    })
}

/** 셸이 준 글을 옮기고 놓아준다 */
unsafe fn text(raw: PWSTR) -> String {
    let out = raw.to_string().unwrap_or_default();
    CoTaskMemFree(Some(raw.0 as *const _));
    out
}
