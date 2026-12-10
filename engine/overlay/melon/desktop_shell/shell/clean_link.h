// Copied links leave without their tracking parameters: the C++ twin of macOS LinkCleaner.swift and
// packages/shell-model/src/links.ts, for what the native shell copies itself (Little Melon, the page's context menu).
// Keep the three lists the same.
#ifndef MELON_DESKTOP_SHELL_SHELL_CLEAN_LINK_H_
#define MELON_DESKTOP_SHELL_SHELL_CLEAN_LINK_H_

#include <string>

namespace melon {

// Only parameters known to be trackers are removed; the rest of the link keeps its exact text, and anything that is
// not a web URL is returned untouched.
std::string CleanLink(const std::string& url);

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_SHELL_CLEAN_LINK_H_
