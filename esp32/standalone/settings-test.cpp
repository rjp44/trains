// Exercise the real touchscreen widgets without storing or transmitting any credentials.
#include "settings_ui.h"
#include "../../firmware/core/main/watch-picker.h"
#include "preferences.h"
#include "wifi.h"
#include "wifi-profiles.h"
#include <cassert>
#include <cstring>
#include <string>
#include <vector>

namespace {
WifiStatus networks{"Choose a network.", {{"Test secured", true}, {"Test open", false}, {"Test remembered", true, true}}, false, 1};
std::string joined, key;
panel::Sound mode = panel::Sound::All;
panel::DailyWindow dimSchedule;
panel::QuietWindows quiet;
unsigned light = 100, gain = 100, saves = 0;
bool closed;
unsigned scans;
uint32_t link = 1;
lv_obj_t *find(lv_obj_t *parent, const lv_obj_class_t *type, const char *name = nullptr) {
    if (lv_obj_check_type(parent, type) && (!name || !strcmp(lv_label_get_text(parent), name)))
        return parent;
    for (unsigned i = 0; i < lv_obj_get_child_count(parent); ++i)
        if (auto *obj = find(lv_obj_get_child(parent, i), type, name))
            return obj;
    return nullptr;
}
lv_obj_t *named(const char *s) { return find(lv_layer_top(), &lv_label_class, s); }
lv_indev_data_t pointer{};
lv_indev_t *input;
void tapControl(lv_obj_t *b) {
    lv_obj_update_layout(b);
    lv_area_t area;
    lv_obj_get_coords(b, &area);
    pointer.point = {(area.x1 + area.x2) / 2, (area.y1 + area.y2) / 2};
    assert(pointer.point.y >= 0 && pointer.point.y < lv_display_get_vertical_resolution(nullptr));
    pointer.state = LV_INDEV_STATE_PRESSED;
    lv_indev_read(input);
    pointer.state = LV_INDEV_STATE_RELEASED;
    lv_indev_read(input);
}
void tap(const char *name) {
    auto *txt = named(name);
    assert(txt);
    tapControl(lv_obj_get_parent(txt));
}
void savedProfiles() {
    using namespace panel::wifi;
    Credentials home{}, away{};
    // A full 32-byte SSID has no terminating null in the NVS record.
    std::memset(home.ssid, 'H', sizeof(home.ssid));
    std::memcpy(home.pass, "original", 8);
    std::memcpy(away.ssid, "Away", 4); // Open network.
    Profiles saved{home};
    assert(remember(saved, away, true));
    assert(saved.size() == 2 && saved[0].name() == "Away" && saved[1].name() == home.name());
    assert(remember(saved, home, true));
    assert(!remember(saved, home, true));

    Credentials replacement = home;
    std::memset(replacement.pass, 'P', sizeof(replacement.pass));
    assert(remember(saved, replacement, false)); // USB provisioned, awaiting connection.
    assert(saved.size() == 3 && saved[1].pass[0] == 'o');
    assert(remember(saved, home, true)); // Original credentials still work.
    assert(saved.size() == 2 && find(saved, home.name())->pass[0] == 'o');
    assert(remember(saved, replacement, true)); // Successful password change.
    assert(saved.size() == 2 && find(saved, home.name())->pass[63] == 'P');
    assert(find(saved, "Away") && !find(saved, "Away")->pass[0]);
}

void exercise(int width, int height) {
    lv_display_set_resolution(lv_display_get_default(), width, height);
    closed = false;
    panel::setAppPage([](lv_obj_t *parent) { panel::optionRow(parent, "View"); });
    panel::setAppsPage([](lv_obj_t *) {});
    panel::setAboutPage([](lv_obj_t *) {});
    const bool lakes = width == 600;
    panel::setSoundOptions(lakes ? +[](lv_obj_t *parent) {
        panel::optionRow(parent, "Alert before a bus arrives at the watched stop");
    } : nullptr);
    unsigned previousScans = scans;
    panel::openSettings([] { closed = true; }, "Stopping trains only");
    assert(named("View") && !named("Hidden network") && scans == previousScans);
    auto *tab = lv_obj_get_parent(named("App"));
    auto *nav = lv_obj_get_parent(tab);
    assert(lv_obj_get_child(nav, 0) == tab);
    const char *tabs[] = {"App", "Downloads", "Sound", "Display", "Wi-Fi", "About"};
    for (int i = 0; i < 6; ++i)
        assert(lv_obj_get_child(nav, i) == lv_obj_get_parent(named(tabs[i])));
    tap("Wi-Fi");
    tap("Test remembered");
    assert(joined == "Test remembered" && key == "saved" && !find(lv_layer_top(), &lv_keyboard_class));
    tap("Change password");
    auto *editKeyboard = find(lv_layer_top(), &lv_keyboard_class);
    assert(editKeyboard);
    auto *newPassword = lv_keyboard_get_textarea(editKeyboard);
    assert(lv_textarea_get_password_mode(newPassword) && lv_textarea_get_text(newPassword)[0] == 0);
    lv_textarea_set_text(newPassword, "replacement");
    tap("Connect");
    assert(joined == "Test remembered" && key == "replacement");
    tap("Hidden network");
    auto *keyboard = find(lv_layer_top(), &lv_keyboard_class);
    assert(keyboard);
    auto *ssid = lv_keyboard_get_textarea(keyboard);
    lv_textarea_set_text(ssid, "Unlisted SSID");
    lv_obj_send_event(keyboard, LV_EVENT_READY, nullptr);
    auto *password = lv_keyboard_get_textarea(keyboard);
    assert(password != ssid && lv_textarea_get_password_mode(password));
    lv_keyboard_set_mode(keyboard, LV_KEYBOARD_MODE_SPECIAL);
    for (const char *symbol : {"~", "^", "|", "`"}) {
        unsigned i = 0;
        while (const char *text = lv_buttonmatrix_get_button_text(keyboard, i)) {
            if (!strcmp(text, symbol)) break;
            ++i;
        }
        assert(lv_buttonmatrix_get_button_text(keyboard, i));
        lv_buttonmatrix_set_selected_button(keyboard, i);
        lv_obj_send_event(keyboard, LV_EVENT_VALUE_CHANGED, nullptr);
    }
    assert(!strcmp(lv_textarea_get_text(password), "~^|`"));
    auto *displayed = lv_textarea_get_label(password);
    tap("Show password");
    assert(!lv_textarea_get_password_mode(password));
    assert(!strcmp(lv_label_get_text(displayed), "~^|`"));
    tap("Hide password");
    assert(lv_textarea_get_password_mode(password));
    assert(strcmp(lv_label_get_text(displayed), "~^|`"));
    assert(!strcmp(lv_textarea_get_text(password), "~^|`"));
    ++networks.revision;
    panel::pollSettings();
    assert(lv_keyboard_get_textarea(keyboard) == password);
    lv_textarea_set_text(password, "test-fixture");
    tap("Show password");
    tap("Connect");
    assert(joined == "Unlisted SSID" && key == "test-fixture");
    tap("Test secured");
    keyboard = find(lv_layer_top(), &lv_keyboard_class);
    assert(lv_textarea_get_password_mode(lv_keyboard_get_textarea(keyboard)));
    tap("Show password");
    assert(!lv_textarea_get_password_mode(lv_keyboard_get_textarea(keyboard)));
    tap("Back");
    tap("Test open");
    assert(joined == "Test open" && key.empty());
    tap("Sound");
    assert(bool(named("Bus and train sounds")) == lakes);
    const char *modes[] = {"Off", lakes ? "Stops only" : "Stopping trains only", lakes ? "All buses and trains" : "All trains"};
    for (int i = 0; i < 3; ++i) {
        tap(modes[i]);
        assert(mode == panel::Sound(i));
    }
    auto adjust = [](int n) {
        auto *slider = find(lv_layer_top(), &lv_slider_class);
        assert(slider);
        lv_slider_set_value(slider, n, LV_ANIM_OFF);
        lv_obj_send_event(slider, LV_EVENT_VALUE_CHANGED, nullptr);
        lv_obj_send_event(slider, LV_EVENT_RELEASED, nullptr);
    };
    adjust(45);
    assert(gain == 45);
    auto *quietEnable = find(lv_layer_top(), &lv_checkbox_class);
    assert(quietEnable && !strcmp(lv_checkbox_get_text(quietEnable), "Window 1"));
    // Every window must fit across the real panel, including the last minute picker.
    lv_obj_update_layout(quietEnable);
    auto *firstRow = lv_obj_get_parent(quietEnable);
    int lastBottom = 0;
    for (unsigned i = 0; i < quiet.size(); ++i) {
        auto *row = lv_obj_get_sibling(firstRow, i);
        auto *check = lv_obj_get_child(row, 0);
        assert(lv_obj_check_type(check, &lv_checkbox_class));
        assert(std::string(lv_checkbox_get_text(check)) == "Window " + std::to_string(i + 1));
        lv_area_t bounds;
        lv_obj_get_coords(check, &bounds);
        const int centre = (bounds.y1 + bounds.y2) / 2;
        assert(bounds.y1 > lastBottom);
        lastBottom = bounds.y2;
        int right = bounds.x2;
        unsigned pickers = 0;
        for (unsigned j = 1; j < lv_obj_get_child_count(row); ++j) {
            auto *item = lv_obj_get_child(row, j);
            lv_obj_get_coords(item, &bounds);
            assert(bounds.y1 <= centre && centre <= bounds.y2 && bounds.x1 > right && bounds.x2 < width);
            right = bounds.x2;
            if (lv_obj_check_type(item, &lv_dropdown_class)) {
                ++pickers;
                assert(lv_obj_get_height(item) >= 44);
            }
        }
        assert(pickers == 4);
    }
    tapControl(quietEnable);
    assert(quiet[0].enabled && !quiet[1].enabled && !quiet[2].enabled);
    tapControl(quietEnable);
    tap("Display");
    adjust(70);
    assert(light == 70);
    auto *enable = find(lv_layer_top(), &lv_checkbox_class);
    assert(enable && !lv_obj_has_state(enable, LV_STATE_CHECKED));
    tapControl(enable);
    assert(dimSchedule.enabled);
    auto select = [](const char *label, int part, int index) {
        auto *list = lv_obj_get_sibling(named(label), part);
        assert(lv_obj_check_type(list, &lv_dropdown_class));
        lv_dropdown_set_selected(list, index);
        lv_obj_send_event(list, LV_EVENT_VALUE_CHANGED, nullptr);
    };
    select("From", 1, 23);
    select("From", 3, 57);
    select("To", 1, 6);
    select("To", 3, 3);
    assert(dimSchedule.from == 23 * 60 + 57 && dimSchedule.to == 6 * 60 + 3);
    tap("Sound");
    tap("Display");
    enable = find(lv_layer_top(), &lv_checkbox_class);
    assert(lv_obj_has_state(enable, LV_STATE_CHECKED));
    assert(lv_dropdown_get_selected(lv_obj_get_sibling(named("From"), 3)) == 57);
    tapControl(enable);
    assert(!dimSchedule.enabled && light == 70);
    tap("Done");
    assert(closed && !panel::settingsOpen());
}
} // namespace
uint32_t wifi_link_state() { return link; }
WifiStatus wifi_status() { return networks; }
unsigned wifi_revision() { return networks.revision; }
bool wifi_scan() { ++scans; return true; }
bool wifi_join_saved(std::string_view s) { joined = s; key = "saved"; return true; }
bool wifi_join(std::string_view s, std::string_view p) {
    joined = s;
    key = p;
    return true;
}
namespace panel {
Sound sound() { return mode; }
unsigned brightness() { return light; }
unsigned volume() { return gain; }
void setSound(Sound s) { mode = s; }
void setVolume(unsigned n) { gain = n; }
bool setBrightness(unsigned n) {
    light = n;
    return true;
}
DailyWindow nightSchedule() { return dimSchedule; }
void setNightSchedule(DailyWindow value) { dimSchedule = value; }
QuietWindows quietWindows() { return quiet; }
void setQuietWindow(unsigned index, DailyWindow value) { quiet.at(index) = value; }
bool savePreferences() {
    ++saves;
    return true;
}
} // namespace panel
int main() {
    savedProfiles();
    lv_init();
    auto *d = lv_display_create(1024, 600);
    static std::vector<uint16_t> buffer(1024 * 600);
    lv_display_set_color_format(d, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(d, buffer.data(), nullptr, buffer.size() * 2, LV_DISPLAY_RENDER_MODE_FULL);
    lv_display_set_flush_cb(
        d, [](lv_display_t *d, const lv_area_t *, uint8_t *) { lv_display_flush_ready(d); });
    input = lv_indev_create();
    lv_indev_set_type(input, LV_INDEV_TYPE_POINTER);
    lv_indev_set_read_cb(input, [](lv_indev_t *, lv_indev_data_t *p) {
        p->point = pointer.point;
        p->state = pointer.state;
    });
    exercise(1024, 600);
    exercise(600, 1024);
    assert(saves == 26);
    const panel::QuietWindows windows{{{22*60, 7*60, 1}, {6*60, 8*60, 1}, {12*60, 13*60, 0}}};
    assert(panel::quietAt(windows, 0) && panel::quietAt(windows, 7*60));
    assert(!panel::quietAt(windows, 8*60) && !panel::quietAt(windows, 12*60));
    panel::NightBacklight night;
    assert(night.level(63, 0, 0) == 63); // Upgrade with no saved schedule.
    night.schedule.enabled = 1;
    assert(night.level(63, -1, 0) == 63); // Waiting for a valid clock.
    assert(night.level(63, 22 * 60 - 1, 0) == 63);
    assert(night.level(63, 22 * 60, 0) == 5);
    assert(night.level(63, 0, 0) == 5);
    assert(night.level(63, 7 * 60, 0) == 63);
    night.touch(false, 100);
    assert(night.level(63, 0, 100) == 5); // Empty touch reports do not wake the screen.
    night.touch(true, 200);
    assert(night.level(63, 0, 400000) == 63); // Finger still held.
    night.touch(false, 400000);
    assert(night.level(63, 0, 699999) == 63);
    night.touch(true, 699999);
    night.touch(false, 700000);
    assert(night.level(40, 0, 999999) == 40); // Use the current normal setting.
    assert(night.level(40, 0, 1000000) == 5);
    night.schedule = {60, 120, 1};
    assert(!night.schedule.includes(59) && night.schedule.includes(60));
    assert(night.schedule.includes(119) && !night.schedule.includes(120));
    night.schedule = {0, 0, 1};
    assert(!night.schedule.includes(0) && !night.schedule.includes(1439));
    auto options = lv_obj_create(lv_screen_active());
    static int selected = -1;
    transport::watchPicker(options, "Off\nHemel Hempstead\nWatford Junction", 1, [](lv_event_t *event) {
        selected = lv_dropdown_get_selected(lv_event_get_target_obj(event));
    });
    auto caption = find(options, &lv_label_class, "Unwatch Hemel Hempstead");
    assert(caption && selected == -1);
    auto unwatch = lv_obj_get_parent(caption);
    auto list = find(options, &lv_dropdown_class);
    lv_obj_send_event(unwatch, LV_EVENT_CLICKED, nullptr);
    assert(selected == 0 && lv_dropdown_get_selected(list) == 0 && lv_obj_has_flag(unwatch, LV_OBJ_FLAG_HIDDEN));
    lv_dropdown_set_selected(list, 2);
    lv_obj_send_event(list, LV_EVENT_VALUE_CHANGED, nullptr);
    assert(selected == 2 && !lv_obj_has_flag(unwatch, LV_OBJ_FLAG_HIDDEN));
    assert(find(options, &lv_label_class, "Unwatch Watford Junction"));
    lv_obj_delete(options);
    link = 0;
    panel::openSettings(nullptr, "Stopping trains only");
    assert(named("Hidden network") && !named("View"));
    tap("Done");
    panel::setAppPage(nullptr);
    panel::setAppsPage([](lv_obj_t *parent) { panel::optionRow(parent, "Installed apps"); });
    panel::openSettings(nullptr, "Stopping trains only");
    assert(named("Hidden network"));
    link = 1;
    ++networks.revision;
    panel::pollSettings();
    assert(named("Installed apps"));
    tap("Done");
}
