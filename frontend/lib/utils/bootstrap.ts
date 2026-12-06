// Imported first from main.ts, so the timer replacement is in place before any
// other module captures setTimeout/setInterval.
import { installBackgroundSafeTimers } from "./backgroundTimers";
import { installScreenWakeLock } from "./keepAwake";
import { initPerfMode } from "./perfMode";

installBackgroundSafeTimers();
initPerfMode();
installScreenWakeLock();
