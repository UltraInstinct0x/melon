// Notes a crash of the browser process in a file, for the next run's "Melon quit unexpectedly" notice (macOS
// Diagnostics.saveException). One implementation per platform.
#ifndef MELON_DESKTOP_SHELL_PLATFORM_CRASH_WATCH_H_
#define MELON_DESKTOP_SHELL_PLATFORM_CRASH_WATCH_H_

namespace base {
class FilePath;
}

namespace melon {

// From now on a crash writes one line ("Exception 0x… at module+0x…") to `file`.
void WatchForCrashes(const base::FilePath& file);

// Crashpad's database folder, where the minidump of a crash lands (never uploaded: the handler is built without an upload
// address). Empty when there is none. Windows asks chrome_elf, which owns Crashpad there; Linux's is Chromium's crash dump folder
// (BREAKPAD_DUMP_LOCATION moves it). Not Crashpad's own accessor on Linux: the component build links a copy of it into each
// library, and only the one that started the handler knows the folder.
base::FilePath CrashDumpDatabase();

}  // namespace melon

#endif  // MELON_DESKTOP_SHELL_PLATFORM_CRASH_WATCH_H_
