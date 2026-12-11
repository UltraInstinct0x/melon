// An unhandled-exception filter that writes what crashed where. The build has no crash reporter (no Crashpad), so
// without it a crash leaves nothing behind. Only async-signal-safe calls in the filter: no allocation, no locks.
#include "melon/desktop_shell/platform/crash_watch.h"

#include <windows.h>

#include <stdio.h>
#include <string.h>

#include <optional>

#include "base/files/file_path.h"
#include "components/crash/core/app/crashpad.h"

namespace melon {
namespace {

wchar_t g_file[MAX_PATH];
LPTOP_LEVEL_EXCEPTION_FILTER g_previous = nullptr;

// "module+0xOFFSET" of `address` into `out`; returns the characters written.
int WriteFrame(const void* address, const char* prefix, char* out, size_t cap) {
  HMODULE module = nullptr;
  char path[MAX_PATH] = "unknown";
  if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                         static_cast<LPCSTR>(address), &module) &&
      module) {
    GetModuleFileNameA(module, path, MAX_PATH);
  }
  const char* name = strrchr(path, '\\');
  name = name ? name + 1 : path;
  const unsigned long long offset =
      reinterpret_cast<unsigned long long>(address) - reinterpret_cast<unsigned long long>(module);
  const int length = _snprintf_s(out, cap, _TRUNCATE, "%s%s+0x%llX", prefix, name, offset);
  return length > 0 ? length : 0;
}

LONG WINAPI NoteCrash(EXCEPTION_POINTERS* info) {
  static LONG noted = 0;
  if (InterlockedExchange(&noted, 1) == 0 && g_file[0]) {
    const EXCEPTION_RECORD* record = info->ExceptionRecord;
    static char line[4096];
    char at[64];
    _snprintf_s(at, sizeof(at), _TRUNCATE, "Exception 0x%08lX at ", static_cast<unsigned long>(record->ExceptionCode));
    int length = WriteFrame(record->ExceptionAddress, at, line, sizeof(line));
    // The faulting thread's stack, one frame a line, for symbolication against the build's PDBs.
    // Unwound from the fault's own registers: a walk from here ends in the exception dispatcher.
    CONTEXT context = *info->ContextRecord;
    for (int i = 0; i < 40 && length < static_cast<int>(sizeof(line)) - 1; ++i) {
#if defined(_M_ARM64)
      DWORD64& pc = context.Pc;
#else
      DWORD64& pc = context.Rip;
#endif
      if (!pc) {
        break;
      }
      length += WriteFrame(reinterpret_cast<void*>(pc), "\n  at ", line + length, sizeof(line) - length);
      DWORD64 base = 0;
      if (PRUNTIME_FUNCTION function = RtlLookupFunctionEntry(pc, &base, nullptr)) {
        void* handler_data = nullptr;
        DWORD64 establisher = 0;
        RtlVirtualUnwind(UNW_FLAG_NHANDLER, base, pc, function, &context, &handler_data, &establisher, nullptr);
        continue;
      }
      // A leaf function has no unwind data: its caller is where it will return to.
#if defined(_M_ARM64)
      if (pc == context.Lr) {
        break;
      }
      pc = context.Lr;
#else
      pc = *reinterpret_cast<const DWORD64*>(context.Rsp);
      context.Rsp += sizeof(DWORD64);
#endif
    }
    HANDLE file = CreateFileW(g_file, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file != INVALID_HANDLE_VALUE) {
      DWORD written = 0;
      WriteFile(file, line, static_cast<DWORD>(length), &written, nullptr);
      FlushFileBuffers(file);
      CloseHandle(file);
    }
  }
  return g_previous ? g_previous(info) : EXCEPTION_CONTINUE_SEARCH;
}

}  // namespace

void WatchForCrashes(const base::FilePath& file) {
  wcsncpy_s(g_file, file.value().c_str(), _TRUNCATE);
  g_previous = SetUnhandledExceptionFilter(&NoteCrash);
}

base::FilePath CrashDumpDatabase() {
  const std::optional<base::FilePath> database = crash_reporter::GetCrashpadDatabasePath();
  return database ? *database : base::FilePath();
}

}  // namespace melon
