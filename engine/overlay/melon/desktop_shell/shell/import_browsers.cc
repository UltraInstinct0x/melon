#include "melon/desktop_shell/shell/import_browsers.h"

#include <string>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/logging.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/importer/external_process_importer_host.h"
#include "chrome/browser/importer/firefox_profile_lock.h"
#include "chrome/browser/importer/importer_list.h"
#include "chrome/browser/importer/profile_writer.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/storage_partition.h"
#include "net/cookies/canonical_cookie.h"
#include "net/cookies/cookie_options.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "components/history/core/browser/history_types.h"
#include "components/password_manager/core/browser/password_form.h"
#include "components/password_manager/core/browser/password_string.h"
#include "components/user_data_importer/common/imported_bookmark_entry.h"
#include "base/strings/utf_string_conversions.h"
#include "url/gurl.h"
#include "components/user_data_importer/common/importer_data_types.h"
#include "components/user_data_importer/common/importer_type.h"

namespace melon {

namespace {

struct Item {
  const char* name;
  user_data_importer::ImportItem bit;
};
constexpr Item kItems[] = {
    {"favorites", user_data_importer::FAVORITES},
    {"history", user_data_importer::HISTORY},
    {"passwords", user_data_importer::PASSWORDS},
    {"search", user_data_importer::SEARCH_ENGINES},
    {"autofill", user_data_importer::AUTOFILL_FORM_DATA},
};

const char* KindOf(user_data_importer::ImporterType type) {
  switch (type) {
#if BUILDFLAG(IS_WIN)
    case user_data_importer::TYPE_EDGE:
      return "edge";
#endif
    case user_data_importer::TYPE_FIREFOX:
      return "firefox";
#if BUILDFLAG(IS_WIN)
    case user_data_importer::TYPE_IE:
      return "ie";
#endif
    case user_data_importer::TYPE_BOOKMARKS_FILE:
      return "file";
    default:
      return "other";
  }
}

const char* NameOf(user_data_importer::ImportItem item) {
  for (const Item& i : kItems) {
    if (i.bit == item) {
      return i.name;
    }
  }
  return "other";
}

base::Time FromMs(std::optional<double> ms) {
  return ms && *ms > 0 ? base::Time::FromMillisecondsSinceUnixEpoch(*ms) : base::Time::Now();
}

base::DictValue Event(const char* type) {
  base::DictValue event;
  event.Set("type", type);
  return event;
}

// Chrome's writer, except for bookmarks: in Melon they are a pinned folder of tabs in the Space (macOS importBookmarks),
// which the shell UI owns, so they go to it ("import.bookmarks") and not into Chromium's bookmarks.
class TabsProfileWriter : public ProfileWriter {
 public:
  TabsProfileWriter(Profile* profile, BrowserImport::Sink sink) : ProfileWriter(profile), sink_(std::move(sink)) {}

  void AddBookmarks(const std::vector<user_data_importer::ImportedBookmarkEntry>& entries,
                    const std::u16string& top_level_folder_name) override {
    base::ListValue items;
    for (const user_data_importer::ImportedBookmarkEntry& e : entries) {
      if (e.is_folder || !e.url.SchemeIsHTTPOrHTTPS()) {
        continue;
      }
      // The toolbar's own folder isn't one of ours: its contents sit at the top, as Chrome puts them on its bar.
      base::ListValue path;
      for (size_t i = e.in_toolbar && !e.path.empty() ? 1 : 0; i < e.path.size(); ++i) {
        path.Append(base::UTF16ToUTF8(e.path[i]));
      }
      items.Append(base::DictValue()
                       .Set("url", e.url.spec())
                       .Set("title", base::UTF16ToUTF8(e.title))
                       .Set("path", std::move(path)));
    }
    sink_.Run(Event("import.bookmarks").Set("items", std::move(items)));
  }

 private:
  ~TabsProfileWriter() override = default;

