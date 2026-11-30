#include "plugin/ui_dispatcher.hpp"

#include <utility>

namespace knoxspeak {

void UiDispatcher::post(std::function<void()> fn) {
    if (state_->closing || !ok_) {
        return;
    }
    bool wasEmpty = false;
    {
        std::scoped_lock lock(state_->mutex);
        wasEmpty = state_->queue.empty();
        state_->queue.push_back(std::move(fn));
    }
    if (wasEmpty) {
        wake(); // coalesced: one wake up per batch
    }
}

void UiDispatcher::State::drain() {
    std::deque<std::function<void()>> batch;
    {
        std::scoped_lock lock(mutex);
        batch.swap(queue);
    }
    for (auto& fn : batch) {
        if (closing) {
            return;
        }
        try {
            fn();
        } catch (...) {
            // never let exceptions hit the main event loop
        }
    }
}

} // namespace knoxspeak
