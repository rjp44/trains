#include "settings_ui.h"
#include "preferences.h"
#include "wifi.h"
#include <algorithm>
#include <string>

namespace panel {
namespace {
enum class Page { App, Apps, Sound, Display, Wifi, About };
void (*appPage)(lv_obj_t *);
void (*soundOptions)(lv_obj_t *);
void (*displayOptions)(lv_obj_t *);
void (*apps)(lv_obj_t*);
void (*about)(lv_obj_t*);
Page page;
lv_obj_t *overlay, *content, *kbd, *ssidInput, *password, *notice;
lv_obj_t *levelLabel;
void (*closed)();
const char *stopName;
std::string selected;
WifiStatus network;
size_t first = 0;
bool editing, hidden, showDownloadsAfterJoin;
constexpr size_t perPage = 5;
const auto ink = lv_color_hex(0x183b36), accent = lv_color_hex(0x236b59);
void render();

lv_obj_t *group(lv_obj_t *parent, lv_flex_flow_t flow) {
    auto *obj = lv_obj_create(parent);
    lv_obj_remove_style_all(obj);
    lv_obj_set_size(obj, lv_pct(100), LV_SIZE_CONTENT);
    lv_obj_set_flex_flow(obj, flow);
    lv_obj_set_style_pad_gap(obj, 8, 0);
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_SCROLLABLE);
    return obj;
}
lv_obj_t *label(lv_obj_t *parent, const char *value) {
    auto *obj = lv_label_create(parent);
    lv_label_set_text(obj, value);
    lv_obj_set_style_text_color(obj, ink, 0);
    return obj;
}
lv_obj_t *button(lv_obj_t *parent, const char *name, lv_event_cb_t cb, uintptr_t value = 0,
                 bool active = false) {
    auto *b = lv_button_create(parent);
    lv_obj_set_height(b, 42);
    lv_obj_set_style_bg_color(b, active ? accent : lv_color_hex(0xdce9e1), 0);
    lv_obj_set_style_shadow_width(b, 0, 0);
    auto *txt = lv_label_create(b);
    lv_label_set_text(txt, name);
    lv_obj_set_style_text_color(txt, active ? lv_color_white() : ink, 0);
    lv_obj_center(txt);
    lv_obj_add_event_cb(b, cb, LV_EVENT_CLICKED, reinterpret_cast<void *>(value));
    return b;
}
uintptr_t value(lv_event_t *e) { return reinterpret_cast<uintptr_t>(lv_event_get_user_data(e)); }
void finish(lv_event_t *) {
    lv_obj_delete(overlay);
    overlay = content = kbd = ssidInput = password = notice = nullptr;
    selected.clear();
    if (closed)
        closed();
}
void visit(lv_event_t *e) {
    showDownloadsAfterJoin = false;
    page = Page(value(e));
    editing = false;
    selected.clear();
    if (page == Page::Wifi && wifi_status().networks.empty())
        wifi_scan();
    render();
}
void submit(lv_event_t *) {
    const std::string ssid = hidden ? lv_textarea_get_text(ssidInput) : selected;
    const std::string pass = lv_textarea_get_text(password);
    if (ssid.empty() || ssid.size() > 32) {
        lv_label_set_text(notice, "Enter a network name of 1 to 32 bytes.");
        return;
    }
    if (pass.size() > 64) {
        lv_label_set_text(notice, "The password is too long.");
        return;
    }
    if (!wifi_join(ssid, pass)) {
        lv_label_set_text(notice, "Wi-Fi is busy. Try again.");
        return;
    }
    editing = false;
    selected.clear();
    render();
}
void keyDone(lv_event_t *e) {
    if (hidden && lv_keyboard_get_textarea(kbd) == ssidInput)
        lv_keyboard_set_textarea(kbd, password);
    else
        submit(e);
}
lv_obj_t *field(const char *name, bool secret) {
    auto *row = group(content, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    auto *title = label(row, name);
    lv_obj_set_width(title, 112);
    auto *input = lv_textarea_create(row);
    lv_textarea_set_one_line(input, true);
    lv_textarea_set_max_length(input, secret ? 64 : 32);
    if (secret) {
        lv_textarea_set_password_mode(input, true);
        lv_textarea_set_password_show_time(input, 0);
        button(row, "Show password", [](lv_event_t *e) {
            const bool reveal = lv_textarea_get_password_mode(password);
            lv_textarea_set_password_mode(password, !reveal);
            auto *caption = lv_obj_get_child(lv_event_get_target_obj(e), 0);
            lv_label_set_text(caption, reveal ? "Hide password" : "Show password");
        });
    }
    lv_obj_set_flex_grow(input, 1);
    lv_obj_add_event_cb(
        input,
        [](lv_event_t *e) {
            lv_keyboard_set_textarea(kbd, static_cast<lv_obj_t *>(lv_event_get_target(e)));
        },
        LV_EVENT_CLICKED, nullptr);
    return input;
}
void fullSymbolKeyboard(lv_obj_t *keyboard) {
    // The stock LVGL symbols page omits four printable password characters.
    static const char *map[] = {"1",
                                "2",
                                "3",
                                "4",
                                "5",
                                "6",
                                "7",
                                "8",
                                "9",
                                "0",
                                LV_SYMBOL_BACKSPACE,
                                "\n",
                                "abc",
                                "+",
                                "&",
                                "/",
                                "*",
                                "=",
                                "%",
                                "!",
                                "?",
                                "#",
                                "<",
                                ">",
                                "\n",
                                "\\",
                                "@",
                                "$",
                                "(",
                                ")",
                                "{",
                                "}",
                                "[",
                                "]",
                                ";",
                                "\"",
                                "'",
                                "\n",
                                "^",
                                "~",
                                "|",
                                "`",
                                "_",
                                "-",
                                ":",
                                ".",
                                ",",
                                LV_SYMBOL_LEFT,
                                " ",
                                LV_SYMBOL_RIGHT,
                                LV_SYMBOL_OK,
                                ""};
    static lv_buttonmatrix_ctrl_t controls[sizeof(map) / sizeof(*map)];
    std::fill_n(controls, sizeof(controls) / sizeof(*controls), static_cast<lv_buttonmatrix_ctrl_t>(1));
    lv_keyboard_set_map(keyboard, LV_KEYBOARD_MODE_SPECIAL, map, controls);
}
void form() {
    if (hidden)
        ssidInput = field("Network name", false);
    else
        label(content, selected.c_str());
    password = field("Password", true);
    auto *row = group(content, LV_FLEX_FLOW_ROW);
    button(row, "Back", [](lv_event_t *) {
        editing = false;
        selected.clear();
        render();
    });
    button(row, "Connect", submit, 0, true);
    notice = label(row, "");
    lv_obj_set_flex_grow(notice, 1);
    kbd = lv_keyboard_create(content);
    lv_obj_set_size(kbd, lv_pct(100), lv_pct(48));
    fullSymbolKeyboard(kbd);
    lv_keyboard_set_textarea(kbd, hidden ? ssidInput : password);
    lv_obj_add_event_cb(kbd, keyDone, LV_EVENT_READY, nullptr);
    lv_obj_add_event_cb(
        kbd,
        [](lv_event_t *) {
            editing = false;
            render();
        },
        LV_EVENT_CANCEL, nullptr);
}
void choose(lv_event_t *e) {
    size_t i = value(e);
    hidden = i >= network.networks.size();
    selected = hidden ? "" : network.networks[i].ssid;
    if (!hidden && network.networks[i].saved) {
        wifi_join_saved(selected);
    } else if (!hidden && !network.networks[i].secured) {
        wifi_join(selected, "");
    } else
        editing = true;
    render();
}
void networks() {
    network = wifi_status();
    if (first >= network.networks.size())
        first = 0;
    label(content, network.message.empty() ? "Wi-Fi" : network.message.c_str());
    auto *actions = group(content, LV_FLEX_FLOW_ROW);
    auto *scan = button(actions, "Scan", [](lv_event_t *) {
        wifi_scan();
        render();
    });
    auto *manual = button(actions, "Hidden network", choose, network.networks.size());
    if (network.busy) {
        lv_obj_add_state(scan, LV_STATE_DISABLED);
        lv_obj_add_state(manual, LV_STATE_DISABLED);
    }
    if (first)
        button(actions, "Previous", [](lv_event_t *) {
            first -= perPage;
            render();
        });
    if (first + perPage < network.networks.size())
        button(actions, "Next", [](lv_event_t *) {
            first += perPage;
            render();
        });
    for (size_t i = first; i < std::min(first + perPage, network.networks.size()); ++i) {
        const auto &entry = network.networks[i];
        auto *row = group(content, LV_FLEX_FLOW_ROW);
        auto *b = button(row, entry.ssid.c_str(), choose, i);
        lv_obj_set_flex_grow(b, 1);
        if (network.busy) lv_obj_add_state(b, LV_STATE_DISABLED);
        if (entry.secured && entry.saved) {
            auto *edit = button(row, "Change password", [](lv_event_t *e) {
                selected = network.networks[value(e)].ssid;
                hidden = false;
                editing = true;
                render();
            }, i);
            if (network.busy) lv_obj_add_state(edit, LV_STATE_DISABLED);
        }
    }
}
void levelText(int n) {
    lv_label_set_text_fmt(levelLabel, "%s   %d%%", page == Page::Sound ? "Volume" : "Brightness", n);
}
void save() {
    if (!savePreferences())
        lv_label_set_text(notice, "Could not save settings.");
}
struct TimeInputs {
    lv_obj_t *hour, *minute;
    uint16_t value() const {
        return lv_dropdown_get_selected(hour) * 60 + lv_dropdown_get_selected(minute);
    }
};
struct WindowInputs {
    lv_obj_t *enable;
    TimeInputs from, to;
};
std::array<WindowInputs, maxQuietWindows> windowInputs;
lv_obj_t *timePart(lv_obj_t *row, unsigned count, unsigned selected) {
    auto *list = lv_dropdown_create(row);
    std::string options;
    for (unsigned i = 0; i < count; ++i) {
        if (i) options += '\n';
        if (i < 10) options += '0';
        options += std::to_string(i);
    }
    lv_dropdown_set_options(list, options.c_str());
    lv_dropdown_set_selected(list, selected);
    lv_obj_set_width(list, 70);
    if (page == Page::Sound) lv_obj_set_height(list, 44);
    return list;
}
TimeInputs timeInputs(lv_obj_t *row, const char *name, unsigned minutes) {
    label(row, name);
    auto *hour = timePart(row, 24, minutes / 60);
    label(row, ":");
    return {hour, timePart(row, 60, minutes % 60)};
}
void scheduleRow(const char *title, DailyWindow schedule, unsigned index) {
    auto &fields = windowInputs[index];
    auto *row = group(content, LV_FLEX_FLOW_ROW);
    fields.enable = lv_checkbox_create(row);
    lv_checkbox_set_text(fields.enable, title);
    lv_obj_set_style_pad_ver(fields.enable, page == Page::Sound ? 12 : 8, 0);
    if (schedule.enabled) lv_obj_add_state(fields.enable, LV_STATE_CHECKED);
    if (page == Page::Display) row = group(content, LV_FLEX_FLOW_ROW);
    else {
        lv_obj_set_width(fields.enable, 116);
        lv_obj_set_style_pad_column(row, 6, 0);
    }
    lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    fields.from = timeInputs(row, "From", schedule.from);
    fields.to = timeInputs(row, "To", schedule.to);
    for (auto *control : {fields.enable, fields.from.hour, fields.from.minute, fields.to.hour, fields.to.minute}) {
        lv_obj_add_event_cb(control, [](lv_event_t *e) {
            const auto index = value(e);
            const auto &fields = windowInputs[index];
            DailyWindow next{fields.from.value(), fields.to.value(),
                             uint16_t(lv_obj_has_state(fields.enable, LV_STATE_CHECKED))};
            if (page == Page::Display) setNightSchedule(next);
            else setQuietWindow(index, next);
            save();
        }, LV_EVENT_VALUE_CHANGED, reinterpret_cast<void *>(uintptr_t(index)));
    }
}
void soundOrDisplay() {
    if (page == Page::Sound) {
        if (soundOptions) label(content, "Bus and train sounds");
        const char *names[] = {"Off", soundOptions ? "Stops only" : stopName, soundOptions ? "All buses and trains" : "All trains"};
        auto *row = group(content, LV_FLEX_FLOW_ROW_WRAP);
        for (unsigned i = 0; i < 3; ++i)
            button(
                row, names[i],
                [](lv_event_t *e) {
                    setSound(Sound(value(e)));
                    render();
                    save();
                },
                i, unsigned(sound()) == i);
    }
    if (page == Page::Display && displayOptions) displayOptions(content);
    int n = page == Page::Sound ? volume() : brightness();
    levelLabel = label(content, "");
    lv_obj_set_style_pad_top(levelLabel, 20, 0);
    levelText(n);
    auto *slider = lv_slider_create(content);
    lv_obj_set_size(slider, lv_pct(92), 26);
    lv_obj_set_style_margin_all(slider, 14, 0);
    lv_obj_set_style_bg_color(slider, accent, LV_PART_INDICATOR);
    lv_slider_set_range(slider, page == Page::Sound ? 0 : 10, 100);
    lv_slider_set_value(slider, n, LV_ANIM_OFF);
    notice = label(content, "");
    lv_obj_add_event_cb(
        slider,
        [](lv_event_t *e) {
            int n = lv_slider_get_value(static_cast<lv_obj_t *>(lv_event_get_target(e)));
            if (page == Page::Sound)
                setVolume(n);
            else if (!setBrightness(n)) {
                lv_label_set_text(notice, "Backlight control unavailable.");
                return;
            }
            levelText(n);
        },
        LV_EVENT_VALUE_CHANGED, nullptr);
    lv_obj_add_event_cb(slider, [](lv_event_t *) { save(); }, LV_EVENT_RELEASED, nullptr);
    if (page == Page::Display) {
        scheduleRow("Dim backlight to 5% at night", nightSchedule(), 0);
        auto *hint = label(content, "Touch anywhere for 5 minutes at normal brightness.");
        lv_obj_set_width(hint, lv_pct(100));
    } else {
        if (soundOptions) soundOptions(content);
        label(content, "Quiet hours");
        const auto windows = quietWindows();
        for (unsigned i = 0; i < windows.size(); ++i) {
            const auto title = "Window " + std::to_string(i + 1);
            scheduleRow(title.c_str(), windows[i], i);
        }
    }
}
void render() {
    lv_obj_clean(overlay);
    kbd = ssidInput = password = notice = nullptr;
    auto *header = group(overlay, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(header, LV_FLEX_ALIGN_SPACE_BETWEEN, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    label(header, "Settings");
    button(header, "Done", finish);
    auto *nav = group(overlay, LV_FLEX_FLOW_ROW_WRAP);
    auto tab = [&](Page target, const char *name) {
        auto *item = button(nav, name, visit, static_cast<uintptr_t>(target), page == target);
        lv_obj_set_style_pad_hor(item, 14, 0);
    };
    if (appPage) tab(Page::App, "App");
    if (apps) tab(Page::Apps, "Downloads");
    tab(Page::Sound, "Sound");
    tab(Page::Display, "Display");
    tab(Page::Wifi, "Wi-Fi");
    if (about) tab(Page::About, "About");
    content = group(overlay, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_grow(content, 1);
    lv_obj_add_flag(content, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_scroll_dir(content, LV_DIR_VER);
    if (page == Page::App && appPage)
        appPage(content);
    else if (page == Page::About && about)
        about(content);
    else if (page == Page::Apps && apps)
        apps(content);
    else if (page != Page::Wifi)
        soundOrDisplay();
    else if (editing)
        form();
    else
        networks();
}
} // namespace
void setAppPage(void (*draw)(lv_obj_t *)) { appPage = draw; }
void setSoundOptions(void (*draw)(lv_obj_t *)) { soundOptions = draw; }
void setDisplayOptions(void (*draw)(lv_obj_t *)) { displayOptions = draw; }
void refreshDisplayPage() { if (overlay && page == Page::Display) render(); }
lv_obj_t *optionRow(lv_obj_t *parent, const char *title) {
    label(parent, title);
    return group(parent, LV_FLEX_FLOW_ROW_WRAP);
}
void option(lv_obj_t *row, const char *name, lv_event_cb_t click, uintptr_t id, bool selected) {
    button(row, name, click, id, selected);
}
void refreshAppPage() {
    if (!overlay || page != Page::App) return;
    int y = lv_obj_get_scroll_y(content);
    render();
    lv_obj_update_layout(content);
    lv_obj_scroll_to_y(content, y, LV_ANIM_OFF);
}
void setAppsPage(void (*draw)(lv_obj_t*)){apps=draw;}
void setAboutPage(void (*draw)(lv_obj_t*)){about=draw;}
bool settingsOpen() { return overlay != nullptr; }
void openSettings(void (*onClose)(), const char *stopsLabel) {
    if (overlay)
        return;
    closed = onClose;
    stopName = stopsLabel;
    editing = false;
    first = 0;
    hidden = false;
    page = !(wifi_link_state() & 1) ? Page::Wifi : appPage ? Page::App : apps ? Page::Apps : Page::Wifi;
    showDownloadsAfterJoin = page == Page::Wifi && !appPage && apps;
    overlay = lv_obj_create(lv_layer_top());
    lv_obj_set_size(overlay, lv_pct(100), lv_pct(100));
    lv_obj_set_style_radius(overlay, 0, 0);
    lv_obj_set_style_border_width(overlay, 0, 0);
    lv_obj_set_style_bg_color(overlay, lv_color_hex(0xf4f7f1), 0);
    lv_obj_set_style_bg_opa(overlay, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(overlay, 20, 0);
    lv_obj_set_flex_flow(overlay, LV_FLEX_FLOW_COLUMN);
    lv_obj_remove_flag(overlay, LV_OBJ_FLAG_SCROLLABLE);
    if (page == Page::Wifi) wifi_scan();
    render();
}
void pollSettings() {
    if (overlay && page == Page::Wifi && !editing && network.revision != wifi_revision()) {
        if (showDownloadsAfterJoin && (wifi_link_state() & 1)) {
            showDownloadsAfterJoin = false;
            page = Page::Apps;
        }
        render();
    }
}
} // namespace panel
