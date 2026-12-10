#include "melon/desktop_shell/shell/page_translate.h"

#include <memory>
#include <optional>
#include <string>
#include <utility>

#include "base/environment.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/browser_process.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/isolated_world_ids.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/fetch_api.mojom.h"
#include "third_party/cld_3/src/src/nnet_language_identifier.h"
#include "url/gurl.h"

namespace melon {

namespace {

using Send = base::RepeatingCallback<void(base::DictValue)>;

// Google's website-translator endpoint and the public key its element.js hands to every page that embeds it (macOS
// PageTranslator.swift).
constexpr char kEndpoint[] = "https://translate-pa.googleapis.com/v1/translateHtml";
constexpr char kApiKey[] = "AIzaSyATBXajvzQLTDHEQbcpq0Ihe0vWDHmO520";
// The translation's scripts keep their state in their own world of the page.
constexpr int kTranslateWorld = content::ISOLATED_WORLD_ID_CONTENT_END + 2;

base::DictValue Reply(const char* type, const std::string& id) {
  return base::DictValue().Set("type", type).Set("id", id);
}

std::string Str(const base::DictValue& command, const char* name) {
  const std::string* value = command.FindString(name);
  return value ? *value : std::string();
}

void Request(const std::string& id, const base::ListValue& segments, const std::string& target, const Send& send) {
  scoped_refptr<network::SharedURLLoaderFactory> factory =
      g_browser_process ? g_browser_process->shared_url_loader_factory() : nullptr;
  if (!factory) {
    send.Run(Reply("translate.translated", id));
    return;
  }
  std::optional<std::string> override_url = base::Environment::Create()->GetVar("MELON_TRANSLATE_URL");  // tests
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(override_url && !override_url->empty() ? *override_url : std::string(kEndpoint));
  request->method = "POST";
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->headers.SetHeader("X-Goog-API-Key", kApiKey);
  net::NetworkTrafficAnnotationTag annotation = net::DefineNetworkTrafficAnnotation("melon_page_translate", R"(
      semantics {
        sender: "Melon page translation"
        description: "Translates the text of a page the person asked to translate."
        trigger: "Translate Page, once Google Translate is turned on."
        data: "The page's text."
        destination: GOOGLE_OWNED_SERVICE
      }
      policy {
        cookies_allowed: NO
        setting: "Settings > Privacy > Google services > Translate pages with Google Translate (off by default)."
      })");
  base::ListValue html = segments.Clone();
  base::ListValue body;
  body.Append(base::ListValue().Append(std::move(html)).Append("auto").Append(target));
  body.Append("te_lib");
  std::string json;
  base::JSONWriter::Write(body, &json);
  std::unique_ptr<network::SimpleURLLoader> loader = network::SimpleURLLoader::Create(std::move(request), annotation);
  loader->AttachStringForUpload(json, "application/json+protobuf");
  loader->SetTimeoutDuration(base::Seconds(20));
  network::SimpleURLLoader* raw = loader.get();
  raw->DownloadToString(
      factory.get(),
      base::BindOnce(
          [](std::unique_ptr<network::SimpleURLLoader> owned, std::string id, Send send,
             std::optional<std::string> response) {
            base::DictValue reply = Reply("translate.translated", id);
            if (!response) {
              LOG(WARNING) << "[Melon] TRANSLATE: request failed (net error " << owned->NetError() << ")";
            } else if (std::optional<base::Value> v = base::JSONReader::Read(*response, base::JSON_PARSE_RFC);
                       v && v->is_list() && !v->GetList().empty() && v->GetList()[0].is_list()) {
              reply.Set("segments", v->GetList()[0].GetList().Clone());
            }
            send.Run(std::move(reply));
          },
          std::move(loader), id, send),
      8 * 1024 * 1024);
}

}  // namespace

void HandlePageTranslate(const base::DictValue& command, content::WebContents* page, const Send& send) {
  const std::string type = Str(command, "type");
  const std::string id = Str(command, "id");
  if (type == "translate.eval") {
    // Only the web page itself: never the app's own pages.
    content::RenderFrameHost* frame = page ? page->GetPrimaryMainFrame() : nullptr;
    if (!frame || !frame->IsRenderFrameLive() || !page->GetLastCommittedURL().SchemeIsHTTPOrHTTPS()) {
      send.Run(Reply("translate.result", id));
      return;
    }
    frame->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(Str(command, "code")),
        base::BindOnce(
            [](std::string id, Send send, base::Value result) {
              send.Run(Reply("translate.result", id).Set("result", std::move(result)));
            },
            id, send),
        kTranslateWorld);
  } else if (type == "translate.detect") {
    chrome_lang_id::NNetLanguageIdentifier identifier(/*min_num_bytes=*/0, /*max_num_bytes=*/4000);
    const chrome_lang_id::NNetLanguageIdentifier::Result found = identifier.FindLanguage(Str(command, "text"));
    send.Run(Reply("translate.language", id)
                 .Set("language", found.language)
                 .Set("probability", static_cast<double>(found.probability)));
  } else if (type == "translate.request") {
    const base::ListValue* segments = command.FindList("segments");
    if (segments) {
      Request(id, *segments, Str(command, "target"), send);
    } else {
      send.Run(Reply("translate.translated", id));
    }
  }
}

}  // namespace melon
