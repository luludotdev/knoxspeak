cmake_minimum_required(VERSION 3.28)

project(knoxspeak-ts
    VERSION 0.1.5
    DESCRIPTION "make the zomboid voip not suck with the power of TeamSpeak"
    LANGUAGES CXX)

set(KNOXSPEAK_AUTHOR "lulu.dev")

set(_knox_plugin_supported OFF)
if(WIN32 AND CMAKE_SIZEOF_VOID_P EQUAL 8)
    set(KNOXSPEAK_TS_PLATFORM "win64")
    set(_knox_plugin_supported ON)
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND CMAKE_SIZEOF_VOID_P EQUAL 8)
    set(KNOXSPEAK_TS_PLATFORM "linux_amd64")
    set(_knox_plugin_supported ON)
elseif(APPLE)
    set(KNOXSPEAK_TS_PLATFORM "mac")
    set(_knox_plugin_supported ON)
else()
    set(KNOXSPEAK_TS_PLATFORM "")
endif()

option(KNOXSPEAK_BUILD_PLUGIN "Build the TeamSpeak plugin" ${_knox_plugin_supported})
option(KNOXSPEAK_BUILD_TESTS "Build unit tests" ON)
if(KNOXSPEAK_BUILD_PLUGIN AND NOT _knox_plugin_supported)
    message(FATAL_ERROR "knoxspeak-ts does not support ${CMAKE_SYSTEM_NAME}. ")
endif()

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
# Static CRT so users don't need the VC++ redistributable installed.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

set(KNOXSPEAK_GIT_HASH "" CACHE STRING "Commit hash to embed in the version (default: git rev-parse HEAD)")
set(_knox_hash "${KNOXSPEAK_GIT_HASH}")
if(NOT _knox_hash)
    find_package(Git QUIET)
    if(GIT_FOUND)
        execute_process(
            COMMAND "${GIT_EXECUTABLE}" rev-parse HEAD
            WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
            OUTPUT_VARIABLE _knox_hash
            OUTPUT_STRIP_TRAILING_WHITESPACE
            ERROR_QUIET
            RESULT_VARIABLE _knox_git_result)
        if(NOT _knox_git_result EQUAL 0)
            set(_knox_hash "")
        endif()
    endif()
    # Re-run configure when the checked-out commit changes so the hash stays current.
    if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/../.git/HEAD")
        set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../.git/HEAD")
    endif()
endif()
if(_knox_hash)
    string(SUBSTRING "${_knox_hash}" 0 12 _knox_hash)
    set(KNOXSPEAK_VERSION_FULL "${PROJECT_VERSION}+g${_knox_hash}")
else()
    set(KNOXSPEAK_VERSION_FULL "${PROJECT_VERSION}+unknown")
endif()
message(STATUS "knoxspeak-ts version: ${KNOXSPEAK_VERSION_FULL}")

include(FetchContent)

# TeamSpeak 3 client plugin SDK
FetchContent_Declare(ts3sdk
    GIT_REPOSITORY https://github.com/teamspeak/ts3client-pluginsdk.git
    GIT_TAG        b2f4b8e574d13c584ba8cae0c5ab6e1a0c3048e6 # tag 26
    EXCLUDE_FROM_ALL)
FetchContent_MakeAvailable(ts3sdk)

add_library(ts3sdk INTERFACE)
target_include_directories(ts3sdk SYSTEM INTERFACE "${ts3sdk_SOURCE_DIR}/include")

add_library(knoxspeak_warnings INTERFACE)
target_compile_options(knoxspeak_warnings INTERFACE
    $<$<CXX_COMPILER_ID:MSVC>:/W4 /permissive- /utf-8 /Zc:__cplusplus /Zc:preprocessor>
    $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-Wall -Wextra -Wpedantic>)
target_compile_definitions(knoxspeak_warnings INTERFACE "$<$<PLATFORM_ID:Windows>:NOMINMAX;WIN32_LEAN_AND_MEAN>")

add_library(knoxspeak_core STATIC
    src/core/protocol.cpp
    src/core/protocol.hpp
    src/core/protocol_gen.cpp
    src/core/protocol_gen.hpp
    src/core/info_text.cpp
    src/core/info_text.hpp
    src/core/dsp.hpp)
