// macOS C API 선언 (ApplicationServices · CoreGraphics · ImageIO)과 CF 값 읽기.
// AppKit · Objective-C 없이 C 함수만 부른다: 리눅스에서도 macOS 대상으로 cargo check가 된다

#![allow(non_upper_case_globals, non_snake_case, clippy::missing_safety_doc)]

use std::ffi::c_void;

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use core_foundation_sys::array::{
    CFArrayGetCount, CFArrayGetTypeID, CFArrayGetValueAtIndex, CFArrayRef,
};
use core_foundation_sys::base::{CFGetTypeID, CFTypeID, CFTypeRef};
use core_foundation_sys::data::CFDataRef;
use core_foundation_sys::dictionary::{CFDictionaryGetValue, CFDictionaryRef};
use core_foundation_sys::string::CFStringRef;

pub type AXUIElementRef = CFTypeRef;
pub type AXError = i32;
pub type CGEventRef = *mut c_void;
pub type CGEventSourceRef = *mut c_void;
pub type CGImageRef = *const c_void;

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct CGPoint {
    pub x: f64,
    pub y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct CGSize {
    pub width: f64,
    pub height: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct CGRect {
    pub origin: CGPoint,
    pub size: CGSize,
}

impl CGRect {
    pub fn center(&self) -> CGPoint {
        CGPoint {
            x: self.origin.x + self.size.width / 2.0,
            y: self.origin.y + self.size.height / 2.0,
        }
    }

    pub fn intersects(&self, o: &CGRect) -> bool {
        self.origin.x < o.origin.x + o.size.width
            && o.origin.x < self.origin.x + self.size.width
            && self.origin.y < o.origin.y + o.size.height
            && o.origin.y < self.origin.y + self.size.height
    }

    /** 두 틀이 거의 같은가 (창 짝짓기, 점 단위 2 안) */
    pub fn near(&self, o: &CGRect) -> bool {
        (self.origin.x - o.origin.x).abs() <= 2.0
            && (self.origin.y - o.origin.y).abs() <= 2.0
            && (self.size.width - o.size.width).abs() <= 2.0
            && (self.size.height - o.size.height).abs() <= 2.0
    }
}

pub const AX_ERR_INVALID: AXError = -25202;
pub const AX_ERR_CANNOT_COMPLETE: AXError = -25204;
pub const AX_ERR_ATTR_UNSUPPORTED: AXError = -25205;
pub const AX_ERR_ACTION_UNSUPPORTED: AXError = -25206;
pub const AX_ERR_NOT_IMPLEMENTED: AXError = -25208;
pub const AX_ERR_API_DISABLED: AXError = -25211;
pub const AX_ERR_NO_VALUE: AXError = -25212;

pub const AX_VALUE_POINT: u32 = 1;
pub const AX_VALUE_SIZE: u32 = 2;

/** kCGWindowListOptionAll · OnScreenOnly · ExcludeDesktopElements */
pub const WINDOWS_ALL: u32 = 0;
pub const WINDOWS_ON_SCREEN: u32 = 1 | 16;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    pub static kAXTrustedCheckOptionPrompt: CFStringRef;
    pub fn AXIsProcessTrusted() -> u8;
    pub fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> u8;
    pub fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
    pub fn AXUIElementCreateSystemWide() -> AXUIElementRef;
    pub fn AXUIElementGetTypeID() -> CFTypeID;
    pub fn AXUIElementCopyAttributeValue(
        el: AXUIElementRef,
        attr: CFStringRef,
        value: *mut CFTypeRef,
    ) -> AXError;
    pub fn AXUIElementCopyMultipleAttributeValues(
        el: AXUIElementRef,
        attrs: CFArrayRef,
        options: u32,
        values: *mut CFArrayRef,
    ) -> AXError;
    pub fn AXUIElementSetAttributeValue(
        el: AXUIElementRef,
        attr: CFStringRef,
        value: CFTypeRef,
    ) -> AXError;
    pub fn AXUIElementIsAttributeSettable(
        el: AXUIElementRef,
        attr: CFStringRef,
        settable: *mut u8,
    ) -> AXError;
    pub fn AXUIElementPerformAction(el: AXUIElementRef, action: CFStringRef) -> AXError;
    pub fn AXUIElementCopyActionNames(el: AXUIElementRef, names: *mut CFArrayRef) -> AXError;
    pub fn AXUIElementGetPid(el: AXUIElementRef, pid: *mut i32) -> AXError;
    pub fn AXUIElementCopyElementAtPosition(
        application: AXUIElementRef,
        x: f32,
        y: f32,
        element: *mut AXUIElementRef,
    ) -> AXError;
    pub fn AXUIElementSetMessagingTimeout(el: AXUIElementRef, seconds: f32) -> AXError;
    pub fn AXValueGetTypeID() -> CFTypeID;
    pub fn AXValueCreate(kind: u32, value: *const c_void) -> CFTypeRef;
    pub fn AXValueGetValue(value: CFTypeRef, kind: u32, out: *mut c_void) -> u8;
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    /** 어느 앱이든 비밀 입력(비밀번호 칸)을 켜 두었는가 */
    pub fn IsSecureEventInputEnabled() -> u8;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    pub fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> CFArrayRef;
    pub fn CGRectMakeWithDictionaryRepresentation(dict: CFDictionaryRef, rect: *mut CGRect)
        -> bool;
    /** 지금 로그인의 상태. 화면에 붙은 로그인이 아니면 null */
    pub fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    pub fn CGPreflightScreenCaptureAccess() -> bool;
    pub fn CGRequestScreenCaptureAccess() -> bool;
    pub fn CGPreflightPostEventAccess() -> bool;
    pub fn CGRequestPostEventAccess() -> bool;
    pub fn CGEventSourceCreate(state: i32) -> CGEventSourceRef;
    pub fn CGEventSourceFlagsState(state: i32) -> u64;
    pub fn CGEventSourceSecondsSinceLastEventType(state: i32, kind: u32) -> f64;
    pub fn CGEventCreate(source: CGEventSourceRef) -> CGEventRef;
    pub fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
    pub fn CGEventCreateKeyboardEvent(source: CGEventSourceRef, key: u16, down: bool)
        -> CGEventRef;
    pub fn CGEventCreateMouseEvent(
        source: CGEventSourceRef,
        kind: u32,
        at: CGPoint,
        button: u32,
    ) -> CGEventRef;
    pub fn CGEventCreateScrollWheelEvent2(
        source: CGEventSourceRef,
        units: u32,
        count: u32,
        wheel1: i32,
        wheel2: i32,
        wheel3: i32,
    ) -> CGEventRef;
    pub fn CGEventSetFlags(event: CGEventRef, flags: u64);
    pub fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
    pub fn CGEventKeyboardSetUnicodeString(event: CGEventRef, length: usize, text: *const u16);
    pub fn CGEventPost(tap: u32, event: CGEventRef);
    pub fn CGEventPostToPid(pid: i32, event: CGEventRef);
    pub fn CGImageGetWidth(image: CGImageRef) -> usize;
    pub fn CGImageGetHeight(image: CGImageRef) -> usize;
    pub fn CGImageRelease(image: CGImageRef);
    pub fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
    pub fn CGColorSpaceRelease(space: *mut c_void);
    pub fn CGBitmapContextCreate(
        data: *mut c_void,
        width: usize,
        height: usize,
        bits: usize,
        row: usize,
        space: *mut c_void,
        info: u32,
    ) -> *mut c_void;
    pub fn CGContextDrawImage(context: *mut c_void, rect: CGRect, image: CGImageRef);
    pub fn CGContextRelease(context: *mut c_void);
}

#[link(name = "ImageIO", kind = "framework")]
extern "C" {
    pub fn CGImageSourceCreateWithData(data: CFDataRef, options: CFDictionaryRef) -> CFTypeRef;
    pub fn CGImageSourceCreateImageAtIndex(
        source: CFTypeRef,
        index: usize,
        options: CFDictionaryRef,
    ) -> CGImageRef;
}

/** Create 규칙으로 받은 값 (null이면 None) */
pub unsafe fn take(raw: CFTypeRef) -> Option<CFType> {
    (!raw.is_null()).then(|| CFType::wrap_under_create_rule(raw))
}

/** Get 규칙으로 빌린 값 (null이면 None) */
pub unsafe fn borrow(raw: CFTypeRef) -> Option<CFType> {
    (!raw.is_null()).then(|| CFType::wrap_under_get_rule(raw))
}

pub fn text(v: &CFType) -> Option<String> {
    if let Some(s) = v.downcast::<CFString>() {
        return Some(s.to_string());
    }
    v.downcast::<CFNumber>().and_then(|n| n.to_f64()).map(|n| {
        if n.fract() == 0.0 {
            format!("{}", n as i64)
        } else {
            format!("{n}")
        }
    })
}

pub fn number(v: &CFType) -> Option<f64> {
    v.downcast::<CFNumber>().and_then(|n| n.to_f64())
}

pub fn flag(v: &CFType) -> Option<bool> {
    if let Some(b) = v.downcast::<CFBoolean>() {
        return Some(b.into());
    }
    number(v).map(|n| n != 0.0)
}

/** CFArray의 값들 (배열이 아니면 빈 것) */
pub fn items(v: &CFType) -> Vec<CFType> {
    unsafe {
        let raw = v.as_CFTypeRef();
        if CFGetTypeID(raw) != CFArrayGetTypeID() {
            return Vec::new();
        }
        let array = raw as CFArrayRef;
        (0..CFArrayGetCount(array))
            .filter_map(|i| borrow(CFArrayGetValueAtIndex(array, i)))
            .collect()
    }
}

/** 사전의 칸 하나 (키는 글자) */
pub fn entry(dict: &CFType, key: &str) -> Option<CFType> {
    let key = CFString::new(key);
    unsafe {
        borrow(CFDictionaryGetValue(
            dict.as_CFTypeRef() as CFDictionaryRef,
            key.as_concrete_TypeRef() as *const c_void,
        ))
    }
}

pub fn is_element(v: &CFType) -> bool {
    unsafe { CFGetTypeID(v.as_CFTypeRef()) == AXUIElementGetTypeID() }
}

/** 점 → AXValue */
pub fn of_point(p: CGPoint) -> Option<CFType> {
    unsafe {
        take(AXValueCreate(
            AX_VALUE_POINT,
            &p as *const _ as *const c_void,
        ))
    }
}

/** 크기 → AXValue */
pub fn of_size(s: CGSize) -> Option<CFType> {
    unsafe {
        take(AXValueCreate(
            AX_VALUE_SIZE,
            &s as *const _ as *const c_void,
        ))
    }
}

/** AXValue(점 · 크기) 읽기 */
pub fn point(v: &CFType) -> Option<CGPoint> {
    let mut p = CGPoint::default();
    unsafe {
        (CFGetTypeID(v.as_CFTypeRef()) == AXValueGetTypeID()
            && AXValueGetValue(
                v.as_CFTypeRef(),
                AX_VALUE_POINT,
                &mut p as *mut _ as *mut c_void,
            ) != 0)
            .then_some(p)
    }
}

pub fn size(v: &CFType) -> Option<CGSize> {
    let mut s = CGSize::default();
    unsafe {
        (CFGetTypeID(v.as_CFTypeRef()) == AXValueGetTypeID()
            && AXValueGetValue(
                v.as_CFTypeRef(),
                AX_VALUE_SIZE,
                &mut s as *mut _ as *mut c_void,
            ) != 0)
            .then_some(s)
    }
}
