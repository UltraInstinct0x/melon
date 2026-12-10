#include "melon/desktop_shell/shell/google_services.h"

#include <optional>
#include <utility>

#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/environment.h"
#include "base/files/file_enumerator.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/logging.h"
#include "base/native_library.h"
#include "base/no_destructor.h"
#include "base/path_service.h"
#include "base/strings/string_util.h"
#include "build/build_config.h"
#include "chrome/common/chrome_paths.h"
#include "components/cdm/common/cdm_manifest.h"
#include "content/public/common/cdm_info.h"
#include "media/base/cdm_capability.h"
#include "media/cdm/cdm_paths.h"
#include "third_party/widevine/cdm/widevine_cdm_common.h"

namespace melon {

namespace {

base::FilePath WidevineOffMarker() {
  base::FilePath dir;
  base::PathService::Get(chrome::DIR_USER_DATA, &dir);
  return dir.empty() ? dir : dir.AppendASCII("Melon Widevine Off");
}

base::FilePath ModuleIn(const base::FilePath& cdm_dir) {
  return media::GetPlatformSpecificDirectory(cdm_dir).AppendASCII(base::GetNativeLibraryName(kWidevineCdmLibraryName));
}

// The folders where an installed Google Chrome keeps its WidevineCdm.
std::vector<base::FilePath> ChromeWidevineDirs() {
  std::vector<base::FilePath> dirs;
  std::optional<std::string> forced = base::Environment::Create()->GetVar("MELON_WIDEVINE_DIR");  // tests
  if (forced && !forced->empty()) {
    dirs.push_back(base::FilePath::FromUTF8Unsafe(*forced));
    return dirs;
  }
#if BUILDFLAG(IS_WIN)
  for (int key : {static_cast<int>(base::DIR_PROGRAM_FILES), static_cast<int>(base::DIR_PROGRAM_FILESX86),
                  static_cast<int>(base::DIR_LOCAL_APP_DATA)}) {
    base::FilePath root;
    if (!base::PathService::Get(key, &root)) {
      continue;
    }
    for (const char* channel : {"Chrome", "Chrome Beta", "Chrome Dev"}) {
      base::FileEnumerator versions(
          root.AppendASCII("Google").AppendASCII(channel).AppendASCII("Application"), false,
          base::FileEnumerator::DIRECTORIES);
      for (base::FilePath v = versions.Next(); !v.empty(); v = versions.Next()) {
        dirs.push_back(v.AppendASCII("WidevineCdm"));
      }
    }
  }
#else
  for (const char* app : {"/opt/google/chrome", "/opt/google/chrome-beta", "/opt/google/chrome-unstable"}) {
    dirs.push_back(base::FilePath(app).AppendASCII("WidevineCdm"));
  }
#endif
  return dirs;
}

struct Found {
  base::FilePath dir;
  media::CdmCapability capability;
};

std::optional<Found> NewestChromeWidevine() {
  std::optional<Found> best;
  for (const base::FilePath& dir : ChromeWidevineDirs()) {
    media::CdmCapability capability;
    if (!base::PathExists(ModuleIn(dir)) ||
        !ParseCdmManifestFromPath(dir.AppendASCII("manifest.json"), &capability) || !capability.version.IsValid()) {
      continue;
    }
    if (!best || capability.version > best->capability.version) {
      best = Found{dir, std::move(capability)};
    }
  }
  return best;
}

#if BUILDFLAG(IS_WIN)
// Chrome removes a version's folder when it updates, so Windows keeps its own copy, as the Mac does.
base::FilePath OwnCopy(const Found& found) {
  base::FilePath user_data;
  if (!base::PathService::Get(chrome::DIR_USER_DATA, &user_data)) {
    return found.dir;
  }
  const base::FilePath dest =
      user_data.AppendASCII("Melon Widevine").AppendASCII(found.capability.version.GetString());
  if (!base::PathExists(dest.AppendASCII("manifest.json")) || !base::PathExists(ModuleIn(dest))) {
    base::DeletePathRecursively(dest);
    // Copied beside, then moved into place: a start cut short leaves nothing half-written behind.
    const base::FilePath partial = dest.AddExtensionASCII("partial");
    base::DeletePathRecursively(partial);
    base::CreateDirectory(dest.DirName());
    if (!base::CopyDirectory(found.dir, partial, true) || !base::Move(partial, dest)) {
      LOG(WARNING) << "[Melon] WIDEVINE: couldn't copy " << found.dir << "; using Chrome's own copy";
      return found.dir;
    }
  }
  return dest;
}
#endif

}  // namespace

const std::string& SafeBrowsingKey() {
  static const base::NoDestructor<std::string> key([] {
    std::optional<std::string> env = base::Environment::Create()->GetVar("MELON_SAFE_BROWSING_KEY");
    std::string value;
    if (env) {
      value = *env;
    } else {
      base::FilePath assets;
      if (base::PathService::Get(base::DIR_ASSETS, &assets)) {
        base::ReadFileToString(assets.AppendASCII("safebrowsing.key"), &value);
      }
    }
    return std::string(base::TrimWhitespaceASCII(value, base::TRIM_ALL));
  }());
  return *key;
}

bool WidevineEnabled() {
  const base::FilePath marker = WidevineOffMarker();
  return marker.empty() || !base::PathExists(marker);
}

void SetWidevineEnabled(bool enabled) {
  const base::FilePath marker = WidevineOffMarker();
  if (marker.empty()) {
    return;
  }
  if (enabled) {
    base::DeleteFile(marker);
  } else {
    base::WriteFile(marker, "");
  }
}

void AddInstalledChromeWidevine(std::vector<content::CdmInfo>* cdms) {
  for (const content::CdmInfo& cdm : *cdms) {
    if (cdm.key_system == kWidevineKeySystem) {
      return;
    }
  }
  if (!WidevineEnabled()) {
    return;
  }
  std::optional<Found> found = NewestChromeWidevine();
  if (!found) {
    VLOG(1) << "[Melon] WIDEVINE: no installed Google Chrome with a Widevine module";
    return;
  }
#if BUILDFLAG(IS_WIN)
  const base::FilePath dir = OwnCopy(*found);
#else
  const base::FilePath dir = found->dir;
#endif
  VLOG(1) << "[Melon] WIDEVINE: " << found->capability.version.GetString() << " from " << dir;
  cdms->emplace_back(kWidevineKeySystem, content::CdmInfo::Robustness::kSoftwareSecure, std::move(found->capability),
                     /*supports_sub_key_systems=*/false, kWidevineCdmDisplayName, kWidevineCdmType, ModuleIn(dir));
}

}  // namespace melon
