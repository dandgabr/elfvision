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
find_package(Qt6 REQUIRED COMPONENTS Core DBus Quick)
find_package(KF6CoreAddons REQUIRED)
find_package(Plasma 6.4 REQUIRED)

add_library(elfvision-panel-client STATIC panelclient.cpp)
set_target_properties(elfvision-panel-client PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(elfvision-panel-client PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(elfvision-panel-client PUBLIC Qt6::Core Qt6::DBus)

plasma_add_applet(io.github.dandgabr.elfvision
    CPP_SOURCES applet.cpp
    QML_SOURCES main.qml config.qml ConfigGeneral.qml
    RESOURCES main.xml)
target_link_libraries(io.github.dandgabr.elfvision PRIVATE elfvision-panel-client Qt6::Quick KF6::CoreAddons Plasma::Plasma)

include(CTest)
if(BUILD_TESTING)
    add_executable(elfvision-kde-client-test ../../tests/kdePanelClient.cpp)
    target_link_libraries(elfvision-kde-client-test PRIVATE elfvision-panel-client)
    add_test(NAME kde-panel-client COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdePanel.sh" "$<TARGET_FILE:elfvision-kde-client-test>")
    set_tests_properties(kde-panel-client PROPERTIES TIMEOUT 60)
    find_program(PLASMAWINDOWED_EXECUTABLE plasmawindowed)
    if(PLASMAWINDOWED_EXECUTABLE)
        add_test(NAME kde-plasmoid-runtime COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/kdePlasmoid.sh"
            "${CMAKE_LIBRARY_OUTPUT_DIRECTORY}")
        set_tests_properties(kde-plasmoid-runtime PROPERTIES TIMEOUT 70)
    endif()
endif()

install(FILES ../../LICENSE DESTINATION "${KDE_INSTALL_DATAROOTDIR}/licenses/elfvision-plasmoid")

set(CPACK_PACKAGE_NAME elfvision-plasmoid)
set(CPACK_GENERATOR TGZ)
set(CPACK_PACKAGE_VERSION 0.1.0)
include(CPack)
