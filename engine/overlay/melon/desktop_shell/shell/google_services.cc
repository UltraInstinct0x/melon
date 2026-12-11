#include "melon/desktop_shell/shell/google_services.h"

#include <initializer_list>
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

#if BUILDFLAG(IS_WIN)
// The WidevineCdm folders of every installed version of the given browsers, e.g. "Google\\Chrome".
std::vector<base::FilePath> VersionWidevineDirs(std::initializer_list<const char*> products) {
  std::vector<base::FilePath> dirs;
  for (int key : {static_cast<int>(base::DIR_PROGRAM_FILES), static_cast<int>(base::DIR_PROGRAM_FILESX86),
                  static_cast<int>(base::DIR_LOCAL_APP_DATA)}) {
    base::FilePath root;
    if (!base::PathService::Get(key, &root)) {
      continue;
    }
    for (const char* product : products) {
      base::FileEnumerator versions(root.AppendASCII(product).AppendASCII("Application"), false,
                                    base::FileEnumerator::DIRECTORIES);
      for (base::FilePath v = versions.Next(); !v.empty(); v = versions.Next()) {
        dirs.push_back(v.AppendASCII("WidevineCdm"));
      }
    }
  }
  return dirs;
}
#endif

// Where an installed browser keeps Google's WidevineCdm, in order of preference: Google Chrome (as the Mac takes it),
// then on Windows Microsoft Edge, which ships the same module and is on every Windows computer.
std::vector<std::vector<base::FilePath>> WidevineSources() {
  std::optional<std::string> forced = base::Environment::Create()->GetVar("MELON_WIDEVINE_DIR");  // tests
  if (forced && !forced->empty()) {
    return {{base::FilePath::FromUTF8Unsafe(*forced)}};
  }
#if BUILDFLAG(IS_WIN)
  return {VersionWidevineDirs({"Google\\Chrome", "Google\\Chrome Beta", "Google\\Chrome Dev"}),
          VersionWidevineDirs({"Microsoft\\Edge", "Microsoft\\Edge Beta", "Microsoft\\Edge Dev"})};
#else
  std::vector<base::FilePath> chrome_dirs;
  for (const char* app : {"/opt/google/chrome", "/opt/google/chrome-beta", "/opt/google/chrome-unstable"}) {
    chrome_dirs.push_back(base::FilePath(app).AppendASCII("WidevineCdm"));
  }
  return {chrome_dirs};
#endif
}

struct Found {
  base::FilePath dir;
  media::CdmCapability capability;
};

// The newest module of the most preferred browser that has one.
std::optional<Found> InstalledWidevine() {
  for (const std::vector<base::FilePath>& dirs : WidevineSources()) {
    std::optional<Found> best;
    for (const base::FilePath& dir : dirs) {
      media::CdmCapability capability;
      if (!base::PathExists(ModuleIn(dir)) ||
          !ParseCdmManifestFromPath(dir.AppendASCII("manifest.json"), &capability) || !capability.version.IsValid()) {
        continue;
      }
      if (!best || capability.version > best->capability.version) {
        best = Found{dir, std::move(capability)};
      }
    }
    if (best) {
      return best;
    }
  }
  return std::nullopt;
}

#if BUILDFLAG(IS_WIN)
// The browser removes a version's folder when it updates, so Windows keeps its own copy, as the Mac does.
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
      LOG(WARNING) << "[Melon] WIDEVINE: couldn't copy " << found.dir << "; using it where it is";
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

void AddInstalledWidevine(std::vector<content::CdmInfo>* cdms) {
  for (const content::CdmInfo& cdm : *cdms) {
    if (cdm.key_system == kWidevineKeySystem) {
      return;
    }
  }
  if (!WidevineEnabled()) {
    return;
  }
  std::optional<Found> found = InstalledWidevine();
  if (!found) {
    VLOG(1) << "[Melon] WIDEVINE: no installed browser with a Widevine module";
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
