#include "plugin/pin_image.hpp"
#include "plugin/ui_dispatcher.hpp"

#include <glib.h>
#include <unistd.h>

namespace knoxspeak {
namespace {

using StateRef = std::shared_ptr<UiDispatcher::State>;

gboolean drainOnMain(gpointer ctx) {
    (*static_cast<StateRef*>(ctx))->drain();
    return G_SOURCE_REMOVE;
}

void freeState(gpointer ctx) {
    delete static_cast<StateRef*>(ctx);
}

} // namespace

UiDispatcher::UiDispatcher() {
    if (::gettid() == ::getpid()) {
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
    ::g_idle_add_full(G_PRIORITY_DEFAULT, &drainOnMain, new StateRef(state_), &freeState);
}

} // namespace knoxspeak
