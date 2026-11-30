#pragma once

// crossplatform socket abstraction

#include <cstddef>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <cerrno>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace knoxspeak::net {

inline void setIntOption(auto s, int level, int name, int value) {
    ::setsockopt(s, level, name, reinterpret_cast<const char*>(&value), sizeof(value));
}

#ifdef _WIN32
using Socket = SOCKET;
inline constexpr Socket kInvalid = INVALID_SOCKET;
inline constexpr int kSendFlags = 0;

inline bool startup() {
    WSADATA wsa{};
    return ::WSAStartup(MAKEWORD(2, 2), &wsa) == 0;
}
inline void cleanup() { ::WSACleanup(); }
inline int lastError() { return ::WSAGetLastError(); }
inline bool interrupted() { return false; }
inline void close(Socket s) { ::closesocket(s); }
inline int selectWidth(Socket) { return 0; } // ignored by winsock
inline void prepareListener(Socket s) { setIntOption(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, 1); }
#else
using Socket = int;
inline constexpr Socket kInvalid = -1;
#ifdef MSG_NOSIGNAL
inline constexpr int kSendFlags = MSG_NOSIGNAL; // linux: no SIGPIPE (kills TS) when the game vanishes mid send
#else
inline constexpr int kSendFlags = 0; // macos: SO_NOSIGPIPE in prepareClient instead
#endif

inline bool startup() { return true; }
inline void cleanup() {}
inline int lastError() { return errno; }
inline bool interrupted() { return errno == EINTR; } // a signal cut the call short, retry
inline void close(Socket s) { ::close(s); }
inline int selectWidth(Socket highest) { return highest + 1; }
inline void prepareListener(Socket s) { setIntOption(s, SOL_SOCKET, SO_REUSEADDR, 1); }
#endif

inline void prepareClient(Socket s) {
    setIntOption(s, IPPROTO_TCP, TCP_NODELAY, 1);
#ifdef SO_NOSIGPIPE
    setIntOption(s, SOL_SOCKET, SO_NOSIGPIPE, 1);
#endif
}

inline int send(Socket s, const char* data, std::size_t len) {
    return static_cast<int>(::send(s, data, static_cast<int>(len), kSendFlags));
}
inline int recv(Socket s, char* data, std::size_t len) {
    return static_cast<int>(::recv(s, data, static_cast<int>(len), 0));
}

} // namespace knoxspeak::net
