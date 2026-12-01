#pragma once

namespace netlog {
// Only pass fixed diagnostic labels, numeric measurements or known feed states.
void record(const char *format, ...) __attribute__((format(printf, 1, 2)));
void init();
void dump(const char *app, unsigned version, unsigned boot, unsigned long long after);
}
