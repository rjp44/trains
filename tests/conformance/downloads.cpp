#include "core.h"
#include "directory.h"
#include <cassert>
#include <cstring>

namespace {
transport::Directory snapshot;
transport::DirectoryStatus status{};
unsigned requests{}, polls{}, listingsRead{};
std::string command, notice;
lv_obj_t *findLabel(lv_obj_t *p, const char *text) {
    if (lv_obj_check_type(p, &lv_label_class) && !strcmp(lv_label_get_text(p), text)) return p;
    for (unsigned i = 0; i < lv_obj_get_child_count(p); ++i)
        if (auto match = findLabel(lv_obj_get_child(p, i), text)) return match;
    return nullptr;
}
lv_obj_t *button(lv_obj_t *page, const char *caption) {
    auto text = findLabel(page, caption);
    assert(text);
    auto parent = lv_obj_get_parent(text);
    assert(lv_obj_check_type(parent, &lv_button_class));
    return parent;
}
}
namespace transport {
Directory directory() { ++listingsRead; return snapshot; }
DirectoryStatus directoryStatus() { return ::status; }
std::string directoryMessage() { return notice; }
void requestDirectoryCheck() { ++requests; }
void pollDirectoryCheck() { ++polls; }
const char *activeApp() { return "lakes"; }
void action(const char *cmd) { command = cmd; }
std::string installedVersions() { return {}; }
std::string sourceCredits() { return {}; }
}
int main() {
    lv_init();
    lv_display_create(600, 1024);
    auto page = lv_obj_create(lv_screen_active());
    transport::Listing lakes;
    lakes.id = "lakes";
    lakes.name = "Lakes";
    lakes.installed = 9004;
    snapshot.apps = {lakes};
    auto appTab = lv_obj_create(lv_screen_active());
    transport::appSelector(appTab);
    assert(findLabel(appTab, "Current app"));
    auto picker = lv_obj_get_child_by_type(appTab, 0, &lv_dropdown_class);
    assert(picker && lv_obj_has_state(picker, LV_STATE_DISABLED));
    assert(!strcmp(lv_dropdown_get_options(picker), "Lakes") && command.empty() && requests == 0);

    transport::Listing hemel;
    hemel.id = "hemel";
    hemel.name = "Hemel rail monitor";
    snapshot.apps.insert(snapshot.apps.begin(), hemel);
    ++status.listingsRevision;
    transport::pollApps();
    assert(lv_dropdown_get_option_count(picker) == 1); // Catalogue-only app.
    snapshot.apps.front().installed = 9005;
    ++status.listingsRevision;
    transport::pollApps();
    assert(!strcmp(lv_dropdown_get_options(picker), "Hemel rail monitor\nLakes"));
    assert(lv_dropdown_get_selected(picker) == 1 && !lv_obj_has_state(picker, LV_STATE_DISABLED));
    lv_obj_send_event(picker, LV_EVENT_VALUE_CHANGED, nullptr);
    assert(command.empty());
    lv_dropdown_set_selected(picker, 0);
    lv_obj_send_event(picker, LV_EVENT_VALUE_CHANGED, nullptr);
    assert(command == "open hemel" && lv_dropdown_get_selected(picker) == 1);
    command.clear();
    status.busy = true;
    transport::pollApps();
    assert(lv_obj_has_state(picker, LV_STATE_DISABLED));
    lv_obj_delete(appTab);
    status.busy = false;
    snapshot.apps = {lakes};
    transport::appsPage(page);
    assert(requests == 1 && findLabel(page, "Lakes (open)") && command.empty());

    // The async catalogue arrives while the user is still on Installed.
    auto &app = snapshot.apps.front();
    app.version = 9005;
    app.minCore = 9007;
    app.fits = true;
    snapshot.updateCore = 9007;
    ++status.listingsRevision;
    transport::pollApps();
    assert(!lv_obj_has_state(button(page, "Update firmware to v0.9.7"), LV_STATE_DISABLED));
    assert(lv_obj_has_state(button(page, "Update"), LV_STATE_DISABLED));
    assert(findLabel(page, "Upgrade core first (requires v0.9.7)."));
    assert(!lv_obj_has_state(button(page, "Delete..."), LV_STATE_DISABLED));

    // A real transfer rechecks the catalogue, reports each 10%, then verifies the image.
    auto firmware = button(page, "Update firmware to v0.9.7");
    auto refresh = button(page, "Refresh");
    auto remove = button(page, "Delete...");
    auto incompatible = button(page, "Update");
    unsigned deleted = 0;
    lv_obj_add_event_cb(firmware, [](lv_event_t *e) {
        ++*static_cast<unsigned *>(lv_event_get_user_data(e));
    }, LV_EVENT_DELETE, &deleted);
    lv_obj_send_event(firmware, LV_EVENT_CLICKED, nullptr);
    assert(command == "install core");
    const auto reads = listingsRead;
    status.busy = true;
    auto checkpoint = [&](const std::string &message) {
        notice = message;
        ++status.messageRevision;
        transport::pollApps();
        assert(deleted == 0 && listingsRead == reads && findLabel(page, message.c_str()));
        for (auto b : {firmware, refresh, remove})
            assert(lv_obj_has_state(b, LV_STATE_DISABLED) == status.busy);
        assert(lv_obj_has_state(incompatible, LV_STATE_DISABLED));
        assert(!lv_obj_has_state(button(page, "Directory"), LV_STATE_DISABLED));
    };
    checkpoint("Checking public directory...");
    checkpoint("Signed catalogue verified");
    for (unsigned percent = 10; percent <= 100; percent += 10)
        checkpoint("Downloading core " + std::to_string(percent) + "%");
    checkpoint("Verified. Screen will turn off briefly while installing.");
    lv_obj_send_event(refresh, LV_EVENT_CLICKED, nullptr);
    assert(command == "install core");
    checkpoint("Flash write failed");
    status.busy = false;
    transport::pollApps();
    assert(!deleted && listingsRead == reads && findLabel(page, "Flash write failed"));
    assert(!lv_obj_has_state(firmware, LV_STATE_DISABLED) && !lv_obj_has_state(refresh, LV_STATE_DISABLED));
    assert(lv_obj_has_state(incompatible, LV_STATE_DISABLED));
    command.clear();
    snapshot.apps.front().installed = 0;
    lv_obj_send_event(button(page, "Directory"), LV_EVENT_CLICKED, nullptr);
    transport::pollApps();
    assert(lv_obj_has_state(button(page, "Download"), LV_STATE_DISABLED));
    assert(command.empty());

    // A compatible catalogue can update the open page without another tap.
    app.installed = 9004;
    app.minCore = 9006;
    app.compatible = true;
    snapshot.updateCore = 0;
    ++status.listingsRevision;
    transport::pollApps();
    assert(!findLabel(page, "Upgrade core first (requires v0.9.7)."));
    assert(!lv_obj_has_state(button(page, "Update"), LV_STATE_DISABLED));
    lv_obj_send_event(button(page, "Update"), LV_EVENT_CLICKED, nullptr);
    assert(command == "install lakes");
    snapshot.apps.push_back(hemel);
    snapshot.apps.back().installed = 9005;
    lv_obj_send_event(button(page, "Installed"), LV_EVENT_CLICKED, nullptr);
    ++status.listingsRevision;
    transport::pollApps();
    lv_obj_send_event(button(page, "Open"), LV_EVENT_CLICKED, nullptr);
    assert(command == "open hemel");
    lv_obj_delete(page);
    auto last = polls;
    transport::pollApps();
    assert(polls == last + 1);
}
