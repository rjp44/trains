#pragma once
#include <string>

namespace transport {
// One bounded feed request. The label identifies the endpoint without logging the URL.
bool feedGet(const char *label, const char *url, std::string &body, size_t limit,
             int timeoutMs, int readBudgetMs = 0);
}
