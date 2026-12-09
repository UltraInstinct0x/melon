// The Windows side of the shell window's frame. Views draws none for it; this says how the window moves.
#include "melon/desktop_shell/platform/frame.h"

#include <windows.h>

#include "ui/views/win/hwnd_util.h"

namespace melon {

void StartWindowMove(views::Widget* widget) {
  // The button may be up again by the time the UI's message arrives.
  if (::GetAsyncKeyState(::GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) >= 0) {
    return;
  }
  HWND hwnd = views::HWNDForNativeWindow(widget->GetNativeWindow());
  POINT at;
  ::GetCursorPos(&at);
  ::ReleaseCapture();
  // The system command, not a title bar press: Views hands a press over the UI's web view to the page, not to Windows.
  ::PostMessageW(hwnd, WM_SYSCOMMAND, SC_MOVE | HTCAPTION, MAKELPARAM(at.x, at.y));
}

}  // namespace melon
