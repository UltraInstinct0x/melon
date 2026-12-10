// What page translation needs from the engine on Windows and Linux. The logic is the shell UI's (apps/shell-ui
// translator.ts, a port of macOS Browser/PageTranslator.swift); here: running its page scripts in a world the page can't
// reach, telling a page's language on this computer (CLD3), and the request to Google Translate.
#ifndef MELON_DESKTOP_SHELL_SHELL_PAGE_TRANSLATE_H_
#define MELON_DESKTOP_SHELL_SHELL_PAGE_TRANSLATE_H_

#include "base/functional/callback.h"
#include "base/values.h"

namespace content {
class WebContents;
}

namespace melon {

// Commands "translate.eval" (page, id, code), "translate.detect" (id, text) and "translate.request" (id, segments,
// target); each answers with the same id. `page` is the command's page, or null.
void HandlePageTranslate(const base::DictValue& command,
                         content::WebContents* page,
                         const base::RepeatingCallback<void(base::DictValue)>& send);

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_SHELL_PAGE_TRANSLATE_H_
