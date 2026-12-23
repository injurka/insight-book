//! GTK 3 can delay a ready WebKit frame until its fallback 60 Hz clock ticks.
//! Flush damage after normal redraws, only when the main WebView needs repainting.
use gtk::gdk::{self, prelude::MonitorExt};
use gtk::glib::{self, object::ObjectType, translate::from_glib_none};
use gtk::prelude::WidgetExt;
use std::cell::Cell;
use webkit2gtk::{
    UserContentInjectedFrames, UserContentManagerExt, UserStyleLevel, UserStyleSheet, WebView,
    WebViewExt,
};

thread_local! {
    // Only the main WebView uses this handler. GTK dispatches it on the UI thread.
    static FRAME_PENDING: Cell<bool> = const { Cell::new(false) };
}

pub fn configure(view: &WebView) {
    if std::env::var_os("INSIGHT_BOOK_BACKDROP").as_deref() != Some("1".as_ref()) {
        if let Some(manager) = view.user_content_manager() {
            manager.add_style_sheet(&UserStyleSheet::new(
                "*, *::before, *::after { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }",
                UserContentInjectedFrames::TopFrame,
                UserStyleLevel::User,
                &[],
                &[],
            ));
        }
    }

    if std::env::var_os("INSIGHT_BOOK_FAST_FRAMES").as_deref() == Some("0".as_ref()) {
        return;
    }
    view.connect_realize(attach);
    if view.is_realized() {
        attach(view);
    }
}

fn attach(view: &WebView) {
    if let Some(window) = view.window().filter(|_| view.has_window()) {
        // SAFETY: this is WebKit's own realized GdkWindow, not its parent.
        // GDK owns the handler for the lifetime of the window, with no user data.
        unsafe {
            gdk::ffi::gdk_window_set_invalidate_handler(window.as_ptr(), Some(invalidated));
        }
    }
}

unsafe extern "C" fn invalidated(
    raw: *mut gdk::ffi::GdkWindow,
    _region: *mut gtk::cairo::ffi::cairo_region_t,
) {
    if FRAME_PENDING.get() {
        return;
    }
    // SAFETY: GDK lends the window for the callback. Keep a reference for the idle.
    let window: gdk::Window = unsafe { from_glib_none(raw) };
    if !window.is_viewable() {
        return;
    }
    FRAME_PENDING.set(true);
    glib::idle_add_local_full(
        glib::Priority::from(gdk::ffi::GDK_PRIORITY_REDRAW + 1),
        move || {
            if !window.is_destroyed() && window.is_viewable() {
                let top = window.toplevel();
                let hidden = gdk::WindowState::WITHDRAWN | gdk::WindowState::ICONIFIED;
                if !top.state().intersects(hidden)
                    && top
                        .display()
                        .monitor_at_window(&top)
                        .is_some_and(|m| m.refresh_rate() > 60_000)
                {
                    // SAFETY: GTK 3 only, on its main loop, outside the invalidation callback.
                    // This processes outstanding damage without requesting another frame.
                    unsafe { gdk::ffi::gdk_window_process_updates(top.as_ptr(), 1) };
                }
            }
            FRAME_PENDING.set(false);
            glib::ControlFlow::Break
        },
    );
}
