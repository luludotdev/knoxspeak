#include "plugin/pin_image.hpp"
#include "plugin/ui_dispatcher.hpp"

#include <dispatch/dispatch.h>
#include <pthread.h>

namespace knoxspeak {
namespace {

void drainOnMain(void* ctx) {
    const std::unique_ptr<std::shared_ptr<UiDispatcher::State>> state(static_cast<std::shared_ptr<UiDispatcher::State>*>(ctx));
    (*state)->drain();
}

} // namespace

UiDispatcher::UiDispatcher() {
    if (::pthread_main_np() != 0) {
        pinImage();
        ok_ = true;
    }
}

UiDispatcher::~UiDispatcher() {
    state_->closing = true;
    std::scoped_lock lock(state_->mutex);
    state_->queue.clear();
}

void UiDispatcher::wake() {
    ::dispatch_async_f(::dispatch_get_main_queue(), new std::shared_ptr<State>(state_), &drainOnMain);
}

} // namespace knoxspeak
