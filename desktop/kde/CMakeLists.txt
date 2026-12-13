cmake_minimum_required(VERSION 3.22)
project(ElfvisionPlasmoid LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")

find_package(ECM REQUIRED NO_MODULE)
list(APPEND CMAKE_MODULE_PATH "${ECM_MODULE_PATH}")
set(QT_MAJOR_VERSION 6)
include(KDEInstallDirs6)
find_package(Qt6 REQUIRED COMPONENTS Core DBus Gui Quick)
find_package(KF6CoreAddons REQUIRED)
find_package(KF6Config REQUIRED)
find_package(KF6I18n REQUIRED)
find_package(KF6Notifications REQUIRED)
find_package(KF6WindowSystem REQUIRED)
find_package(Gettext REQUIRED)
find_package(Plasma 6.4 REQUIRED)

add_library(elfvision-panel-client STATIC panelclient.cpp configclient.cpp privatebus.cpp)
set_target_properties(elfvision-panel-client PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(elfvision-panel-client PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(elfvision-panel-client PUBLIC Qt6::Core Qt6::DBus Qt6::Gui)

plasma_add_applet(io.github.dandgabr.elfvision
    CPP_SOURCES applet.cpp notifications.cpp notificationhistory.cpp themeCatalog.cpp
    QML_SOURCES main.qml QuotaCard.qml GeminiQuotaDetails.qml presentation.mjs config.qml ConfigGeneral.qml ConfigAccounts.qml ApiSetupHelp.qml ConfigAlerts.qml
        ConfigIndicator.qml ConfigPopup.qml ConfigAppearance.qml ConfigAbout.qml ConfigPresentation.qml
        PopupSurface.qml ThemePicker.qml themePresentation.mjs decorationPainting.mjs
    RESOURCES main.xml)
target_link_libraries(io.github.dandgabr.elfvision PRIVATE elfvision-panel-client Qt6::Quick
    KF6::CoreAddons KF6::ConfigCore KF6::I18n KF6::Notifications KF6::WindowSystem Plasma::Plasma)
set(elfvision_provider_icons)
foreach(provider IN ITEMS antigravity anthropic-api claude codex command-code gemini-api openai-api)
    list(APPEND elfvision_provider_icons "${CMAKE_CURRENT_SOURCE_DIR}/../../icons/${provider}-symbolic.svg")
endforeach()
ecm_target_qml_sources(io.github.dandgabr.elfvision SOURCES ${elfvision_provider_icons} PATH icons)
ecm_target_qml_sources(io.github.dandgabr.elfvision SOURCES "${CMAKE_CURRENT_SOURCE_DIR}/../../icons/theme-effects/leaves.svg")
# QML imports standard JavaScript modules from .mjs resources.
configure_file(../../lib/core/apiSetupHelp.js apiSetupHelp.mjs COPYONLY)
ecm_target_qml_sources(io.github.dandgabr.elfvision SOURCES "${CMAKE_CURRENT_BINARY_DIR}/apiSetupHelp.mjs")

include(CTest)
if(BUILD_TESTING)
    find_program(GJS_EXECUTABLE gjs)
    if(GJS_EXECUTABLE)
        add_test(NAME kde-themes COMMAND "${GJS_EXECUTABLE}" -m "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdeThemes.test.js")
        set_tests_properties(kde-themes PROPERTIES TIMEOUT 30)
    endif()
    if(TARGET Qt6::qmltestrunner)
        add_test(NAME kde-popup-surface COMMAND Qt6::qmltestrunner
            -input "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdeThemesQml")
        set_tests_properties(kde-popup-surface PROPERTIES
            TIMEOUT 30 ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_QUICK_BACKEND=software")
    endif()
    add_executable(elfvision-kde-client-test ../../tests/kdePanelClient.cpp)
    target_link_libraries(elfvision-kde-client-test PRIVATE elfvision-panel-client)
    add_test(NAME kde-panel-client COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdePanel.sh" "$<TARGET_FILE:elfvision-kde-client-test>")
    set_tests_properties(kde-panel-client PROPERTIES TIMEOUT 60)
    add_executable(elfvision-kde-config-test ../../tests/kdeConfigClient.cpp)
    target_link_libraries(elfvision-kde-config-test PRIVATE elfvision-panel-client)
    add_test(NAME kde-config-client COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdeConfig.sh" "$<TARGET_FILE:elfvision-kde-config-test>")
    set_tests_properties(kde-config-client PROPERTIES TIMEOUT 30)
    find_package(Qt6 QUIET COMPONENTS Test)
    if(TARGET Qt6::Test)
        add_executable(elfvision-kde-notifications-test ../../tests/kdeNotificationHistory.cpp notificationhistory.cpp)
        target_include_directories(elfvision-kde-notifications-test PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(elfvision-kde-notifications-test PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME kde-notification-history COMMAND elfvision-kde-notifications-test)
    endif()
    find_package(PlasmaQuick 6.4 QUIET)
    if(TARGET Qt6::Test AND TARGET Plasma::PlasmaQuick)
        add_executable(elfvision-kde-config-runtime-test ../../tests/kdeConfigRuntime.cpp)
        target_link_libraries(elfvision-kde-config-runtime-test PRIVATE
            Qt6::Quick Qt6::Test Plasma::Plasma Plasma::PlasmaQuick KF6::Package)
        add_dependencies(elfvision-kde-config-runtime-test io.github.dandgabr.elfvision)
        add_test(NAME kde-config-runtime COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdeConfigRuntime.sh"
            "$<TARGET_FILE:elfvision-kde-config-runtime-test>" "${CMAKE_LIBRARY_OUTPUT_DIRECTORY}")
        set_tests_properties(kde-config-runtime PROPERTIES TIMEOUT 45
            SKIP_REGULAR_EXPRESSION "Elfvision test requires the Plasma desktop shell and containment")
        add_test(NAME kde-theme-inventory COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdeConfigRuntime.sh"
            "$<TARGET_FILE:elfvision-kde-config-runtime-test>" "${CMAKE_LIBRARY_OUTPUT_DIRECTORY}")
        set_tests_properties(kde-theme-inventory PROPERTIES TIMEOUT 45 ENVIRONMENT "ELFVISION_KDE_THEME_INVENTORY=1"
            SKIP_REGULAR_EXPRESSION "Elfvision test requires the Plasma desktop shell and containment")
    endif()
    find_program(PLASMAWINDOWED_EXECUTABLE plasmawindowed)
    if(PLASMAWINDOWED_EXECUTABLE)
        add_test(NAME kde-plasmoid-runtime COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdePlasmoid.sh"
            "${CMAKE_LIBRARY_OUTPUT_DIRECTORY}")
        set_tests_properties(kde-plasmoid-runtime PROPERTIES TIMEOUT 70)
    endif()
endif()

set(elfvision_runtime "${KDE_INSTALL_LIBEXECDIR}/elfvision")
target_compile_definitions(io.github.dandgabr.elfvision PRIVATE
    ELFVISION_PACKAGED_THEME_ROOT="${KDE_INSTALL_FULL_LIBEXECDIR}/elfvision"
    ELFVISION_SOURCE_THEME_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../..")
target_compile_definitions(elfvision-panel-client PRIVATE
    ELFVISION_PACKAGED_LAUNCHER="${KDE_INSTALL_FULL_LIBEXECDIR}/elfvision/elfvision")

find_program(GLIB_COMPILE_SCHEMAS glib-compile-schemas REQUIRED)
set(elfvision_schema org.gnome.shell.extensions.gnome-ai-quota.gschema.xml)
set(elfvision_schema_dir "${CMAKE_CURRENT_BINARY_DIR}/schemas")
add_custom_command(OUTPUT "${elfvision_schema_dir}/gschemas.compiled"
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${elfvision_schema_dir}"
    COMMAND "${CMAKE_COMMAND}" -E copy "${CMAKE_CURRENT_SOURCE_DIR}/../../schemas/${elfvision_schema}" "${elfvision_schema_dir}"
    COMMAND "${GLIB_COMPILE_SCHEMAS}" --strict "${elfvision_schema_dir}"
    DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../../schemas/${elfvision_schema}"
    VERBATIM)
add_custom_target(elfvision-runtime-schemas ALL DEPENDS "${elfvision_schema_dir}/gschemas.compiled")

install(PROGRAMS ../../elfvision DESTINATION "${elfvision_runtime}")
install(FILES ../../tools/elfvision.js ../../tools/elfvision-accounts.js ../../tools/elfvision-tui.js
    ../../tools/import-client-ids.py DESTINATION "${elfvision_runtime}/tools")

# Install only shipped runtime types, preserving their relative paths. In a Git
# checkout the index is the inventory. Source archives carry the inventory itself.
file(REAL_PATH "${CMAKE_CURRENT_SOURCE_DIR}/../.." elfvision_source)
set(runtime_directories lib/core lib/oauth lib/providers lib/services themes/builtin licenses/fonts)
if(EXISTS "${elfvision_source}/.git")
    find_package(Git REQUIRED)
    execute_process(COMMAND "${GIT_EXECUTABLE}" ls-files --cached -- ${runtime_directories}
        WORKING_DIRECTORY "${elfvision_source}"
        OUTPUT_VARIABLE runtime_inventory COMMAND_ERROR_IS_FATAL ANY)
    if(runtime_inventory MATCHES ";")
        message(FATAL_ERROR "Semicolons are unsupported in Elfvision runtime paths")
    endif()
    string(REPLACE "\n" ";" runtime_files "${runtime_inventory}")
    execute_process(COMMAND "${GIT_EXECUTABLE}" rev-parse --path-format=absolute --git-path index
        WORKING_DIRECTORY "${elfvision_source}"
        OUTPUT_VARIABLE runtime_index OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${runtime_index}")
else()
    set(runtime_files)
    foreach(directory IN LISTS runtime_directories)
        file(GLOB_RECURSE directory_files LIST_DIRECTORIES FALSE RELATIVE "${elfvision_source}"
            "${elfvision_source}/${directory}/*")
        list(APPEND runtime_files ${directory_files})
    endforeach()
endif()
list(REMOVE_DUPLICATES runtime_files)
foreach(relative_file IN LISTS runtime_files)
    if(relative_file MATCHES "^lib/[A-Za-z0-9_./-]+\\.js$|^themes/builtin/[A-Za-z0-9_-]+/theme\\.json$|^licenses/fonts/[A-Za-z0-9_-]+-OFL\\.txt$")
        set(source_file "${elfvision_source}/${relative_file}")
        file(REAL_PATH "${source_file}" resolved_file)
        if(NOT resolved_file STREQUAL source_file OR NOT EXISTS "${source_file}" OR IS_DIRECTORY "${source_file}")
            message(FATAL_ERROR "Invalid Elfvision runtime file: ${relative_file}")
        endif()
        get_filename_component(runtime_subdir "${relative_file}" DIRECTORY)
        install(FILES "${source_file}" DESTINATION "${elfvision_runtime}/${runtime_subdir}")
    endif()
endforeach()
install(FILES ../../docs/contracts/elfvision1.xml ../../docs/contracts/snapshot-v1.schema.json
    ../../docs/contracts/configuration-v1.xml DESTINATION "${elfvision_runtime}/docs/contracts")
install(FILES "../../schemas/${elfvision_schema}" "${elfvision_schema_dir}/gschemas.compiled"
    DESTINATION "${elfvision_runtime}/schemas")

install(FILES ../../LICENSE DESTINATION "${KDE_INSTALL_DATAROOTDIR}/licenses/elfvision-plasmoid")
install(FILES themeCatalog.js fontInstall.js DESTINATION "${elfvision_runtime}/desktop/kde")
install(FILES elfvision.notifyrc DESTINATION "${KDE_INSTALL_DATAROOTDIR}/knotifications6")
gettext_process_po_files(pt_BR ALL INSTALL_DESTINATION "${KDE_INSTALL_LOCALEDIR}"
    PO_FILES "${CMAKE_CURRENT_SOURCE_DIR}/po/pt_BR/plasma_applet_io.github.dandgabr.elfvision.po")

set(CPACK_PACKAGE_NAME elfvision-plasmoid)
set(CPACK_GENERATOR TGZ)
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/metadata.json" elfvision_metadata)
string(JSON CPACK_PACKAGE_VERSION GET "${elfvision_metadata}" KPlugin Version)
include(CPack)