  BrowserImport::Sink sink_;
};

// Signed-in sites stay signed in (macOS imports Chromium's cookies the same way); returns how many were handed over.
int SetCookies(Profile* profile, const base::ListValue& list) {
  network::mojom::CookieManager* manager = profile->GetDefaultStoragePartition()->GetCookieManagerForBrowserProcess();
  net::CookieOptions options;
  options.set_include_httponly();
  options.set_same_site_cookie_context(net::CookieOptions::SameSiteCookieContext::MakeInclusive());
  int n = 0;
  for (const base::Value& v : list) {
    const base::DictValue* c = v.GetIfDict();
    const std::string* host = c ? c->FindString("host") : nullptr;
    const std::string* name = c ? c->FindString("name") : nullptr;
    const std::string* value = c ? c->FindString("value") : nullptr;
    const std::string* path = c ? c->FindString("path") : nullptr;
    if (!host || host->empty() || !name || !value || !path) {
      continue;
    }
    const bool secure = c->FindBool("secure").value_or(false);
    const bool domain = host->front() == '.';
    const GURL url(std::string(secure ? "https://" : "http://") + host->substr(domain ? 1 : 0) + *path);
    const std::string* same = c->FindString("sameSite");
    // Chromium refuses SameSite=None on a cookie that isn't Secure, which is also how Firefox writes "none said".
    net::CookieSameSite same_site = net::CookieSameSite::UNSPECIFIED;
    if (same && *same == "none" && secure) {
      same_site = net::CookieSameSite::NO_RESTRICTION;
    } else if (same && *same == "lax") {
      same_site = net::CookieSameSite::LAX_MODE;
    } else if (same && *same == "strict") {
      same_site = net::CookieSameSite::STRICT_MODE;
    }
    const double expires = c->FindDouble("expires").value_or(0);
    std::unique_ptr<net::CanonicalCookie> cookie = net::CanonicalCookie::CreateSanitizedCookie(
        url, *name, *value, domain ? *host : std::string(), *path, base::Time::Now(),
        expires > 0 ? base::Time::FromMillisecondsSinceUnixEpoch(expires) : base::Time(), base::Time::Now(), secure,
        c->FindBool("httpOnly").value_or(false), same_site, net::COOKIE_PRIORITY_DEFAULT, std::nullopt,
        /*status=*/nullptr);
    if (!cookie) {
      continue;
    }
    manager->SetCanonicalCookie(*cookie, url, options, base::DoNothing());
    ++n;
  }
  return n;
}

}  // namespace

BrowserImport::BrowserImport(Sink sink) : sink_(std::move(sink)) {}

BrowserImport::~BrowserImport() {
  if (host_) {
    host_->set_observer(nullptr);
  }
}

void BrowserImport::List() {
  list_ = std::make_unique<ImporterList>();
  list_->DetectSourceProfiles(g_browser_process->GetApplicationLocale(),
                              /*include_interactive_profiles=*/true,
                              base::BindOnce(&BrowserImport::Listed, weak_factory_.GetWeakPtr()));
}

void BrowserImport::Listed() {
  base::ListValue sources;
  for (size_t i = 0; i < list_->count(); ++i) {
    const user_data_importer::SourceProfile& source = list_->GetSourceProfileAt(i);
    base::ListValue items;
    for (const Item& item : kItems) {
      if (source.services_supported & item.bit) {
        items.Append(item.name);
      }
    }
    sources.Append(base::DictValue()
                       .Set("index", static_cast<int>(i))
                       .Set("name", source.importer_name)
                       .Set("profile", source.profile)
                       .Set("kind", KindOf(source.importer_type))
                       .Set("items", std::move(items)));
  }
  sink_.Run(Event("import.sources").Set("sources", std::move(sources)));
}

void BrowserImport::Run(Profile* profile, int index, const base::ListValue& items) {
  if (!list_ || index < 0 || static_cast<size_t>(index) >= list_->count() || !profile || host_) {
    sink_.Run(Event("import.done").Set("ok", false));
    return;
  }
  const user_data_importer::SourceProfile& source = list_->GetSourceProfileAt(index);
  uint16_t chosen = user_data_importer::NONE;
  for (const base::Value& v : items) {
    for (const Item& item : kItems) {
      if (v.is_string() && v.GetString() == item.name) {
        chosen |= item.bit;
      }
    }
  }
  chosen &= source.services_supported;
  if (!chosen) {
    sink_.Run(Event("import.done").Set("ok", false));
    return;
  }
  // Firefox holds its profile while it runs. Chrome's host would then ask "close Firefox" in a dialog of its own, which has no
  // window to sit on here, and the import would wait on it forever: say so in the UI instead.
  if (source.importer_type == user_data_importer::TYPE_FIREFOX) {
    FirefoxProfileLock lock(source.source_path);
    if (!lock.HasAcquired()) {
      sink_.Run(Event("import.done").Set("ok", false).Set("reason", "locked"));
      return;
    }
  }
  // The host deletes itself when the import ends.
  host_ = new ExternalProcessImporterHost();
  host_->set_observer(this);
  host_->StartImportSettings(source, profile, chosen, base::MakeRefCounted<TabsProfileWriter>(profile, sink_).get());
  // Nothing from it for a minute (the importer's process never started, a database that does not open) ends the run as a
  // failure rather than leaving "Working…" on the screen.
  Touch();
}

void BrowserImport::Write(Profile* profile, const base::DictValue& data) {
  if (!profile || host_) {
    sink_.Run(Event("import.done").Set("ok", false));
    return;
  }
  auto writer = base::MakeRefCounted<ProfileWriter>(profile);
  base::DictValue counts;
  if (const base::ListValue* history = data.FindList("history")) {
    history::URLRows rows;
    for (const base::Value& v : *history) {
      const base::DictValue* h = v.GetIfDict();
      const std::string* url = h ? h->FindString("url") : nullptr;
      if (!url || !GURL(*url).is_valid()) {
        continue;
      }
      history::URLRow row{GURL(*url)};
      if (const std::string* title = h->FindString("title")) {
        row.set_title(base::UTF8ToUTF16(*title));
      }
      row.set_visit_count(std::max(1, h->FindInt("visits").value_or(1)));
      row.set_typed_count(h->FindInt("typed").value_or(0));
      row.set_last_visit(FromMs(h->FindDouble("last")));
      rows.push_back(std::move(row));
    }
    counts.Set("history", static_cast<int>(rows.size()));
    writer->AddHistoryPage(rows, history::SOURCE_OS_MIGRATION_IMPORTED);
  }
  if (const base::ListValue* passwords = data.FindList("passwords")) {
    int n = 0;
    for (const base::Value& v : *passwords) {
      const base::DictValue* p = v.GetIfDict();
      const std::string* origin = p ? p->FindString("origin") : nullptr;
      const std::string* realm = p ? p->FindString("realm") : nullptr;
      const std::string* password = p ? p->FindString("password") : nullptr;
      if (!origin || !realm || !password || !GURL(*origin).is_valid()) {
        continue;
      }
      password_manager::PasswordForm form;
      form.scheme = password_manager::PasswordForm::Scheme::kHtml;
      form.url = GURL(*origin);
      form.signon_realm = *realm;
      if (const std::string* action = p->FindString("action")) {
        form.action = GURL(*action);
      }
      if (const std::string* s = p->FindString("usernameElement")) {
        form.username_element = base::UTF8ToUTF16(*s);
      }
      if (const std::string* s = p->FindString("username")) {
        form.username_value = base::UTF8ToUTF16(*s);
      }
      if (const std::string* s = p->FindString("passwordElement")) {
        form.password_element = base::UTF8ToUTF16(*s);
      }
      form.password_value = password_manager::PasswordString(base::UTF8ToUTF16(*password));
      form.date_created = base::Time::Now();
      writer->AddPasswordForm(form);
      ++n;
    }
    counts.Set("passwords", n);
  }
  if (const base::ListValue* cookies = data.FindList("cookies")) {
    counts.Set("cookies", SetCookies(profile, *cookies));
  }
  sink_.Run(Event("import.done").Set("ok", true).Set("counts", std::move(counts)));
}

void BrowserImport::Touch() {
  if (!host_) {
    return;
  }
  stall_.Start(FROM_HERE, base::Seconds(90), base::BindOnce(&BrowserImport::Stalled, weak_factory_.GetWeakPtr()));
}

void BrowserImport::Stalled() {
  if (!host_) {
    return;
  }
  LOG(ERROR) << "[Melon] the import made no progress for 90 s; stopping it";
  timed_out_ = true;
  // Cancel tells the observer the import ended (ImportEnded), which reports it.
  host_->Cancel();
}

void BrowserImport::ImportStarted() {
  Touch();
  sink_.Run(Event("import.progress").Set("phase", "started"));
}

void BrowserImport::ImportItemStarted(user_data_importer::ImportItem item) {
  Touch();
  sink_.Run(Event("import.progress").Set("phase", "item").Set("item", NameOf(item)));
}

void BrowserImport::ImportItemEnded(user_data_importer::ImportItem item) {
  Touch();
  sink_.Run(Event("import.progress").Set("phase", "itemDone").Set("item", NameOf(item)));
}

void BrowserImport::ImportEnded() {
  stall_.Stop();
  if (host_) {
    host_->set_observer(nullptr);
    host_ = nullptr;
  }
  base::DictValue done = Event("import.done").Set("ok", !timed_out_);
  if (timed_out_) {
    done.Set("reason", "timeout");
  }
  timed_out_ = false;
  sink_.Run(std::move(done));
}

}  // namespace melon
