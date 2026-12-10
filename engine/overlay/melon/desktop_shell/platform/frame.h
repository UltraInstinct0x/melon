// The window frame a platform gives the shell's window. The shell draws all of its own chrome (title strip, buttons), so the
// frame only supplies what the system does not: on Linux the client-side decoration (rounded corners, shadow, tiled and
// maximized states), where nothing draws a frame for a window that asked for none.
#ifndef MELON_DESKTOP_SHELL_PLATFORM_FRAME_H_
#define MELON_DESKTOP_SHELL_PLATFORM_FRAME_H_

#include <memory>

#include "base/functional/callback.h"
#include "build/build_config.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/widget/widget.h"

namespace views {
class FrameView;
}  // namespace views

namespace melon {

// Which part of the client area `point` (client coordinates) is: HTCAPTION to drag the window, HTCLIENT otherwise.
using FrameHitTest = base::RepeatingCallback<int(const gfx::Point& point)>;

#if BUILDFLAG(IS_LINUX)
// A frame for a window with no standard frame: a shadow and rounded corners around the client area (square when maximized,
// fullscreen or tiled), resize edges in the shadow, `hit_test` inside.
std::unique_ptr<views::FrameView> CreateClientDecoratedFrameView(views::Widget* widget,
                                                                 FrameHitTest hit_test,
                                                                 gfx::Size min_client_size);
#endif

#if BUILDFLAG(IS_WIN)
// Gives the window about to be made from `params` a host that maximizes it to the work area exactly.
void UseShellWindowHost(views::Widget* widget, views::Widget::InitParams& params);
#endif

// The pointer's button is held on a part of the UI that moves the window (the sidebar's blank space): the system's own
// window move takes over from here, with its snapping.
void StartWindowMove(views::Widget* widget);

#if BUILDFLAG(IS_WIN)
// The same for the left edge's resize, pressed on the UI while it holds that edge (the hidden sidebar's reveal).
void StartWindowResizeLeft(views::Widget* widget);
#endif

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_PLATFORM_FRAME_H_