target_include_directories(knoxspeak_core PUBLIC src)
target_link_libraries(knoxspeak_core PRIVATE knoxspeak_warnings)
set_target_properties(knoxspeak_core PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_compile_options(knoxspeak_core PRIVATE $<$<PLATFORM_ID:Linux>:-ffunction-sections -fdata-sections>)

set(KNOXSPEAK_PLATFORM_SOURCES "")
if(WIN32)
    list(APPEND KNOXSPEAK_PLATFORM_SOURCES src/plugin/ui_dispatcher.cpp src/plugin/ui_dispatcher_win32.cpp)
elseif(APPLE)
    list(APPEND KNOXSPEAK_PLATFORM_SOURCES src/plugin/ui_dispatcher.cpp src/plugin/ui_dispatcher_mac.cpp
        src/plugin/pin_image.hpp src/plugin/pin_image_posix.cpp)
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    list(APPEND KNOXSPEAK_PLATFORM_SOURCES src/plugin/ui_dispatcher.cpp src/plugin/ui_dispatcher_linux.cpp
        src/plugin/pin_image.hpp src/plugin/pin_image_posix.cpp)
endif()

if(KNOXSPEAK_BUILD_PLUGIN)
    add_library(knoxspeak_ts SHARED
        src/plugin/exports.cpp
        src/plugin/plugin.cpp
        src/plugin/plugin.hpp
        src/plugin/ipc_server.cpp
        src/plugin/ipc_server.hpp
        src/plugin/net.hpp
        src/plugin/ui_dispatcher.hpp
        ${KNOXSPEAK_PLATFORM_SOURCES}
        src/plugin/client_registry.hpp
        src/plugin/voice_snapshot.hpp
        src/plugin/version.hpp
        "${CMAKE_CURRENT_BINARY_DIR}/generated/version.cpp")
    configure_file(src/plugin/version.cpp.in "${CMAKE_CURRENT_BINARY_DIR}/generated/version.cpp" @ONLY)
    target_link_libraries(knoxspeak_ts PRIVATE knoxspeak_core ts3sdk knoxspeak_warnings
        $<$<PLATFORM_ID:Windows>:ws2_32>)
    target_compile_definitions(knoxspeak_ts PRIVATE
        KNOXSPEAK_AUTHOR="${KNOXSPEAK_AUTHOR}"
        KNOXSPEAK_DESCRIPTION="${PROJECT_DESCRIPTION}")
    set_target_properties(knoxspeak_ts PROPERTIES
        OUTPUT_NAME "knoxspeak_ts_${KNOXSPEAK_TS_PLATFORM}"
        PREFIX ""
        # export only ts3plugin_* entry points
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON)
    target_compile_options(knoxspeak_ts PRIVATE
        $<$<AND:$<CXX_COMPILER_ID:MSVC>,$<CONFIG:Release>>:/Z7>
        $<$<AND:$<PLATFORM_ID:Darwin,Linux>,$<CONFIG:Release>>:-g>)
    if(APPLE)
        add_custom_command(TARGET knoxspeak_ts POST_BUILD
            COMMAND xcrun dsymutil "$<TARGET_FILE:knoxspeak_ts>" -o "$<TARGET_FILE:knoxspeak_ts>.dSYM"
            VERBATIM)
    elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        find_package(PkgConfig REQUIRED)
        pkg_check_modules(GLIB REQUIRED IMPORTED_TARGET glib-2.0)
        target_link_libraries(knoxspeak_ts PRIVATE PkgConfig::GLIB)
        set(_knox_exports_map "${CMAKE_CURRENT_SOURCE_DIR}/src/plugin/exports_linux.map")
        target_compile_options(knoxspeak_ts PRIVATE -ffunction-sections -fdata-sections)
        target_link_options(knoxspeak_ts PRIVATE
            -static-libstdc++ -static-libgcc "-Wl,--version-script=${_knox_exports_map}"
            -Wl,--no-undefined -Wl,--as-needed -Wl,--gc-sections)
        set_property(TARGET knoxspeak_ts APPEND PROPERTY LINK_DEPENDS "${_knox_exports_map}")
        add_custom_command(TARGET knoxspeak_ts POST_BUILD
            COMMAND "${CMAKE_OBJCOPY}" --only-keep-debug --compress-debug-sections=zlib
                    "$<TARGET_FILE:knoxspeak_ts>" "$<TARGET_FILE:knoxspeak_ts>.debug"
            COMMAND "${CMAKE_OBJCOPY}" --strip-debug --strip-unneeded
                    "--add-gnu-debuglink=$<TARGET_FILE:knoxspeak_ts>.debug" "$<TARGET_FILE:knoxspeak_ts>"
            VERBATIM)
    endif()
    target_link_options(knoxspeak_ts PRIVATE
        $<$<AND:$<CXX_COMPILER_ID:MSVC>,$<CONFIG:Release>>:/DEBUG /OPT:REF /OPT:ICF>)

    set(KNOXSPEAK_PKG_DIR "${CMAKE_BINARY_DIR}/package")
    set(KNOXSPEAK_PKG_FILE "${CMAKE_BINARY_DIR}/knoxspeak.ts3_plugin")
    configure_file(package/package.ini.in "${KNOXSPEAK_PKG_DIR}/package.ini" @ONLY NEWLINE_STYLE LF)
    add_custom_target(package_ts3
        COMMAND ${CMAKE_COMMAND} -E make_directory "${KNOXSPEAK_PKG_DIR}/plugins"
        COMMAND ${CMAKE_COMMAND} -E copy "$<TARGET_FILE:knoxspeak_ts>" "${KNOXSPEAK_PKG_DIR}/plugins/"
        COMMAND ${CMAKE_COMMAND} -E chdir "${KNOXSPEAK_PKG_DIR}"
                ${CMAKE_COMMAND} -E tar cf "${KNOXSPEAK_PKG_FILE}" --format=zip package.ini plugins
        DEPENDS knoxspeak_ts
        COMMENT "Packaging knoxspeak.ts3_plugin")
endif()

if(KNOXSPEAK_BUILD_TESTS)
    enable_testing()
    FetchContent_Declare(Catch2
        GIT_REPOSITORY https://github.com/catchorg/Catch2.git
        GIT_TAG        v3.16.1
        GIT_SHALLOW    TRUE
        EXCLUDE_FROM_ALL)
    FetchContent_MakeAvailable(Catch2)

    add_executable(knoxspeak_tests
        tests/test_info_text.cpp
        tests/test_dsp.cpp
        tests/test_protocol_gen.cpp)
    if(WIN32)
        target_sources(knoxspeak_tests PRIVATE tests/test_ui_dispatcher.cpp ${KNOXSPEAK_PLATFORM_SOURCES})
    endif()
    target_link_libraries(knoxspeak_tests PRIVATE knoxspeak_core knoxspeak_warnings Catch2::Catch2WithMain)

    include(Catch)
    catch_discover_tests(knoxspeak_tests ADD_TAGS_AS_LABELS)
endif()
