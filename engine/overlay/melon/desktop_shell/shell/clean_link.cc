#include "melon/desktop_shell/shell/clean_link.h"

#include <cstddef>
#include <string_view>

namespace melon {

namespace {

// Dropped on every site. Space-separated, with a space at each end so that a whole name can be looked for.
constexpr std::string_view kNames =
    " fbclid gclid gclsrc dclid gbraid wbraid gad_source gad_campaignid msclkid yclid"
    " twclid ttclid li_fat_id epik rdt_cid scid irclickid srsltid"
    " mc_cid mc_eid _hsenc _hsmi __hssc __hstc __hsfp hsctatracking mkt_tok"
    " vero_id vero_conv _kx ml_subscriber ml_subscriber_hash oly_anon_id oly_enc_id"
    " rb_clickid s_cid wickedid ck_subscriber_id"
    " igshid igsh _ga _gl ref_src ref_url trk trkCampaign sc_campaign"
    " sc_channel sc_content sc_medium sc_outcome sc_geo sc_country ";
constexpr std::string_view kPrefixes[] = {"utm_", "pk_", "piwik_", "mtm_", "hsa_", "stm_", "itm_"};
// Tracking only on particular sites; elsewhere these may be real parameters.
constexpr struct {
  std::string_view host;
  std::string_view names;
} kPerHost[] = {
    {"amazon.", " pd_rd_r pd_rd_w pd_rd_wg pf_rd_p pf_rd_r pd_rd_i content-id spLa "},
    {"youtube.com", " feature pp si "},
    {"youtu.be", " feature pp si "},
    {"twitter.com", " s t "},
    {"x.com", " s t "},
    {"instagram.com", " img_index "},
    {"linkedin.com", " trackingId refId lipi midToken midSig trk eid "},
    {"tiktok.com", " _r _t is_from_webapp sender_device sender_web_id is_copy_url "},
    {"spotify.com", " context nd si "},
};

std::string Lower(std::string_view text) {
  std::string out(text);
  for (char& c : out) {
    if (c >= 'A' && c <= 'Z') {
      c += 'a' - 'A';
    }
  }
  return out;
}

int Hex(char c) {
  return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

std::string Decoded(std::string_view text) {
  std::string out;
  for (size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '%' && i + 2 < text.size() && Hex(text[i + 1]) >= 0 && Hex(text[i + 2]) >= 0) {
      out += static_cast<char>(Hex(text[i + 1]) * 16 + Hex(text[i + 2]));
      i += 2;
    } else {
      out += text[i];
    }
  }
  return out;
}

bool Listed(std::string_view names, const std::string& name) {
  return !name.empty() && name.find(' ') == std::string::npos &&
         names.find(" " + name + " ") != std::string_view::npos;
}

// "x.com" matches itself and its subdomains (not box.com); "amazon." matches any Amazon storefront.
bool Matches(const std::string& host, std::string_view key) {
  const std::string dotted = "." + std::string(key);
  if (key.back() == '.') {
    return host.starts_with(key) || host.find(dotted) != std::string::npos;
  }
  return host == key || host.ends_with(dotted);
}

std::string HostOf(std::string_view url) {
  url.remove_prefix(url.find("://") + 3);
  url = url.substr(0, url.find_first_of("/?#"));
  if (const size_t at = url.rfind('@'); at != std::string_view::npos) {
    url.remove_prefix(at + 1);
  }
  return Lower(url.substr(0, url.find(':')));
}

}  // namespace

std::string CleanLink(const std::string& url) {
  const std::string lower_url = Lower(url);
  const size_t question = url.find('?');
  const size_t hash = url.find('#');
  if ((!lower_url.starts_with("http://") && !lower_url.starts_with("https://")) || question == std::string::npos ||
      (hash != std::string::npos && hash < question)) {
    return url;
  }
  const std::string host = HostOf(url);
  const size_t end = hash == std::string::npos ? url.size() : hash;
  std::string kept;
  bool dropped = false;
  for (size_t start = question + 1; start <= end;) {
    size_t stop = url.find('&', start);
    if (stop == std::string::npos || stop > end) {
      stop = end;
    }
    const std::string_view item = std::string_view(url).substr(start, stop - start);
    start = stop + 1;
    if (item.empty()) {
      continue;
    }
    const std::string name = Decoded(item.substr(0, item.find('=')));
    const std::string lower = Lower(name);
    bool tracker = Listed(kNames, name) || Listed(kNames, lower);
    for (const auto& prefix : kPrefixes) {
      tracker = tracker || lower.starts_with(prefix);
    }
    for (const auto& site : kPerHost) {
      tracker = tracker || (Matches(host, site.host) && Listed(site.names, name));
    }
    if (tracker) {
      dropped = true;
    } else {
      kept += kept.empty() ? "?" : "&";
      kept += item;
    }
  }
  return dropped ? url.substr(0, question) + kept + url.substr(end) : url;
}

}  // namespace melon
