#pragma once
#include "settings_ui.h"
#include <string>
namespace transport {
inline void showUnwatch(lv_obj_t *list, lv_obj_t *label) {
    char name[128];
    lv_dropdown_get_selected_str(list, name, sizeof(name));
    lv_label_set_text_fmt(label, "Unwatch %s", name);
    lv_obj_set_flag(lv_obj_get_parent(label), LV_OBJ_FLAG_HIDDEN, lv_dropdown_get_selected(list) == 0);
}
inline void watchPicker(lv_obj_t *parent, const std::string &names, unsigned selected, lv_event_cb_t changed,
                        const char *title = "Watch station") {
    auto row = panel::optionRow(parent, title);
    auto dropdown = lv_dropdown_create(row);
    lv_obj_set_width(dropdown, 260);
    lv_dropdown_set_options(dropdown, names.c_str());
    lv_dropdown_set_selected(dropdown, selected);
    auto unwatch = lv_button_create(row);
    auto caption = lv_label_create(unwatch);
    showUnwatch(dropdown, caption);
    lv_obj_add_event_cb(dropdown, [](lv_event_t *e) {
        showUnwatch(lv_event_get_target_obj(e), static_cast<lv_obj_t *>(lv_event_get_user_data(e)));
    }, LV_EVENT_VALUE_CHANGED, caption);
    lv_obj_add_event_cb(unwatch, [](lv_event_t *e) {
        auto list = static_cast<lv_obj_t *>(lv_event_get_user_data(e));
        lv_dropdown_set_selected(list, 0);
        lv_obj_send_event(list, LV_EVENT_VALUE_CHANGED, nullptr);
    }, LV_EVENT_CLICKED, dropdown);
    lv_obj_add_event_cb(dropdown, changed, LV_EVENT_VALUE_CHANGED, nullptr);
}
}
