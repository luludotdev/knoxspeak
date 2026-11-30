#pragma once

#include "core/protocol.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <utility>
#include <vector>

namespace knoxspeak {

using Clock = std::chrono::steady_clock;

[[nodiscard]] inline std::uint64_t clientKey(std::uint64_t schid, std::uint16_t clientId) {
    return (schid << 16) | clientId;
}
[[nodiscard]] inline std::uint64_t serverOf(std::uint64_t key) {
    return key >> 16;
}
[[nodiscard]] inline std::uint16_t clientOf(std::uint64_t key) {
    return static_cast<std::uint16_t>(key & 0xFFFF);
}

struct VoiceSnapshot {
    Clock::time_point committedAt{};
    std::unordered_map<std::uint64_t, proto::VoiceParams> clients;
};

// stale snapshot lifetime
inline constexpr auto kSnapshotTtl = std::chrono::seconds(2);

// audio thread must never free a snapshot (frees a whole map)
// macos c stdlib has no std::atomic<std::shared_ptr> so use a spinlock
class SnapshotSlot {
  public:
    void publish(std::shared_ptr<const VoiceSnapshot> s) {
        {
            SpinLock lock(busy_);
            slot_.swap(s);
        }
        std::scoped_lock lock(retiredMutex_);
        if (s) {
            retired_.push_back(std::move(s));
        }
        std::erase_if(retired_, [](const auto& p) { return p.use_count() == 1; });
    }
    [[nodiscard]] std::shared_ptr<const VoiceSnapshot> load() const {
        SpinLock lock(busy_);
        return slot_;
    }

  private:
    class SpinLock {
      public:
        explicit SpinLock(std::atomic_flag& f) : f_(f) {
            while (f_.test_and_set(std::memory_order_acquire)) {
            }
        }
        ~SpinLock() { f_.clear(std::memory_order_release); }
        SpinLock(const SpinLock&) = delete;
        SpinLock& operator=(const SpinLock&) = delete;

      private:
        std::atomic_flag& f_;
    };

    mutable std::atomic_flag busy_; // clear by default since C++20
    std::shared_ptr<const VoiceSnapshot> slot_;
    std::mutex retiredMutex_; // publishers only; never taken by the audio thread
    std::vector<std::shared_ptr<const VoiceSnapshot>> retired_;
};

} // namespace knoxspeak
