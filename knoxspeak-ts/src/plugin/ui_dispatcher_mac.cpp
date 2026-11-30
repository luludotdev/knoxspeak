#include "plugin/ui_dispatcher.hpp"

#include <dispatch/dispatch.h>
#include <dlfcn.h>
#include <pthread.h>

namespace knoxspeak {
namespace {

void pinImage() {
    static const bool pinned = [] {
        Dl_info info{};
        if (::dladdr(reinterpret_cast<const void*>(&pinImage), &info) == 0 || !info.dli_fname) {
            return false;
        }
        return ::dlopen(info.dli_fname, RTLD_LAZY | RTLD_NOLOAD | RTLD_NODELETE) != nullptr;
    }();
    (void)pinned;
}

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
