#pragma once

// The message codec (structs, parseGameMessage, encode*, kVersion) is generated: see protocol_gen.hpp and knoxspeak-proto.
#include "core/protocol_gen.hpp"

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>

namespace knoxspeak::proto {

struct VoiceParams {
    float gain = 0.0f;    // [0,1]
    float muffle = 0.0f;  // [0,1], 0 = clear
    float pan = 0.0f;     // [-1,1], left..right
    bool radio = false;   // heard through a radio: apply the radio effect instead of muffle
    float quality = 1.0f; // radio signal [0,1]; static grows as it drops (cutoff is decided by the game)
    float pickupMuffle =
        0.0f; // radio only: how muffled the sender is at their radio's mic, applied before the radio effect
};

// user facing explanation when the games HELLO has a different protocol version
[[nodiscard]] std::string mismatchText(int gameVersion, std::string_view modVersion);

using FrameMap = std::unordered_map<std::string, VoiceParams>;

// assemble a complete frame from FRAME / VOX / RVOX / ENDFRAME messages
class FrameAssembler {
  public:
    std::optional<FrameMap> feed(const GameMessage& msg);
    void reset();

  private:
    std::optional<std::uint32_t> openSeq_;
    FrameMap pending_;
};

class LineSplitter {
  public:
    bool append(std::string_view bytes, const std::function<void(std::string_view)>& onLine);
    void reset() { buffer_.clear(); }

  private:
    std::string buffer_;
};

} // namespace knoxspeak::proto
