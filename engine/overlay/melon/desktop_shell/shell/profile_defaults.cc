#include "melon/desktop_shell/shell/profile_defaults.h"

#include <memory>
#include <set>
#include <vector>

#include "base/no_destructor.h"
#include "base/values.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/browser/history_service_observer.h"
#include "base/scoped_observation.h"
#include "chrome/common/pref_names.h"
#include "components/autofill/core/common/autofill_prefs.h"
#include "components/password_manager/core/common/password_manager_pref_names.h"
#include "components/performance_manager/public/user_tuning/prefs.h"
#include "components/prefs/pref_service.h"
#include "extensions/browser/extension_util.h"
#include "extensions/common/features/feature_developer_mode_only.h"
#include "melon/desktop_shell/shell/content_blocker.h"
#include "melon/desktop_shell/shell/settings_prefs.h"
#include "third_party/blink/public/common/peerconnection/webrtc_ip_handling_policy.h"

namespace melon {

namespace {

// The tools (terminal, editor, ...) are melon:// pages; they are the app, not somewhere the person browsed.
class ToolHistoryFilter : public history::HistoryServiceObserver {
 public:
  explicit ToolHistoryFilter(history::HistoryService* history) {
    observation_.Observe(history);
  }
  void OnHistoryServiceLoaded(history::HistoryService* history) override {}
  void OnURLVisited(history::HistoryService* history,
                    const history::VisitedURLInfo& info) override {
    if (info.url_row.url().SchemeIs("melon")) {
      history->DeleteURLs(std::vector<GURL>{info.url_row.url()});
    }
  }

 private:
  base::ScopedObservation<history::HistoryService,
                          history::HistoryServiceObserver>
      observation_{this};
};

}  // namespace

void ApplyProfileDefaults(Profile* profile) {
  static base::NoDestructor<std::set<Profile*>> done;
  PrefService* prefs = profile ? profile->GetPrefs() : nullptr;
  if (!prefs || !done->insert(profile).second) {
    return;
  }
  if (history::HistoryService* history = HistoryServiceFactory::GetForProfile(
          profile, ServiceAccessType::EXPLICIT_ACCESS)) {
    static base::NoDestructor<std::vector<std::unique_ptr<ToolHistoryFilter>>>
        filters;
    filters->push_back(std::make_unique<ToolHistoryFilter>(history));
  }
  // Memory Saver on until the person says otherwise, as on the Mac: a tab hidden for hours is unloaded. Written as a
  // value, not a default, since Chrome has already read the setting by the time a profile opens.
  using performance_manager::user_tuning::prefs::kMemorySaverModeState;
  using performance_manager::user_tuning::prefs::MemorySaverModeState;
  if (PrefService* local = g_browser_process ? g_browser_process->local_state() : nullptr;
      local && !local->GetUserPrefValue(kMemorySaverModeState)) {
    local->SetInteger(kMemorySaverModeState, static_cast<int>(MemorySaverModeState::kEnabled));
  }
  if (!prefs->GetUserPrefValue(prefs::kPromptForDownload)) {
    prefs->SetBoolean(prefs::kPromptForDownload, false);
  }
  // ungoogled-chromium turns the password manager off by default; it is a core part of Melon.
  if (!prefs->GetBoolean(password_manager::prefs::kCredentialsEnableService)) {
    prefs->SetBoolean(password_manager::prefs::kCredentialsEnableService, true);
  }
  // Address and card autofill too (melon_engine.mm): on while the person has not chosen, so Chrome's save prompts and
  // filling work, and off stays off.
  for (const char* pref : {autofill::prefs::kAutofillProfileEnabled, autofill::prefs::kAutofillCreditCardEnabled}) {
    if (!prefs->GetUserPrefValue(pref)) {
      prefs->SetBoolean(pref, true);
    }
  }
  prefs->SetDefaultPrefValue(prefs::kWebRTCIPHandlingPolicy,
                             base::Value(blink::kWebRTCIPHandlingDefault));
  // Developer mode on, as on macOS (melon_engine.mm): without it Chrome disables an unpacked extension as soon as
  // Load Unpacked Extension… has installed it.
  if (!prefs->GetBoolean(prefs::kExtensionsUIDeveloperMode)) {
    prefs->SetBoolean(prefs::kExtensionsUIDeveloperMode, true);
  }
  extensions::SetCurrentDeveloperMode(extensions::util::GetBrowserContextId(profile), true);
  // Settings ▸ General ▸ Search suggestions, once the shell UI has said.
  ApplySettingsPrefs(profile);
  ApplyContentBlocker(profile);
}

}  // namespace melon
