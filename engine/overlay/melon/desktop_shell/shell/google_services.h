// The Google services Settings ▸ Privacy switches that the engine itself needs to know about on Windows and Linux
// (macOS Browser/GoogleServices.swift): the build's Safe Browsing key, and Widevine, Google's DRM module, taken from a
// Google Chrome installed on this computer as the Mac takes it (melon_engine.mm RegisterWidevineFromInstalledChrome), or
// on Windows from Microsoft Edge when there is no Chrome.
#ifndef MELON_DESKTOP_SHELL_SHELL_GOOGLE_SERVICES_H_
#define MELON_DESKTOP_SHELL_SHELL_GOOGLE_SERVICES_H_

#include <string>
#include <vector>

namespace content {
struct CdmInfo;
}

namespace melon {

// The Safe Browsing API key the build carries (safebrowsing.key beside the program, written by
// tooling/safe-browsing-key.sh from MELON_SAFE_BROWSING_KEY), or MELON_SAFE_BROWSING_KEY at run time. Empty = none, and
// Google Safe Browsing isn't offered.
const std::string& SafeBrowsingKey();

// Settings ▸ Privacy ▸ Play protected video (Widevine): on unless switched off; it applies from the next start.
bool WidevineEnabled();
void SetWidevineEnabled(bool enabled);

// Registers the newest Widevine module of an installed browser (see above), when the setting allows it. Called while Chromium
// collects its content decryption modules, in the browser process and (on Linux) before the zygote's sandbox.
void AddInstalledWidevine(std::vector<content::CdmInfo>* cdms);

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_SHELL_GOOGLE_SERVICES_H_
