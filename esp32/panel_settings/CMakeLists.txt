idf_component_register(SRCS "netlog.cpp" "wifi.cpp" "preferences.cpp" "horn.cpp" "settings_ui.cpp"
    INCLUDE_DIRS "." PRIV_INCLUDE_DIRS "../component"
    REQUIRES lvgl__lvgl
    PRIV_REQUIRES esp_driver_ledc esp_driver_gpio esp_driver_i2s esp_timer esp_wifi esp_netif esp_event nvs_flash)
target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_LIST_DIR}/../../web/panel/train-horn.wav" BINARY RENAME_TO train_horn_wav)
target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_LIST_DIR}/../../web/panel/bus-alert.wav" BINARY RENAME_TO bus_alert_wav)
