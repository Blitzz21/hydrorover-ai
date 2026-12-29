#pragma once
// Stand-in for the AVR watchdog: counts resets so tests can see the loop keeps feeding it.
#define WDTO_500MS 5
namespace sim { extern int wdt_feeds; }
inline void wdt_enable(int) {}
inline void wdt_reset() { sim::wdt_feeds++; }
