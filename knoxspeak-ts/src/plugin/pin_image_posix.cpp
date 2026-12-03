#include "plugin/pin_image.hpp"

#include <dlfcn.h>

namespace knoxspeak {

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

} // namespace knoxspeak
