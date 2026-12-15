#include "core/protocol.hpp"

#include <format>
#include <utility>

namespace knoxspeak::proto {

std::string mismatchText(int gameVersion, std::string_view modVersion) {
    const auto update = gameVersion < kVersion ? "update the knoxspeak mod" : "update the knoxspeak TeamSpeak plugin";
    const auto mod = modVersion.empty() ? std::string{} : std::format(" {}", sanitizeField(modVersion));
    return std::format("version mismatch: {} (mod{} speaks protocol {}, this plugin speaks {})", update, mod,
                       gameVersion, kVersion);
}

std::optional<FrameMap> FrameAssembler::feed(const GameMessage& msg) {
    if (const auto* begin = std::get_if<FrameBegin>(&msg)) {
        openSeq_ = begin->seq;
        pending_.clear();
        return std::nullopt;
    }
    if (const auto* vox = std::get_if<Voice>(&msg)) {
        if (openSeq_) {
            pending_[normalizeName(vox->username)] =
                VoiceParams{.gain = vox->gain, .muffle = vox->muffle, .pan = vox->pan};
        }
        return std::nullopt;
    }
    if (const auto* rvox = std::get_if<RadioVoice>(&msg)) {
        if (openSeq_) {
            pending_[normalizeName(rvox->username)] = VoiceParams{.gain = rvox->gain,
                                                                  .muffle = rvox->muffle,
                                                                  .pan = rvox->pan,
                                                                  .radio = true,
                                                                  .quality = rvox->quality,
                                                                  .pickupMuffle = rvox->pickupMuffle};
        }
        return std::nullopt;
    }
    if (const auto* end = std::get_if<FrameEnd>(&msg)) {
        const bool ok = openSeq_ && *openSeq_ == end->seq;
        openSeq_.reset();
        if (!ok) {
            pending_.clear();
            return std::nullopt;
        }
        return std::exchange(pending_, {});
    }
    return std::nullopt;
}

void FrameAssembler::reset() {
    openSeq_.reset();
    pending_.clear();
}

bool LineSplitter::append(std::string_view bytes, const std::function<void(std::string_view)>& onLine) {
    buffer_.append(bytes);
    std::size_t start = 0;
    for (;;) {
        const auto nl = buffer_.find('\n', start);
        if (nl == std::string::npos) {
            break;
        }
        onLine(std::string_view(buffer_).substr(start, nl - start));
        start = nl + 1;
    }
    buffer_.erase(0, start);
    return buffer_.size() <= kMaxLineBytes;
}

} // namespace knoxspeak::proto
