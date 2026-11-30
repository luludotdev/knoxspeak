#pragma once

#include <atomic>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>

namespace knoxspeak {

class UiDispatcher {
  public:
    UiDispatcher();  // must be constructed on the TS GUI thread (from ts3plugin_init)
    ~UiDispatcher(); // same thread; pending work is dropped
    UiDispatcher(const UiDispatcher&) = delete;
    UiDispatcher& operator=(const UiDispatcher&) = delete;

    // thread-safe
    void post(std::function<void()> fn);

    [[nodiscard]] bool ok() const { return ok_; }

    struct State {
        std::atomic<bool> closing{false};
        std::mutex mutex;
        std::deque<std::function<void()>> queue;

        void drain(); // GUI thread only
    };

  private:
    void wake(); // platform: schedule state_->drain() on the GUI thread

    std::shared_ptr<State> state_ = std::make_shared<State>();
    bool ok_ = false;
    void* native_ = nullptr; // platform handle
};

} // namespace knoxspeak
