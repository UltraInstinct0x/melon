// Chrome Web Store pages in a Melon tab (Windows and Linux; the macOS engine has the same in melon_engine.mm).
//
// A bare WebContents has no chrome.webstorePrivate, so the Store shows "Switch to Chrome" and a disabled "Add to
// Chrome". On Store pages this observer (1) presents the Google Chrome brand to the Store (UA + client hints, for that
// page only), and (2) injects a script that renames and enables the button and reports a click through a title
// sentinel; the browser then installs (or removes) the extension itself.
#ifndef MELON_DESKTOP_SHELL_SHELL_WEBSTORE_HOOK_H_
#define MELON_DESKTOP_SHELL_SHELL_WEBSTORE_HOOK_H_

#include <string>

#include "base/functional/callback.h"
#include "content/public/browser/web_contents_observer.h"

namespace melon {

class WebStoreHook : public content::WebContentsObserver {
 public:
  WebStoreHook(content::WebContents* contents,
               base::RepeatingCallback<void(const std::string&)> on_install,
               base::RepeatingCallback<void(const std::string&)> on_remove,
               base::RepeatingCallback<bool(const std::string&)> is_installed);
  ~WebStoreHook() override;

  // content::WebContentsObserver:
  void DocumentOnLoadCompletedInPrimaryMainFrame() override;
  void DidStartNavigation(content::NavigationHandle* handle) override;
  void DidFinishNavigation(content::NavigationHandle* handle) override;
  void TitleWasSet(content::NavigationEntry* entry) override;

 private:
  void MaybeInject();

  base::RepeatingCallback<void(const std::string&)> on_install_;
  base::RepeatingCallback<void(const std::string&)> on_remove_;
  base::RepeatingCallback<bool(const std::string&)> is_installed_;
};

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_SHELL_WEBSTORE_HOOK_H_
