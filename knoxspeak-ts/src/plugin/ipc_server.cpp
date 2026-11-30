#include "core/protocol.hpp"

#include "plugin/ipc_server.hpp"
#include "plugin/net.hpp"

#include <array>
#include <format>
#include <utility>

namespace knoxspeak {
namespace {

constexpr auto kInvalid = static_cast<std::uintptr_t>(net::kInvalid);

net::Socket sock(std::uintptr_t s) {
    return static_cast<net::Socket>(s);
}

void closeSocket(std::uintptr_t& s) {
    if (s != kInvalid) {
        net::close(sock(s));
        s = kInvalid;
    }
}

} // namespace

IpcServer::IpcServer(std::uint16_t port, Callbacks callbacks)
    : port_(port), cb_(std::move(callbacks)), client_(kInvalid) {}

IpcServer::~IpcServer() {
    stop();
}

void IpcServer::start() {
    if (!thread_.joinable()) {
        thread_ = std::jthread([this](std::stop_token st) { run(st); });
    }
}

void IpcServer::stop() {
    if (thread_.joinable()) {
        thread_.request_stop();
        thread_.join();
    }
}

void IpcServer::send(std::string_view line) {
    std::scoped_lock lock(sendMutex_);
    if (client_ == kInvalid) {
        return;
    }
    while (!line.empty()) {
        const int n = net::send(sock(client_), line.data(), line.size());
        if (n < 0 && net::interrupted()) {
            continue;
        }
        if (n <= 0) {
            // read loop will catch this
            return;
        }
        line.remove_prefix(static_cast<std::size_t>(n));
    }
}

void IpcServer::run(std::stop_token stop) {
    const auto& log = cb_.onLog;

    if (!net::startup()) {
        log("socket startup failed");
        return;
    }

    auto listener = static_cast<std::uintptr_t>(::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP));
    if (listener == kInvalid) {
        log(std::format("socket() failed: {}", net::lastError()));
        net::cleanup();
        return;
    }

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port_);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK); // loopback only, never exposed to the network

    net::prepareListener(sock(listener));

    if (::bind(sock(listener), reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
        ::listen(sock(listener), 1) != 0) {
        log(std::format("bind/listen on 127.0.0.1:{} failed: {}", port_, net::lastError()));
        closeSocket(listener);
        net::cleanup();
        return;
    }
    log(std::format("listening on 127.0.0.1:{}", port_));

    proto::LineSplitter splitter;
    std::array<char, 4096> buf{};

    auto dropClient = [&] {
        bool had = false;
        {
            std::scoped_lock lock(sendMutex_);
            had = client_ != kInvalid;
            closeSocket(client_);
        }
        splitter.reset();
        if (had) {
            cb_.onDisconnected();
        }
    };

    while (!stop.stop_requested()) {
        fd_set readSet;
        FD_ZERO(&readSet);
        FD_SET(sock(listener), &readSet);
        std::uintptr_t client;
        {
            std::scoped_lock lock(sendMutex_);
            client = client_;
        }
        if (client != kInvalid) {
            FD_SET(sock(client), &readSet);
        }

        timeval tv{0, 200'000}; // wake regularly to observe stop requests
        const net::Socket highest = client != kInvalid && sock(client) > sock(listener) ? sock(client) : sock(listener);
        const int ready = ::select(net::selectWidth(highest), &readSet, nullptr, nullptr, &tv);
        if (ready < 0) {
            if (net::interrupted()) {
                continue;
            }
            log(std::format("select failed: {}", net::lastError()));
            break;
        }
        if (ready == 0) {
            continue;
        }

        if (FD_ISSET(sock(listener), &readSet)) {
            auto incoming = static_cast<std::uintptr_t>(::accept(sock(listener), nullptr, nullptr));
            if (incoming != kInvalid) {
                dropClient(); // newest connection wins
                net::prepareClient(sock(incoming));
                {
                    std::scoped_lock lock(sendMutex_);
                    client_ = incoming;
                    client = incoming;
                }
                cb_.onConnected();
            }
        }

        if (client != kInvalid && FD_ISSET(sock(client), &readSet)) {
            const int n = net::recv(sock(client), buf.data(), buf.size());
            if (n < 0 && net::interrupted()) {
                continue;
            }
            if (n <= 0) {
                dropClient();
                continue;
            }
            if (!splitter.append(std::string_view(buf.data(), static_cast<std::size_t>(n)), cb_.onLine)) {
                log("line too long; dropping game connection");
                dropClient();
            }
        }
    }

    dropClient();
    closeSocket(listener);
    net::cleanup();
}

} // namespace knoxspeak
