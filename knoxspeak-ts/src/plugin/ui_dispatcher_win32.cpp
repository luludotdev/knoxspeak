#include "plugin/ui_dispatcher.hpp"

#include <windows.h>

namespace knoxspeak {
namespace {

constexpr UINT kDrainMessage = WM_APP + 0x4B53; // "KS"
constexpr wchar_t kClassName[] = L"knoxspeak.UiDispatcher";

HINSTANCE thisModule() {
    HMODULE module = nullptr;
    ::GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                         reinterpret_cast<LPCWSTR>(&thisModule), &module);
    return module;
}

LRESULT CALLBACK wndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == kDrainMessage) {
        if (auto* state = reinterpret_cast<UiDispatcher::State*>(::GetWindowLongPtrW(hwnd, GWLP_USERDATA))) {
            state->drain();
        }
        return 0;
    }
    return ::DefWindowProcW(hwnd, msg, wp, lp);
}

} // namespace

UiDispatcher::UiDispatcher() {
    const HINSTANCE inst = thisModule();
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = &wndProc;
    wc.hInstance = inst;
    wc.lpszClassName = kClassName;
    ::RegisterClassExW(&wc); // fails harmlessly if a previous load already registered it

    HWND hwnd = ::CreateWindowExW(0, kClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, inst, nullptr);
    if (hwnd) {
        ::SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(state_.get()));
        native_ = hwnd;
        ok_ = true;
    }
}

UiDispatcher::~UiDispatcher() {
    state_->closing = true;
    if (native_) {
        ::SetWindowLongPtrW(static_cast<HWND>(native_), GWLP_USERDATA, 0);
        ::DestroyWindow(static_cast<HWND>(native_));
        native_ = nullptr;
    }
    ::UnregisterClassW(kClassName, thisModule());
    std::scoped_lock lock(state_->mutex);
    state_->queue.clear();
}

void UiDispatcher::wake() {
    ::PostMessageW(static_cast<HWND>(native_), kDrainMessage, 0, 0);
}

} // namespace knoxspeak
